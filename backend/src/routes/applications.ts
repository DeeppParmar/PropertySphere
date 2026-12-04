import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { AppError, getRequestId, parsePagination, sendError, sendOk } from '../lib/errors.js';
import { newId } from '../lib/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { queueNotification, recordAudit } from '../services/audit.js';

const router = Router();

const submitApplicationSchema = z.object({
  listingId: z.string().min(1),
  monthlyIncomeCents: z.number().int().positive(),
  employmentStatus: z.string().min(2).max(120),
  householdSize: z.number().int().min(1).max(20).default(1),
  desiredMoveIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  leaseMonths: z.number().int().min(1).max(60).default(12),
  notes: z.string().max(1000).optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const decisionSchema = z.object({
  status: z.enum(['under_review', 'approved', 'rejected', 'withdrawn']),
  decisionNotes: z.string().max(500).optional(),
});

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function addMonthsIso(startIso: string, months: number): string {
  const dt = new Date(`${startIso}T00:00:00Z`);
  dt.setUTCMonth(dt.getUTCMonth() + months);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];

    if (role === 'prospective_tenant' || role === 'active_tenant') {
      params.push(id);
      where = `a.applicant_id = $${params.length}`;
    } else if (role === 'broker') {
      params.push(id);
      where = `a.broker_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `p.owner_id = $${params.length}`;
    } else if (role === 'facility_manager') {
      sendError(req, res, 403, 'FORBIDDEN', 'Facility managers cannot access tenant applications');
      return;
    }

    const totalRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM applications a
       JOIN listings l ON l.id = a.listing_id
       JOIN properties p ON p.id = l.property_id
       WHERE ${where}`,
      params
    );
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT a.*, l.title AS listing_title, l.monthly_rent_cents, l.deposit_cents,
              u.unit_number, p.id AS property_id, p.name AS property_name, p.owner_id,
              ap.full_name AS applicant_name, ap.email AS applicant_email,
              le.id AS lease_id, le.status AS lease_status, le.e_sign_status
       FROM applications a
       JOIN listings l ON l.id = a.listing_id
       JOIN units u ON u.id = a.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users ap ON ap.id = a.applicant_id
       LEFT JOIN leases le ON le.application_id = a.id
       WHERE ${where}
       ORDER BY a.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requireRole('prospective_tenant', 'active_tenant'), async (req, res, next) => {
  try {
    const parsed = submitApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid application payload', parsed.error.flatten());
      return;
    }
    const d = parsed.data;

    if (d.idempotencyKey) {
      const idem = await query(
        'SELECT * FROM applications WHERE idempotency_key = $1 AND applicant_id = $2',
        [d.idempotencyKey, req.user!.id]
      );
      if (idem.rowCount > 0) {
        sendOk(req, res, idem.rows[0], 200, { idempotentReplay: true });
        return;
      }
    }

    const lstRes = await query<{
      id: string;
      unit_id: string;
      broker_id: string;
      min_lease_months: number;
      status: string;
      unit_status: string;
      owner_id: string;
      title: string;
    }>(
      `SELECT l.id, l.unit_id, l.broker_id, l.min_lease_months, l.status, u.status AS unit_status, p.owner_id, l.title
       FROM listings l
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       WHERE l.id = $1`,
      [d.listingId]
    );
    const lst = lstRes.rows[0];
    if (!lst || lst.status !== 'active') {
      sendError(req, res, 404, 'LISTING_NOT_ACTIVE', 'This listing is not currently accepting applications');
      return;
    }
    if (lst.unit_status !== 'available') {
      sendError(req, res, 409, 'UNIT_UNAVAILABLE', `Unit is currently '${lst.unit_status}'`);
      return;
    }
    if (d.leaseMonths < lst.min_lease_months) {
      sendError(
        req,
        res,
        400,
        'LEASE_TERM_TOO_SHORT',
        `Minimum lease term for this listing is ${lst.min_lease_months} months`
      );
      return;
    }

    const dup = await query(
      `SELECT id FROM applications
       WHERE unit_id = $1 AND applicant_id = $2 AND status IN ('submitted', 'under_review', 'approved')`,
      [lst.unit_id, req.user!.id]
    );
    if (dup.rowCount > 0) {
      sendError(
        req,
        res,
        409,
        'DUPLICATE_APPLICATION',
        'You already have an active application for this unit'
      );
      return;
    }

    const appId = newId('app');
    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO applications (
           id, listing_id, unit_id, applicant_id, broker_id, monthly_income_cents,
           employment_status, household_size, desired_move_in, lease_months, notes, idempotency_key, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'submitted')
         RETURNING *`,
        [
          appId,
          lst.id,
          lst.unit_id,
          req.user!.id,
          lst.broker_id,
          d.monthlyIncomeCents,
          d.employmentStatus.trim(),
          d.householdSize,
          d.desiredMoveIn,
          d.leaseMonths,
          d.notes ?? null,
          d.idempotencyKey ?? null,
        ]
      );
      await queueNotification(
        {
          userId: lst.owner_id,
          eventType: 'application_submitted',
          title: `New application for ${lst.title}`,
          body: `${req.user!.fullName} submitted an application for move-in ${d.desiredMoveIn}.`,
        },
        tx
      );
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'application.submitted',
          resourceType: 'application',
          resourceId: appId,
          requestId: getRequestId(req),
        },
        tx
      );
      return ins.rows[0];
    });

    sendOk(req, res, created, 201);
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      sendError(req, res, 409, 'DUPLICATE_APPLICATION', 'Duplicate active application prevented');
      return;
    }
    next(err);
  }
});

router.patch('/:id/decision', requireAuth, async (req, res, next) => {
  try {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid application decision', parsed.error.flatten());
      return;
    }

    const existing = await query<{
      id: string;
      listing_id: string;
      unit_id: string;
      applicant_id: string;
      broker_id: string | null;
      desired_move_in: string;
      lease_months: number;
      status: string;
      owner_id: string;
      property_id: string;
      monthly_rent_cents: string;
      deposit_cents: string;
    }>(
      `SELECT a.*, p.owner_id, p.id AS property_id, l.monthly_rent_cents, l.deposit_cents
       FROM applications a
       JOIN listings l ON l.id = a.listing_id
       JOIN properties p ON p.id = l.property_id
       WHERE a.id = $1`,
      [req.params.id]
    );
    const appRow = existing.rows[0];
    if (!appRow) {
      sendError(req, res, 404, 'APPLICATION_NOT_FOUND', 'Application not found');
      return;
    }

    const targetStatus = parsed.data.status;
    const { role, id: actorId } = req.user!;

    if (targetStatus === 'withdrawn') {
      if (appRow.applicant_id !== actorId && role !== 'admin') {
        sendError(req, res, 403, 'FORBIDDEN', 'Only the applicant may withdraw their application');
        return;
      }
    } else if (role === 'broker') {
      if (appRow.broker_id !== actorId || targetStatus !== 'under_review') {
        sendError(
          req,
          res,
          403,
          'FORBIDDEN',
          'Brokers may only move assigned applications to under_review; property owners make final approval decisions'
        );
        return;
      }
    } else if (role === 'owner') {
      if (appRow.owner_id !== actorId) {
        sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can decide applications for this unit');
        return;
      }
    } else if (role !== 'admin') {
      sendError(req, res, 403, 'FORBIDDEN', 'You are not permitted to update application status');
      return;
    }

    if (['rejected', 'withdrawn', 'converted'].includes(appRow.status)) {
      sendError(req, res, 409, 'INVALID_TRANSITION', `Cannot transition application from '${appRow.status}'`);
      return;
    }

    const result = await withTransaction(async (tx) => {
      const startDate = toIsoDate(appRow.desired_move_in);
      const endDate = addMonthsIso(startDate, appRow.lease_months);

      if (targetStatus === 'approved') {
        await tx.query('SELECT id FROM units WHERE id = $1 FOR UPDATE', [appRow.unit_id]);
        const overlap = await tx.query(
          `SELECT id FROM leases
           WHERE unit_id = $1 AND status IN ('active', 'renewal_requested')
             AND start_date <= $3::date AND end_date >= $2::date`,
          [appRow.unit_id, startDate, endDate]
        );
        if (overlap.rowCount > 0) {
          throw new AppError(409, 'OVERLAPPING_LEASE', 'Unit already has an active lease during the requested dates');
        }
      }

      const upd = await tx.query(
        `UPDATE applications
         SET status = $1, decision_notes = COALESCE($2, decision_notes), updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [targetStatus, parsed.data.decisionNotes ?? null, appRow.id]
      );

      let pendingLease: Record<string, unknown> | null = null;
      if (targetStatus === 'approved') {
        const leaseId = newId('lse');
        const depId = newId('dep');
        const envId = newId('env');
        const rentCents = Number(appRow.monthly_rent_cents);
        const depCents = Number(appRow.deposit_cents);

        const leaseIns = await tx.query(
          `INSERT INTO leases (
             id, unit_id, property_id, tenant_id, owner_id, application_id,
             start_date, end_date, monthly_rent_cents, deposit_cents,
             e_sign_envelope_id, e_sign_status, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending','pending_signature')
           RETURNING *`,
          [leaseId, appRow.unit_id, appRow.property_id, appRow.applicant_id, appRow.owner_id, appRow.id, startDate, endDate, rentCents, depCents, envId]
        );
        pendingLease = leaseIns.rows[0];

        await tx.query(
          `INSERT INTO deposits (id, lease_id, unit_id, tenant_id, amount_cents, held_cents, status)
           VALUES ($1,$2,$3,$4,$5,0,'pending')`,
          [depId, leaseId, appRow.unit_id, appRow.applicant_id, depCents]
        );
        await tx.query("UPDATE units SET status = 'reserved', updated_at = NOW() WHERE id = $1 AND status = 'available'", [
          appRow.unit_id,
        ]);
        await tx.query("UPDATE listings SET status = 'paused', updated_at = NOW() WHERE id = $1 AND status = 'active'", [
          appRow.listing_id,
        ]);
        await queueNotification(
          {
            userId: appRow.applicant_id,
            eventType: 'application_approved',
            title: 'Application approved — e-signature required',
            body: 'Your lease contract is prepared in pending_signature state. Sign the contract to activate your tenancy.',
          },
          tx
        );
      }

      await recordAudit(
        {
          actorId,
          actorRole: role,
          action: `application.${targetStatus}`,
          resourceType: 'application',
          resourceId: appRow.id,
          details: pendingLease ? { leaseId: pendingLease.id } : {},
          requestId: getRequestId(req),
        },
        tx
      );

      return { application: upd.rows[0], lease: pendingLease };
    });

    sendOk(req, res, result);
  } catch (err) {
    next(err);
  }
});

export default router;
