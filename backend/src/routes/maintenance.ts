import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { getRequestId, parsePagination, sendError, sendOk } from '../lib/errors.js';
import { newId } from '../lib/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { queueNotification, recordAudit } from '../services/audit.js';

const router = Router();

const createMaintenanceSchema = z.object({
  unitId: z.string().min(1),
  title: z.string().min(4).max(160),
  description: z.string().min(6).max(1500),
  category: z.enum(['plumbing', 'electrical', 'hvac', 'appliance', 'structural', 'general']),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
});

const updateMaintenanceSchema = z.object({
  status: z.enum(['open', 'triaged', 'in_progress', 'resolved', 'closed']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  estimatedCostCents: z.number().int().min(0).optional(),
  actualCostCents: z.number().int().min(0).optional(),
  resolutionNotes: z.string().max(1000).optional(),
  scheduledFor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];

    if (role === 'active_tenant' || role === 'prospective_tenant') {
      params.push(id);
      where = `m.reported_by_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `p.owner_id = $${params.length}`;
    } else if (role === 'facility_manager') {
      params.push(id);
      where = `(p.facility_manager_id = $${params.length} OR m.assigned_to_id = $${params.length})`;
    } else if (role === 'broker') {
      sendError(req, res, 403, 'FORBIDDEN', 'Brokers do not manage maintenance tickets');
      return;
    }

    const totalRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM maintenance_requests m
       JOIN properties p ON p.id = m.property_id
       WHERE ${where}`,
      params
    );
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT m.*, u.unit_number, p.name AS property_name, p.city,
              r.full_name AS reported_by_name, a.full_name AS assigned_to_name
       FROM maintenance_requests m
       JOIN units u ON u.id = m.unit_id
       JOIN properties p ON p.id = m.property_id
       JOIN users r ON r.id = m.reported_by_id
       LEFT JOIN users a ON a.id = m.assigned_to_id
       WHERE ${where}
       ORDER BY CASE m.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, m.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requireRole('active_tenant', 'owner', 'facility_manager', 'admin'), async (req, res, next) => {
  try {
    const parsed = createMaintenanceSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid maintenance request', parsed.error.flatten());
      return;
    }
    const d = parsed.data;
    const unitRes = await query<{ id: string; property_id: string; owner_id: string; facility_manager_id: string | null }>(
      `SELECT u.id, u.property_id, p.owner_id, p.facility_manager_id
       FROM units u JOIN properties p ON p.id = u.property_id
       WHERE u.id = $1`,
      [d.unitId]
    );
    const unit = unitRes.rows[0];
    if (!unit) {
      sendError(req, res, 404, 'UNIT_NOT_FOUND', 'Unit not found');
      return;
    }

    let leaseId: string | null = null;
    if (req.user!.role === 'active_tenant') {
      const leaseRes = await query<{ id: string }>(
        "SELECT id FROM leases WHERE unit_id = $1 AND tenant_id = $2 AND status IN ('active', 'renewal_requested')",
        [unit.id, req.user!.id]
      );
      if (leaseRes.rowCount === 0) {
        sendError(req, res, 403, 'FORBIDDEN', 'Tenants can only report maintenance for units they actively lease');
        return;
      }
      leaseId = leaseRes.rows[0].id;
    } else if (req.user!.role === 'owner' && unit.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Owners can only create tickets for their own properties');
      return;
    }

    const reqId = newId('mnt');
    const assignedTo = unit.facility_manager_id ?? 'usr_facility_1';
    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO maintenance_requests (
           id, property_id, unit_id, lease_id, reported_by_id, assigned_to_id,
           title, description, category, priority, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open')
         RETURNING *`,
        [reqId, unit.property_id, unit.id, leaseId, req.user!.id, assignedTo, d.title.trim(), d.description.trim(), d.category, d.priority]
      );
      await queueNotification(
        {
          userId: assignedTo,
          eventType: 'maintenance_opened',
          title: `${d.priority.toUpperCase()} maintenance ticket: ${d.title.trim()}`,
          body: d.description.slice(0, 140),
        },
        tx
      );
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'maintenance.created',
          resourceType: 'maintenance_request',
          resourceId: reqId,
          requestId: getRequestId(req),
        },
        tx
      );
      return ins.rows[0];
    });
    sendOk(req, res, created, 201);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireAuth, requireRole('facility_manager', 'owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateMaintenanceSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid maintenance update', parsed.error.flatten());
      return;
    }
    const existing = await query<{
      id: string;
      reported_by_id: string;
      owner_id: string;
      facility_manager_id: string | null;
      title: string;
    }>(
      `SELECT m.id, m.reported_by_id, m.title, p.owner_id, p.facility_manager_id
       FROM maintenance_requests m JOIN properties p ON p.id = m.property_id
       WHERE m.id = $1`,
      [req.params.id]
    );
    const ticket = existing.rows[0];
    if (!ticket) {
      sendError(req, res, 404, 'MAINTENANCE_NOT_FOUND', 'Maintenance request not found');
      return;
    }
    if (req.user!.role === 'owner' && ticket.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can update this ticket');
      return;
    }
    if (req.user!.role === 'facility_manager' && ticket.facility_manager_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Ticket is not assigned to your facility portfolio');
      return;
    }

    const d = parsed.data;
    const updated = await withTransaction(async (tx) => {
      const upd = await tx.query(
        `UPDATE maintenance_requests
         SET status = COALESCE($1, status),
             priority = COALESCE($2, priority),
             estimated_cost_cents = COALESCE($3, estimated_cost_cents),
             actual_cost_cents = COALESCE($4, actual_cost_cents),
             resolution_notes = COALESCE($5, resolution_notes),
             scheduled_for = COALESCE($6::date, scheduled_for),
             updated_at = NOW()
         WHERE id = $7
         RETURNING *`,
        [
          d.status ?? null,
          d.priority ?? null,
          d.estimatedCostCents ?? null,
          d.actualCostCents ?? null,
          d.resolutionNotes ?? null,
          d.scheduledFor ?? null,
          ticket.id,
        ]
      );
      if (d.status) {
        await queueNotification(
          {
            userId: ticket.reported_by_id,
            eventType: 'maintenance_updated',
            title: `Ticket updated: ${ticket.title}`,
            body: `Status changed to ${d.status}. ${d.resolutionNotes ?? ''}`.trim(),
          },
          tx
        );
      }
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'maintenance.updated',
          resourceType: 'maintenance_request',
          resourceId: ticket.id,
          details: d,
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
