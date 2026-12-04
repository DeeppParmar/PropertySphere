import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { getRequestId, sendError, sendOk } from '../lib/errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.js';
import { runPortfolioAnalytics, type PropertyMetricPayload } from '../services/pythonBridge.js';

const router = Router();

const updateRoleSchema = z.object({
  role: z.enum(['prospective_tenant', 'active_tenant', 'owner', 'broker', 'facility_manager', 'admin']),
  isActive: z.boolean().optional(),
});

async function buildAnalyticsMetrics(ownerId?: string): Promise<PropertyMetricPayload[]> {
  const where = ownerId ? 'WHERE p.owner_id = $1' : '';
  const params = ownerId ? [ownerId] : [];
  const rows = await query<{
    id: string;
    name: string;
    city: string;
    purchase_price_cents: string;
    monthly_operating_cost_cents: string;
    total_units: number;
    occupied_units: number;
    monthly_contracted_rent_cents: string;
    billed_rent_cents: string;
    overdue_rent_cents: string;
    maintenance_cost_cents: string;
  }>(
    `SELECT p.id, p.name, p.city, p.purchase_price_cents, p.monthly_operating_cost_cents,
            (SELECT count(*)::int FROM units u WHERE u.property_id = p.id) AS total_units,
            (SELECT count(*)::int FROM units u WHERE u.property_id = p.id AND u.status = 'occupied') AS occupied_units,
            COALESCE((SELECT sum(l.monthly_rent_cents)::text FROM leases l WHERE l.property_id = p.id AND l.status IN ('active','renewal_requested')), '0') AS monthly_contracted_rent_cents,
            COALESCE((SELECT sum(rs.amount_due_cents + rs.late_fee_cents)::text FROM rent_schedules rs JOIN leases l ON l.id = rs.lease_id WHERE l.property_id = p.id), '0') AS billed_rent_cents,
            COALESCE((SELECT sum(rs.amount_due_cents + rs.late_fee_cents - rs.amount_paid_cents)::text FROM rent_schedules rs JOIN leases l ON l.id = rs.lease_id WHERE l.property_id = p.id AND rs.status = 'overdue'), '0') AS overdue_rent_cents,
            COALESCE((SELECT sum(CASE WHEN m.actual_cost_cents > 0 THEN m.actual_cost_cents ELSE m.estimated_cost_cents END)::text FROM maintenance_requests m WHERE m.property_id = p.id), '0') AS maintenance_cost_cents
     FROM properties p
     ${where}
     ORDER BY p.name ASC`,
    params
  );

  return rows.rows.map((r) => ({
    property_id: r.id,
    name: r.name,
    city: r.city,
    purchase_price_cents: Number(r.purchase_price_cents),
    monthly_operating_cost_cents: Number(r.monthly_operating_cost_cents),
    total_units: r.total_units,
    occupied_units: r.occupied_units,
    monthly_contracted_rent_cents: Number(r.monthly_contracted_rent_cents),
    billed_rent_cents: Number(r.billed_rent_cents),
    overdue_rent_cents: Number(r.overdue_rent_cents),
    maintenance_cost_cents: Number(r.maintenance_cost_cents),
  }));
}

router.get('/owner/analytics', requireAuth, requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const ownerScope = req.user!.role === 'owner' ? req.user!.id : undefined;
    const metrics = await buildAnalyticsMetrics(ownerScope);
    if (metrics.length === 0) {
      sendOk(req, res, { summary: { total_properties: 0 }, properties: [], engine: 'empty' });
      return;
    }
    const out = await runPortfolioAnalytics(metrics, getRequestId(req));
    sendOk(req, res, { ...out.result, engine: out.engine });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/analytics', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const metrics = await buildAnalyticsMetrics();
    const out = await runPortfolioAnalytics(metrics, getRequestId(req));
    sendOk(req, res, { ...out.result, engine: out.engine });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/users', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const usersRes = await query(
      'SELECT id, email, full_name, phone, role, is_active, created_at FROM users ORDER BY created_at ASC'
    );
    sendOk(req, res, usersRes.rows);
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/users/:id/role', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const parsed = updateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid role update payload', parsed.error.flatten());
      return;
    }
    const targetUserId = String(req.params.id);
    if (targetUserId === req.user!.id && parsed.data.role !== 'admin') {
      sendError(req, res, 400, 'SELF_DEMOTION_BLOCKED', 'Admins cannot demote their own active session');
      return;
    }
    const upd = await query(
      `UPDATE users
       SET role = $1, is_active = COALESCE($2, is_active), updated_at = NOW()
       WHERE id = $3
       RETURNING id, email, full_name, role, is_active`,
      [parsed.data.role, parsed.data.isActive ?? null, targetUserId]
    );
    if (upd.rowCount === 0) {
      sendError(req, res, 404, 'USER_NOT_FOUND', 'User not found');
      return;
    }
    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'admin.user_role_updated',
      resourceType: 'user',
      resourceId: targetUserId,
      details: parsed.data,
      requestId: getRequestId(req),
    });
    sendOk(req, res, upd.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.get('/admin/audit-logs', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const logs = await query(
      `SELECT a.*, u.email AS actor_email, u.full_name AS actor_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT 100`
    );
    sendOk(req, res, logs.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/admin/incidents/overlap-check', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const conflicts = await query(
      `SELECT l1.unit_id, l1.id AS lease_a, l2.id AS lease_b, l1.start_date, l1.end_date
       FROM leases l1
       JOIN leases l2 ON l1.unit_id = l2.unit_id AND l1.id < l2.id
       WHERE l1.status IN ('active', 'renewal_requested')
         AND l2.status IN ('active', 'renewal_requested')
         AND l1.start_date <= l2.end_date AND l1.end_date >= l2.start_date`
    );
    const pendingAppsWithoutLease = await query(
      `SELECT a.id, a.unit_id, a.applicant_id
       FROM applications a
       LEFT JOIN leases l ON l.application_id = a.id
       WHERE a.status = 'approved' AND l.id IS NULL`
    );
    sendOk(req, res, {
      overlappingActiveLeases: conflicts.rows,
      approvedWithoutContract: pendingAppsWithoutLease.rows,
      healthy: conflicts.rowCount === 0 && pendingAppsWithoutLease.rowCount === 0,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/notifications', requireAuth, async (req, res, next) => {
  try {
    const rows = await query(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30',
      [req.user!.id]
    );
    sendOk(req, res, rows.rows);
  } catch (err) {
    next(err);
  }
});

router.patch('/notifications/:id/read', requireAuth, async (req, res, next) => {
  try {
    const upd = await query(
      'UPDATE notifications SET read_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *',
      [req.params.id, req.user!.id]
    );
    if (upd.rowCount === 0) {
      sendError(req, res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
      return;
    }
    sendOk(req, res, upd.rows[0]);
  } catch (err) {
    next(err);
  }
});

export default router;
