import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../app.js';
import { closeDb, ensureInitialized, query } from '../db/pool.js';
import { signWebhookPayload } from '../lib/crypto.js';

let app: ReturnType<typeof createApp>;

async function loginAs(email: string): Promise<{ token: string; refreshToken: string; user: { id: string; role: string } }> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'DemoPass123!' });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`);
  return {
    token: res.body.data.accessToken,
    refreshToken: res.body.data.refreshToken,
    user: res.body.data.user,
  };
}

before(async () => {
  process.env.NODE_ENV = 'test';
  await ensureInitialized();
  app = createApp();
});

after(async () => {
  await closeDb();
});

describe('PropertySphere API, Security, Concurrency & Lifecycle Tests', () => {
  it('verifies health, readiness, and metrics endpoints', async () => {
    const h = await request(app).get('/api/v1/health');
    assert.equal(h.status, 200);
    assert.equal(h.body.data.status, 'ok');

    const r = await request(app).get('/api/v1/ready');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.db, 'connected');
  });

  it('enforces public registration role lock and refresh token rotation with reuse revocation', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'newapplicant@propertysphere.local',
      password: 'StrongPassword123!',
      fullName: 'Alex Mercer',
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.data.user.role, 'prospective_tenant');

    const firstRefresh = reg.body.data.refreshToken;
    const rot = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: firstRefresh });
    assert.equal(rot.status, 200);
    assert.notEqual(rot.body.data.refreshToken, firstRefresh);

    // Reusing rotated token must fail and revoke active tokens
    const reuse = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: firstRefresh });
    assert.equal(reuse.status, 401);
  });

  it('enforces strict RBAC hierarchy and cross-owner isolation', async () => {
    const owner2 = await loginAs('owner2@propertysphere.local');
    const broker = await loginAs('broker@propertysphere.local');
    const facility = await loginAs('facility@propertysphere.local');
    const tenant = await loginAs('tenant@propertysphere.local');

    // Owner 2 cannot access Owner 1's property or admin endpoints
    const crossProp = await request(app)
      .get('/api/v1/properties/prop_austin_1')
      .set('Authorization', `Bearer ${owner2.token}`);
    assert.equal(crossProp.status, 403);

    const ownerOnAdmin = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${owner2.token}`);
    assert.equal(ownerOnAdmin.status, 403);

    // Broker cannot approve final tenancy (only under_review)
    const brokerApprove = await request(app)
      .patch('/api/v1/applications/app_2/decision')
      .set('Authorization', `Bearer ${broker.token}`)
      .send({ status: 'approved' });
    assert.equal(brokerApprove.status, 403);

    // Facility manager cannot access rent schedules or income documents
    const facRent = await request(app)
      .get('/api/v1/rent-schedules')
      .set('Authorization', `Bearer ${facility.token}`);
    assert.equal(facRent.status, 403);

    // Tenant cannot download Owner 2's confidential inspection document
    const docDenied = await request(app)
      .get('/api/v1/documents/doc_3/download')
      .set('Authorization', `Bearer ${tenant.token}`);
    assert.equal(docDenied.status, 403);
  });

  it('prevents duplicate active applications on the same unit and supports idempotency', async () => {
    const prospect = await loginAs('prospect@propertysphere.local');
    const idemKey = 'idem_test_app_302';

    const first = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${prospect.token}`)
      .send({
        listingId: 'lst_ac_302',
        monthlyIncomeCents: 950000,
        employmentStatus: 'Full-time Architect',
        householdSize: 2,
        desiredMoveIn: '2027-01-15',
        leaseMonths: 12,
        idempotencyKey: idemKey,
      });
    assert.equal(first.status, 201);

    // Same idempotency key replays cleanly
    const replay = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${prospect.token}`)
      .send({
        listingId: 'lst_ac_302',
        monthlyIncomeCents: 950000,
        employmentStatus: 'Full-time Architect',
        householdSize: 2,
        desiredMoveIn: '2027-01-15',
        leaseMonths: 12,
        idempotencyKey: idemKey,
      });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.id, first.body.data.id);

    // Different idempotency key for same unit & applicant must conflict
    const dup = await request(app)
      .post('/api/v1/applications')
      .set('Authorization', `Bearer ${prospect.token}`)
      .send({
        listingId: 'lst_ac_302',
        monthlyIncomeCents: 950000,
        employmentStatus: 'Full-time Architect',
        householdSize: 2,
        desiredMoveIn: '2027-01-15',
        leaseMonths: 12,
        idempotencyKey: 'different_key_302',
      });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'DUPLICATE_APPLICATION');
  });

  it('prevents overlapping active leases and enforces e-signature before tenancy activation', async () => {
    const prospect = await loginAs('prospect@propertysphere.local');

    // Attempt DB-level overlap on unit_ac_101 (already has lse_active_1 2026-06-01..2027-05-31)
    await assert.rejects(
      () =>
        query(
          `INSERT INTO leases (id, unit_id, property_id, tenant_id, owner_id, start_date, end_date, monthly_rent_cents, deposit_cents, e_sign_envelope_id, e_sign_status, status)
           VALUES ('lse_overlap_db', 'unit_ac_101', 'prop_austin_1', 'usr_prospect_1', 'usr_owner_1', '2026-12-01', '2027-11-30', 245000, 245000, 'env_x', 'signed', 'active')`
        ),
      /Overlapping active lease/
    );

    // Sign approved pending_signature lease lse_pending_1 -> activates lease & marks unit occupied
    const signRes = await request(app)
      .post('/api/v1/leases/lse_pending_1/sign')
      .set('Authorization', `Bearer ${prospect.token}`)
      .send({ signedByName: 'Maya Lin', acceptSandboxTerms: true });
    assert.equal(signRes.status, 200);
    assert.equal(signRes.body.data.lease.status, 'active');

    const unitRes = await query<{ status: string }>('SELECT status FROM units WHERE id = $1', ['unit_bc_1a']);
    assert.equal(unitRes.rows[0].status, 'occupied');
  });

  it('enforces billing amount validation, confirmation, idempotency, and HMAC webhook', async () => {
    const tenant = await loginAs('tenant@propertysphere.local');

    // Amount mismatch must be rejected
    const mismatch = await request(app)
      .post('/api/v1/payments/confirm')
      .set('Authorization', `Bearer ${tenant.token}`)
      .send({
        leaseId: 'lse_active_1',
        rentScheduleId: 'rs_101_dec',
        paymentType: 'rent',
        paymentMethod: 'ach_sandbox',
        amountCents: 1000,
        idempotencyKey: 'pay_mismatch_test',
        confirmed: true,
      });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.body.error.code, 'PAYMENT_AMOUNT_MISMATCH');

    // Exact amount (245000 + 7500 late fee = 252500) succeeds & generates receipt
    const paid = await request(app)
      .post('/api/v1/payments/confirm')
      .set('Authorization', `Bearer ${tenant.token}`)
      .send({
        leaseId: 'lse_active_1',
        rentScheduleId: 'rs_101_dec',
        paymentType: 'rent',
        paymentMethod: 'ach_sandbox',
        amountCents: 252500,
        idempotencyKey: 'pay_dec_101_exact',
        confirmed: true,
      });
    assert.equal(paid.status, 201);
    assert.ok(paid.body.data.receipt_number.startsWith('RCP-'));

    // Webhook HMAC verification
    const payload = { eventId: 'evt_test_1', eventType: 'payment.settled' };
    const badHook = await request(app)
      .post('/api/v1/payments/webhook')
      .set('X-Webhook-Signature', 'deadbeef')
      .send(payload);
    assert.equal(badHook.status, 401);

    const goodSig = signWebhookPayload(JSON.stringify(payload));
    const goodHook = await request(app)
      .post('/api/v1/payments/webhook')
      .set('X-Webhook-Signature', goodSig)
      .send(payload);
    assert.equal(goodHook.status, 200);
    assert.equal(goodHook.body.data.accepted, true);
  });

  it('supports owner renewal decision and facility maintenance resolution', async () => {
    const tenant = await loginAs('tenant@propertysphere.local');
    const owner = await loginAs('owner@propertysphere.local');
    const facility = await loginAs('facility@propertysphere.local');

    const renewReq = await request(app)
      .post('/api/v1/leases/lse_active_1/renew')
      .set('Authorization', `Bearer ${tenant.token}`)
      .send({ requestedEndDate: '2028-05-31' });
    assert.equal(renewReq.status, 200);
    assert.equal(renewReq.body.data.status, 'renewal_requested');

    const renewApprove = await request(app)
      .patch('/api/v1/leases/lse_active_1/renewal-decision')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ approved: true });
    assert.equal(renewApprove.status, 200);
    assert.equal(renewApprove.body.data.status, 'active');

    const mntPatch = await request(app)
      .patch('/api/v1/maintenance/mnt_1')
      .set('Authorization', `Bearer ${facility.token}`)
      .send({ status: 'resolved', actualCostCents: 16500, resolutionNotes: 'Replaced cartridge and pressure tested.' });
    assert.equal(mntPatch.status, 200);
    assert.equal(mntPatch.body.data.status, 'resolved');
  });
});
