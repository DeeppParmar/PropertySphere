/**
 * Assessment 15 & Capstone Incident Simulation Runner:
 * Executes 5 production-style failure/incident scenarios and verifies guards:
 * 1. Incorrect unit availability check (pending reservation vs confirmed active tenancy)
 * 2. Duplicate application submission race/retry
 * 3. Rent payment mismatch & idempotency guard
 * 4. Unauthorized confidential document exposure attempt (audit logged)
 * 5. Overlapping active lease activation attempt (DB trigger + transaction block)
 */
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../app.js';
import { closeDb, ensureInitialized, query } from '../db/pool.js';

process.env.NODE_ENV = 'test';
await ensureInitialized();
const app = createApp();

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'DemoPass123!' });
  assert.equal(res.status, 200);
  return res.body.data.accessToken;
}

const prospectToken = await login('prospect@propertysphere.local');
const tenantToken = await login('tenant@propertysphere.local');
const brokerToken = await login('broker@propertysphere.local');
const adminToken = await login('admin@propertysphere.local');

// Scenario 1: Pending application/lease keeps unit reserved (not occupied), blocks second listing
const unitReserved = await query<{ status: string }>("SELECT status FROM units WHERE id = 'unit_bc_1a'");
assert.equal(unitReserved.rows[0].status, 'reserved');
console.log('[INCIDENT-01] Verified reserved unit is not marked occupied prior to e-signature.');

// Scenario 2: Duplicate application blocked with 409
const dupRes = await request(app)
  .post('/api/v1/applications')
  .set('Authorization', `Bearer ${prospectToken}`)
  .send({
    listingId: 'lst_ac_204',
    monthlyIncomeCents: 840000,
    employmentStatus: 'Ops Lead',
    householdSize: 1,
    desiredMoveIn: '2027-01-01',
    leaseMonths: 12,
  });
assert.equal(dupRes.status, 409);
console.log(`[INCIDENT-02] Duplicate active application blocked (${dupRes.body.error.code}).`);

// Scenario 3: Rent payment mismatch rejected with 400
const mismatch = await request(app)
  .post('/api/v1/payments/confirm')
  .set('Authorization', `Bearer ${tenantToken}`)
  .send({
    leaseId: 'lse_active_1',
    rentScheduleId: 'rs_101_dec',
    paymentType: 'rent',
    paymentMethod: 'card_sandbox',
    amountCents: 50000,
    idempotencyKey: 'inc_mismatch_003',
    confirmed: true,
  });
assert.equal(mismatch.status, 400);
console.log(`[INCIDENT-03] Rent payment mismatch blocked (${mismatch.body.error.code}).`);

// Scenario 4: Confidential document exposure attempt blocked & audited
const docAttempt = await request(app)
  .get('/api/v1/documents/doc_3/download')
  .set('Authorization', `Bearer ${brokerToken}`);
assert.equal(docAttempt.status, 403);
const auditRes = await query<{ count: string }>(
  "SELECT count(*)::text AS count FROM audit_logs WHERE action = 'document.access_denied'"
);
assert.ok(Number(auditRes.rows[0].count) >= 1);
console.log('[INCIDENT-04] Unauthorized document exposure denied (403) and logged to audit_logs.');

// Scenario 5: Overlapping active lease blocked at DB trigger boundary + admin overlap check healthy
let overlapBlocked = false;
try {
  await query(
    `INSERT INTO leases (id, unit_id, property_id, tenant_id, owner_id, start_date, end_date, monthly_rent_cents, deposit_cents, e_sign_envelope_id, e_sign_status, status)
     VALUES ('lse_inc_overlap', 'unit_ac_101', 'prop_austin_1', 'usr_prospect_1', 'usr_owner_1', '2026-08-01', '2027-06-01', 245000, 245000, 'env_inc', 'signed', 'active')`
  );
} catch {
  overlapBlocked = true;
}
assert.equal(overlapBlocked, true);
const overlapReport = await request(app)
  .get('/api/v1/admin/incidents/overlap-check')
  .set('Authorization', `Bearer ${adminToken}`);
assert.equal(overlapReport.status, 200);
assert.equal(overlapReport.body.data.healthy, true);
console.log('[INCIDENT-05] Overlapping active lease rejected by DB trigger; invariant check healthy=true.');

await closeDb();
