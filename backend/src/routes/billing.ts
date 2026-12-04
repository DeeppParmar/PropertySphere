import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { AppError, getRequestId, parsePagination, sendError, sendOk } from '../lib/errors.js';
import { newId, sha256Hex, verifyWebhookSignature } from '../lib/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { queueNotification, recordAudit } from '../services/audit.js';

const router = Router();

const confirmPaymentSchema = z.object({
  leaseId: z.string().min(1),
  rentScheduleId: z.string().optional(),
  depositId: z.string().optional(),
  paymentType: z.enum(['rent', 'deposit', 'late_fee']),
  paymentMethod: z.enum(['ach_sandbox', 'card_sandbox', 'wire_sandbox']),
  amountCents: z.number().int().positive(),
  idempotencyKey: z.string().min(4).max(120),
  confirmed: z.literal(true),
});

const refundDepositSchema = z.object({
  deductionCents: z.number().int().min(0),
  deductionReason: z.string().max(300).optional(),
});

router.get('/rent-schedules', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];

    if (role === 'active_tenant' || role === 'prospective_tenant') {
      params.push(id);
      where = `rs.tenant_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `rs.owner_id = $${params.length}`;
    } else if (role !== 'admin') {
      sendError(req, res, 403, 'FORBIDDEN', 'Role is not authorized to view rent schedules');
      return;
    }

    const totalRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM rent_schedules rs WHERE ${where}`,
      params
    );
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT rs.*, u.unit_number, p.name AS property_name, t.full_name AS tenant_name
       FROM rent_schedules rs
       JOIN leases l ON l.id = rs.lease_id
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users t ON t.id = rs.tenant_id
       WHERE ${where}
       ORDER BY rs.due_date ASC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.get('/deposits', requireAuth, async (req, res, next) => {
  try {
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];
    if (role === 'active_tenant' || role === 'prospective_tenant') {
      params.push(id);
      where = `d.tenant_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `l.owner_id = $${params.length}`;
    } else if (role !== 'admin') {
      sendError(req, res, 403, 'FORBIDDEN', 'Role cannot access security deposit ledgers');
      return;
    }

    const rowsRes = await query(
      `SELECT d.*, u.unit_number, p.name AS property_name, l.status AS lease_status, t.full_name AS tenant_name
       FROM deposits d
       JOIN leases l ON l.id = d.lease_id
       JOIN units u ON u.id = d.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users t ON t.id = d.tenant_id
       WHERE ${where}
       ORDER BY d.created_at DESC`,
      params
    );
    sendOk(req, res, rowsRes.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/payments', requireAuth, async (req, res, next) => {
  try {
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];
    if (role === 'active_tenant' || role === 'prospective_tenant') {
      params.push(id);
      where = `pay.payer_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `l.owner_id = $${params.length}`;
    } else if (role !== 'admin') {
      sendError(req, res, 403, 'FORBIDDEN', 'Role cannot access payment records');
      return;
    }

    const rowsRes = await query(
      `SELECT pay.*, p.name AS property_name, u.unit_number, rs.period_label, t.full_name AS payer_name
       FROM payments pay
       JOIN leases l ON l.id = pay.lease_id
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users t ON t.id = pay.payer_id
       LEFT JOIN rent_schedules rs ON rs.id = pay.rent_schedule_id
       WHERE ${where}
       ORDER BY pay.created_at DESC`,
      params
    );
    sendOk(req, res, rowsRes.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/payments/confirm', requireAuth, requireRole('active_tenant', 'prospective_tenant', 'admin'), async (req, res, next) => {
  try {
    const parsed = confirmPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Payment confirmation requires valid fields and confirmed=true', parsed.error.flatten());
      return;
    }
    const d = parsed.data;

    const existingIdem = await query('SELECT * FROM payments WHERE idempotency_key = $1', [d.idempotencyKey]);
    if (existingIdem.rowCount > 0) {
      sendOk(req, res, existingIdem.rows[0], 200, { idempotentReplay: true });
      return;
    }

    const result = await withTransaction(async (tx) => {
      const leaseRes = await tx.query<{ id: string; tenant_id: string; owner_id: string; property_id: string; unit_id: string }>(
        'SELECT id, tenant_id, owner_id, property_id, unit_id FROM leases WHERE id = $1',
        [d.leaseId]
      );
      const lease = leaseRes.rows[0];
      if (!lease) {
        throw new AppError(404, 'LEASE_NOT_FOUND', 'Lease not found');
      }
      if (req.user!.role !== 'admin' && lease.tenant_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only confirm payments for your own lease');
      }

      if (d.paymentType === 'rent' || d.paymentType === 'late_fee') {
        if (!d.rentScheduleId) {
          throw new AppError(400, 'VALIDATION_ERROR', 'rentScheduleId is required for rent payments');
        }
        const rsRes = await tx.query<{
          id: string;
          lease_id: string;
          amount_due_cents: string;
          amount_paid_cents: string;
          late_fee_cents: string;
          status: string;
        }>('SELECT * FROM rent_schedules WHERE id = $1 FOR UPDATE', [d.rentScheduleId]);
        const rs = rsRes.rows[0];
        if (!rs || rs.lease_id !== lease.id) {
          throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'Rent schedule entry not found for this lease');
        }
        if (rs.status === 'paid') {
          throw new AppError(409, 'ALREADY_PAID', 'This rent period is already paid in full');
        }
        const expectedBalance =
          Number(rs.amount_due_cents) + Number(rs.late_fee_cents) - Number(rs.amount_paid_cents);
        if (d.amountCents !== expectedBalance) {
          throw new AppError(
            400,
            'PAYMENT_AMOUNT_MISMATCH',
            `Expected exact balance of ${expectedBalance} cents, received ${d.amountCents} cents`
          );
        }

        await tx.query(
          `UPDATE rent_schedules
           SET amount_paid_cents = amount_due_cents + late_fee_cents, status = 'paid', updated_at = NOW()
           WHERE id = $1`,
          [rs.id]
        );
      } else if (d.paymentType === 'deposit') {
        if (!d.depositId) {
          throw new AppError(400, 'VALIDATION_ERROR', 'depositId is required for deposit payments');
        }
        const depRes = await tx.query<{ id: string; lease_id: string; amount_cents: string; status: string }>(
          'SELECT * FROM deposits WHERE id = $1 FOR UPDATE',
          [d.depositId]
        );
        const dep = depRes.rows[0];
        if (!dep || dep.lease_id !== lease.id) {
          throw new AppError(404, 'DEPOSIT_NOT_FOUND', 'Deposit ledger not found');
        }
        if (dep.status !== 'pending') {
          throw new AppError(409, 'DEPOSIT_ALREADY_FUNDED', 'Security deposit is already held or settled');
        }
        if (d.amountCents !== Number(dep.amount_cents)) {
          throw new AppError(
            400,
            'PAYMENT_AMOUNT_MISMATCH',
            `Expected security deposit of ${dep.amount_cents} cents, received ${d.amountCents} cents`
          );
        }
        await tx.query("UPDATE deposits SET held_cents = amount_cents, status = 'held', updated_at = NOW() WHERE id = $1", [
          dep.id,
        ]);
      }

      const paymentId = newId('pay');
      const receiptNumber = `RCP-${new Date().getUTCFullYear()}-${Math.floor(1000 + Math.random() * 9000)}-${paymentId.slice(-4).toUpperCase()}`;
      const providerRef = `${d.paymentMethod.split('_')[0]}_sbx_${paymentId.slice(-8)}`;

      const payIns = await tx.query(
        `INSERT INTO payments (
           id, lease_id, rent_schedule_id, deposit_id, payer_id, payment_type,
           amount_cents, currency, payment_method, provider_ref, idempotency_key, receipt_number, status, confirmed_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'USD',$8,$9,$10,$11,'confirmed',NOW())
         RETURNING *`,
        [
          paymentId,
          lease.id,
          d.rentScheduleId ?? null,
          d.depositId ?? null,
          req.user!.id,
          d.paymentType,
          d.amountCents,
          d.paymentMethod,
          providerRef,
          d.idempotencyKey,
          receiptNumber,
        ]
      );

      const receiptBody = `Receipt ${receiptNumber} for ${d.paymentType} payment of $${(d.amountCents / 100).toFixed(2)}`;
      await tx.query(
        `INSERT INTO documents (id, property_id, unit_id, lease_id, uploader_id, owner_id, tenant_id, doc_type, filename, mime_type, size_bytes, storage_key, sha256)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'payment_receipt',$8,'application/pdf',$9,$10,$11)`,
        [
          newId('doc'),
          lease.property_id,
          lease.unit_id,
          lease.id,
          req.user!.id,
          lease.owner_id,
          lease.tenant_id,
          `${receiptNumber}.pdf`,
          receiptBody.length,
          `receipts/${receiptNumber}.pdf`,
          sha256Hex(receiptBody),
        ]
      );

      await queueNotification(
        {
          userId: lease.owner_id,
          eventType: 'payment_received',
          title: `Payment confirmed (${receiptNumber})`,
          body: `${req.user!.fullName} completed a ${d.paymentType} payment of $${(d.amountCents / 100).toFixed(2)}.`,
        },
        tx
      );
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'payment.confirmed',
          resourceType: 'payment',
          resourceId: paymentId,
          details: { receiptNumber, amountCents: d.amountCents, paymentType: d.paymentType },
          requestId: getRequestId(req),
        },
        tx
      );
      return payIns.rows[0];
    });

    sendOk(req, res, result, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/payments/webhook', async (req, res, next) => {
  try {
    const raw = JSON.stringify(req.body ?? {});
    const sig = String(req.headers['x-webhook-signature'] ?? '');
    if (!verifyWebhookSignature(raw, sig)) {
      sendError(req, res, 401, 'INVALID_WEBHOOK_SIGNATURE', 'Webhook HMAC signature verification failed');
      return;
    }
    const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId : newId('evt');
    await recordAudit({
      actorId: null,
      actorRole: 'webhook',
      action: 'payment.webhook_verified',
      resourceType: 'webhook',
      resourceId: eventId,
      details: { eventType: req.body?.eventType ?? 'payment.settled' },
      requestId: getRequestId(req),
    });
    sendOk(req, res, { accepted: true, eventId });
  } catch (err) {
    next(err);
  }
});

router.patch('/deposits/:id/refund', requireAuth, requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = refundDepositSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid deposit settlement input', parsed.error.flatten());
      return;
    }
    const depRes = await query<{
      id: string;
      lease_id: string;
      held_cents: string;
      status: string;
      owner_id: string;
      tenant_id: string;
      lease_status: string;
    }>(
      `SELECT d.*, l.owner_id, l.status AS lease_status
       FROM deposits d JOIN leases l ON l.id = d.lease_id
       WHERE d.id = $1`,
      [req.params.id]
    );
    const dep = depRes.rows[0];
    if (!dep) {
      sendError(req, res, 404, 'DEPOSIT_NOT_FOUND', 'Deposit not found');
      return;
    }
    if (req.user!.role === 'owner' && dep.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can settle this deposit');
      return;
    }
    if (dep.status !== 'held') {
      sendError(req, res, 409, 'INVALID_DEPOSIT_STATE', 'Only held deposits can be refunded');
      return;
    }
    const held = Number(dep.held_cents);
    if (parsed.data.deductionCents > held) {
      sendError(req, res, 400, 'DEDUCTION_EXCEEDS_HELD', 'Deduction cannot exceed held security deposit');
      return;
    }
    const refunded = held - parsed.data.deductionCents;
    const nextStatus = parsed.data.deductionCents > 0 ? 'partially_refunded' : 'refunded';

    const updated = await withTransaction(async (tx) => {
      const upd = await tx.query(
        `UPDATE deposits
         SET deduction_cents = $1,
             deduction_reason = $2,
             refunded_cents = $3,
             held_cents = 0,
             status = $4,
             updated_at = NOW()
         WHERE id = $5
         RETURNING *`,
        [parsed.data.deductionCents, parsed.data.deductionReason ?? null, refunded, nextStatus, dep.id]
      );
      await queueNotification(
        {
          userId: dep.tenant_id,
          eventType: 'deposit_settled',
          title: 'Security deposit settled',
          body: `Refund of $${(refunded / 100).toFixed(2)} processed (deductions: $${(parsed.data.deductionCents / 100).toFixed(2)}).`,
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
