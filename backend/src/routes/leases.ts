import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { AppError, getRequestId, parsePagination, sendError, sendOk } from '../lib/errors.js';
import { newId, sha256Hex } from '../lib/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { queueNotification, recordAudit } from '../services/audit.js';

const router = Router();

const signLeaseSchema = z.object({
  signedByName: z.string().min(2).max(120),
  acceptSandboxTerms: z.literal(true),
});

const renewRequestSchema = z.object({
  requestedEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const renewDecisionSchema = z.object({
  approved: z.boolean(),
});

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function formatPeriodLabel(dateStr: string, offsetMonths: number): { label: string; dueDate: string } {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCMonth(dt.getUTCMonth() + offsetMonths);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return { label: `${y}-${m}`, dueDate: `${y}-${m}-01` };
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];

    if (role === 'prospective_tenant' || role === 'active_tenant') {
      params.push(id);
      where = `l.tenant_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `l.owner_id = $${params.length}`;
    } else if (role === 'facility_manager') {
      params.push(id);
      where = `p.facility_manager_id = $${params.length}`;
    } else if (role === 'broker') {
      sendError(req, res, 403, 'FORBIDDEN', 'Brokers do not access executed lease financials');
      return;
    }

    const totalRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM leases l
       JOIN properties p ON p.id = l.property_id
       WHERE ${where}`,
      params
    );
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT l.*, u.unit_number, p.name AS property_name, p.address_line, p.city,
              t.full_name AS tenant_name, t.email AS tenant_email,
              o.full_name AS owner_name,
              d.status AS deposit_status, d.held_cents AS deposit_held_cents
       FROM leases l
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users t ON t.id = l.tenant_id
       JOIN users o ON o.id = l.owner_id
       LEFT JOIN deposits d ON d.lease_id = l.id
       WHERE ${where}
       ORDER BY l.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/sign', requireAuth, async (req, res, next) => {
  try {
    const parsed = signLeaseSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        req,
        res,
        400,
        'VALIDATION_ERROR',
        'Signer name and sandbox e-signature consent are required',
        parsed.error.flatten()
      );
      return;
    }

    const leaseRes = await query<{
      id: string;
      unit_id: string;
      property_id: string;
      tenant_id: string;
      owner_id: string;
      application_id: string | null;
      start_date: string;
      end_date: string;
      monthly_rent_cents: string;
      status: string;
      e_sign_status: string;
    }>('SELECT * FROM leases WHERE id = $1', [req.params.id]);

    const lease = leaseRes.rows[0];
    if (!lease) {
      sendError(req, res, 404, 'LEASE_NOT_FOUND', 'Lease not found');
      return;
    }
    if (lease.tenant_id !== req.user!.id && req.user!.role !== 'admin') {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the designated tenant can sign this lease');
      return;
    }
    if (lease.status !== 'pending_signature' || lease.e_sign_status === 'signed') {
      sendError(req, res, 409, 'ALREADY_SIGNED', 'Lease is already signed or no longer pending signature');
      return;
    }

    const result = await withTransaction(async (tx) => {
      if (lease.application_id) {
        const appRes = await tx.query<{ status: string }>('SELECT status FROM applications WHERE id = $1', [
          lease.application_id,
        ]);
        if (appRes.rows[0]?.status !== 'approved') {
          throw new AppError(409, 'APPLICATION_NOT_APPROVED', 'Application must be approved before lease activation');
        }
        await tx.query("UPDATE applications SET status = 'converted', updated_at = NOW() WHERE id = $1", [
          lease.application_id,
        ]);
      }

      await tx.query('SELECT id FROM units WHERE id = $1 FOR UPDATE', [lease.unit_id]);
      const startIso = toIsoDate(lease.start_date);
      const endIso = toIsoDate(lease.end_date);

      const overlap = await tx.query(
        `SELECT id FROM leases
         WHERE unit_id = $1 AND id <> $2 AND status IN ('active', 'renewal_requested')
           AND start_date <= $4::date AND end_date >= $3::date`,
        [lease.unit_id, lease.id, startIso, endIso]
      );
      if (overlap.rowCount > 0) {
        throw new AppError(409, 'OVERLAPPING_LEASE', 'Cannot activate: overlapping active lease exists for this unit');
      }

      const upd = await tx.query(
        `UPDATE leases
         SET e_sign_status = 'signed',
             signed_by_name = $1,
             signed_at = NOW(),
             status = 'active',
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [parsed.data.signedByName.trim(), lease.id]
      );

      await tx.query("UPDATE units SET status = 'occupied', updated_at = NOW() WHERE id = $1", [lease.unit_id]);
      await tx.query("UPDATE listings SET status = 'leased', updated_at = NOW() WHERE unit_id = $1 AND status IN ('active','paused')", [
        lease.unit_id,
      ]);
      await tx.query(
        "UPDATE users SET role = 'active_tenant', updated_at = NOW() WHERE id = $1 AND role = 'prospective_tenant'",
        [lease.tenant_id]
      );

      const rentCents = Number(lease.monthly_rent_cents);
      const p1 = formatPeriodLabel(startIso, 0);
      const p2 = formatPeriodLabel(startIso, 1);

      await tx.query(
        `INSERT INTO rent_schedules (id, lease_id, tenant_id, owner_id, period_label, due_date, amount_due_cents, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'due')
         ON CONFLICT (lease_id, period_label) DO NOTHING`,
        [newId('rs'), lease.id, lease.tenant_id, lease.owner_id, p1.label, p1.dueDate, rentCents]
      );
      await tx.query(
        `INSERT INTO rent_schedules (id, lease_id, tenant_id, owner_id, period_label, due_date, amount_due_cents, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'upcoming')
         ON CONFLICT (lease_id, period_label) DO NOTHING`,
        [newId('rs'), lease.id, lease.tenant_id, lease.owner_id, p2.label, p2.dueDate, rentCents]
      );

      const docSummary = `Sandbox Lease Agreement ${lease.id} signed by ${parsed.data.signedByName}`;
      await tx.query(
        `INSERT INTO documents (id, property_id, unit_id, lease_id, uploader_id, owner_id, tenant_id, doc_type, filename, mime_type, size_bytes, storage_key, sha256)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'lease_contract',$8,'application/pdf',$9,$10,$11)`,
        [
          newId('doc'),
          lease.property_id,
          lease.unit_id,
          lease.id,
          req.user!.id,
          lease.owner_id,
          lease.tenant_id,
          `Signed_Lease_${lease.id}.pdf`,
          docSummary.length,
          `leases/${lease.id}/signed-sandbox.pdf`,
          sha256Hex(docSummary),
        ]
      );

      await queueNotification(
        {
          userId: lease.owner_id,
          eventType: 'lease_activated',
          title: 'Lease signed and activated',
          body: `${parsed.data.signedByName.trim()} signed lease ${lease.id} (sandbox e-signature).`,
        },
        tx
      );
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'lease.activated',
          resourceType: 'lease',
          resourceId: lease.id,
          details: { signedByName: parsed.data.signedByName.trim(), sandbox: true },
          requestId: getRequestId(req),
        },
        tx
      );
      return upd.rows[0];
    });

    sendOk(req, res, { lease: result, sandboxNotice: 'Sandbox e-signature recorded; non-legally-binding.' });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23P01') {
      sendError(req, res, 409, 'OVERLAPPING_LEASE', 'Overlapping active lease prevented by database constraint');
      return;
    }
    next(err);
  }
});

router.post('/:id/renew', requireAuth, requireRole('active_tenant', 'admin'), async (req, res, next) => {
  try {
    const parsed = renewRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'requestedEndDate (YYYY-MM-DD) is required');
      return;
    }
    const existing = await query<{ id: string; tenant_id: string; owner_id: string; end_date: string; status: string }>(
      'SELECT id, tenant_id, owner_id, end_date, status FROM leases WHERE id = $1',
      [req.params.id]
    );
    const lease = existing.rows[0];
    if (!lease) {
      sendError(req, res, 404, 'LEASE_NOT_FOUND', 'Lease not found');
      return;
    }
    if (req.user!.role === 'active_tenant' && lease.tenant_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'You can only request renewal for your own lease');
      return;
    }
    if (lease.status !== 'active') {
      sendError(req, res, 409, 'INVALID_LEASE_STATE', 'Only active leases can request renewal');
      return;
    }
    if (parsed.data.requestedEndDate <= toIsoDate(lease.end_date)) {
      sendError(req, res, 400, 'INVALID_END_DATE', 'Renewal end date must be after current lease end date');
      return;
    }

    const updated = await withTransaction(async (tx) => {
      const upd = await tx.query(
        `UPDATE leases
         SET renewal_requested_end_date = $1, status = 'renewal_requested', updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [parsed.data.requestedEndDate, lease.id]
      );
      await queueNotification(
        {
          userId: lease.owner_id,
          eventType: 'renewal_requested',
          title: 'Lease renewal requested',
          body: `Tenant requested to extend lease ${lease.id} through ${parsed.data.requestedEndDate}.`,
        },
        tx
      );
      return upd.rows[0];
    });
    sendOk(req, res, updated);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/renewal-decision', requireAuth, requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = renewDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'approved boolean is required');
      return;
    }
    const existing = await query<{
      id: string;
      unit_id: string;
      owner_id: string;
      tenant_id: string;
      start_date: string;
      end_date: string;
      renewal_requested_end_date: string | null;
      status: string;
    }>('SELECT * FROM leases WHERE id = $1', [req.params.id]);
    const lease = existing.rows[0];
    if (!lease || lease.status !== 'renewal_requested' || !lease.renewal_requested_end_date) {
      sendError(req, res, 409, 'NO_PENDING_RENEWAL', 'Lease has no pending renewal request');
      return;
    }
    if (req.user!.role === 'owner' && lease.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can decide lease renewals');
      return;
    }

    const nextEnd = parsed.data.approved
      ? toIsoDate(lease.renewal_requested_end_date)
      : toIsoDate(lease.end_date);

    const updated = await withTransaction(async (tx) => {
      if (parsed.data.approved) {
        const overlap = await tx.query(
          `SELECT id FROM leases
           WHERE unit_id = $1 AND id <> $2 AND status IN ('active', 'renewal_requested')
             AND start_date <= $4::date AND end_date >= $3::date`,
          [lease.unit_id, lease.id, toIsoDate(lease.start_date), nextEnd]
        );
        if (overlap.rowCount > 0) {
          throw new AppError(409, 'OVERLAPPING_LEASE', 'Cannot extend lease: another active lease overlaps');
        }
      }
      const upd = await tx.query(
        `UPDATE leases
         SET end_date = $1, renewal_requested_end_date = NULL, status = 'active', updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [nextEnd, lease.id]
      );
      await queueNotification(
        {
          userId: lease.tenant_id,
          eventType: 'renewal_decided',
          title: parsed.data.approved ? 'Lease renewal approved' : 'Lease renewal declined',
          body: parsed.data.approved
            ? `Your lease has been extended to ${nextEnd}.`
            : 'Your renewal request was declined; original lease term remains active.',
        },
        tx
      );
      return upd.rows[0];
    });
    sendOk(req, res, updated);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/terminate', requireAuth, requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const existing = await query<{ id: string; unit_id: string; owner_id: string; tenant_id: string; status: string }>(
      'SELECT id, unit_id, owner_id, tenant_id, status FROM leases WHERE id = $1',
      [req.params.id]
    );
    const lease = existing.rows[0];
    if (!lease) {
      sendError(req, res, 404, 'LEASE_NOT_FOUND', 'Lease not found');
      return;
    }
    if (req.user!.role === 'owner' && lease.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can terminate this lease');
      return;
    }
    if (lease.status === 'terminated') {
      sendOk(req, res, lease);
      return;
    }

    const updated = await withTransaction(async (tx) => {
      const upd = await tx.query(
        "UPDATE leases SET status = 'terminated', updated_at = NOW() WHERE id = $1 RETURNING *",
        [lease.id]
      );
      await tx.query("UPDATE units SET status = 'available', updated_at = NOW() WHERE id = $1", [lease.unit_id]);
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'lease.terminated',
          resourceType: 'lease',
          resourceId: lease.id,
          requestId: getRequestId(req),
        },
        tx
      );
      return upd.rows[0];
    });
    sendOk(req, res, updated);
  } catch (err) {
    next(err);
  }
});

export default router;
