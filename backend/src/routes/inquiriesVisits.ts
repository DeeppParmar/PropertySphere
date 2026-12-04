import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { newId } from '../lib/crypto.js';
import { parsePagination, sendError, sendOk } from '../lib/errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { queueNotification } from '../services/audit.js';

const router = Router();

const createInquirySchema = z.object({
  listingId: z.string().min(1),
  message: z.string().min(5).max(1000),
  preferredMoveIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const replyInquirySchema = z.object({
  brokerReply: z.string().min(2).max(1000),
  status: z.enum(['responded', 'closed']).default('responded'),
});

const createVisitSchema = z.object({
  listingId: z.string().min(1),
  scheduledAt: z.string().min(10),
  notes: z.string().max(500).optional(),
});

const visitStatusSchema = z.object({
  status: z.enum(['confirmed', 'completed', 'cancelled']),
  notes: z.string().max(500).optional(),
});

router.get('/inquiries', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];

    if (role === 'prospective_tenant' || role === 'active_tenant') {
      params.push(id);
      where = `i.prospect_id = $${params.length}`;
    } else if (role === 'broker') {
      params.push(id);
      where = `i.broker_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `p.owner_id = $${params.length}`;
    } else if (role === 'facility_manager') {
      sendError(req, res, 403, 'FORBIDDEN', 'Facility managers cannot access prospect inquiries');
      return;
    }

    const countRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM inquiries i
       JOIN listings l ON l.id = i.listing_id
       JOIN properties p ON p.id = l.property_id
       WHERE ${where}`,
      params
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT i.*, l.title AS listing_title, u.unit_number, p.name AS property_name,
              pr.full_name AS prospect_name, pr.email AS prospect_email
       FROM inquiries i
       JOIN listings l ON l.id = i.listing_id
       JOIN units u ON u.id = i.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users pr ON pr.id = i.prospect_id
       WHERE ${where}
       ORDER BY i.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/inquiries', requireAuth, requireRole('prospective_tenant', 'active_tenant'), async (req, res, next) => {
  try {
    const parsed = createInquirySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid inquiry payload', parsed.error.flatten());
      return;
    }
    const lstRes = await query<{ id: string; unit_id: string; broker_id: string; title: string }>(
      "SELECT id, unit_id, broker_id, title FROM listings WHERE id = $1 AND status = 'active'",
      [parsed.data.listingId]
    );
    const lst = lstRes.rows[0];
    if (!lst) {
      sendError(req, res, 404, 'LISTING_NOT_FOUND', 'Active listing not found');
      return;
    }

    const inqId = newId('inq');
    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO inquiries (id, listing_id, unit_id, prospect_id, broker_id, message, preferred_move_in)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [inqId, lst.id, lst.unit_id, req.user!.id, lst.broker_id, parsed.data.message.trim(), parsed.data.preferredMoveIn ?? null]
      );
      await queueNotification(
        {
          userId: lst.broker_id,
          eventType: 'new_inquiry',
          title: `New inquiry on ${lst.title}`,
          body: `${req.user!.fullName} asked: ${parsed.data.message.slice(0, 120)}`,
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

router.patch('/inquiries/:id/reply', requireAuth, requireRole('broker', 'admin'), async (req, res, next) => {
  try {
    const parsed = replyInquirySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid reply payload', parsed.error.flatten());
      return;
    }
    const existing = await query<{ id: string; broker_id: string; prospect_id: string }>(
      'SELECT id, broker_id, prospect_id FROM inquiries WHERE id = $1',
      [req.params.id]
    );
    const inq = existing.rows[0];
    if (!inq) {
      sendError(req, res, 404, 'INQUIRY_NOT_FOUND', 'Inquiry not found');
      return;
    }
    if (req.user!.role === 'broker' && inq.broker_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'You are not the assigned broker for this inquiry');
      return;
    }
    const updated = await withTransaction(async (tx) => {
      const upd = await tx.query(
        `UPDATE inquiries SET broker_reply = $1, status = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
        [parsed.data.brokerReply.trim(), parsed.data.status, inq.id]
      );
      await queueNotification(
        {
          userId: inq.prospect_id,
          eventType: 'inquiry_replied',
          title: 'Broker replied to your inquiry',
          body: parsed.data.brokerReply.slice(0, 140),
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

router.get('/visits', requireAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const { role, id } = req.user!;
    let where = '1=1';
    const params: unknown[] = [];

    if (role === 'prospective_tenant' || role === 'active_tenant') {
      params.push(id);
      where = `v.prospect_id = $${params.length}`;
    } else if (role === 'broker') {
      params.push(id);
      where = `v.broker_id = $${params.length}`;
    } else if (role === 'owner') {
      params.push(id);
      where = `p.owner_id = $${params.length}`;
    } else if (role === 'facility_manager') {
      sendError(req, res, 403, 'FORBIDDEN', 'Facility managers do not manage prospect site visits');
      return;
    }

    const totalRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM site_visits v
       JOIN listings l ON l.id = v.listing_id
       JOIN properties p ON p.id = l.property_id
       WHERE ${where}`,
      params
    );
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT v.*, l.title AS listing_title, u.unit_number, p.name AS property_name, p.address_line, p.city,
              pr.full_name AS prospect_name
       FROM site_visits v
       JOIN listings l ON l.id = v.listing_id
       JOIN units u ON u.id = v.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users pr ON pr.id = v.prospect_id
       WHERE ${where}
       ORDER BY v.scheduled_at ASC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/visits', requireAuth, requireRole('prospective_tenant', 'active_tenant'), async (req, res, next) => {
  try {
    const parsed = createVisitSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid visit payload', parsed.error.flatten());
      return;
    }
    const sched = new Date(parsed.data.scheduledAt);
    if (Number.isNaN(sched.getTime())) {
      sendError(req, res, 400, 'INVALID_DATE', 'scheduledAt must be a valid ISO timestamp');
      return;
    }
    const lstRes = await query<{ id: string; unit_id: string; broker_id: string; title: string }>(
      "SELECT id, unit_id, broker_id, title FROM listings WHERE id = $1 AND status = 'active'",
      [parsed.data.listingId]
    );
    const lst = lstRes.rows[0];
    if (!lst) {
      sendError(req, res, 404, 'LISTING_NOT_FOUND', 'Active listing not found');
      return;
    }
    const visitId = newId('vis');
    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO site_visits (id, listing_id, unit_id, prospect_id, broker_id, scheduled_at, notes, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'requested')
         RETURNING *`,
        [visitId, lst.id, lst.unit_id, req.user!.id, lst.broker_id, sched.toISOString(), parsed.data.notes ?? null]
      );
      await queueNotification(
        {
          userId: lst.broker_id,
          eventType: 'visit_requested',
          title: `Tour requested for ${lst.title}`,
          body: `${req.user!.fullName} requested a site visit on ${sched.toISOString().slice(0, 16)}.`,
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

router.patch('/visits/:id/status', requireAuth, async (req, res, next) => {
  try {
    const parsed = visitStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid visit status update', parsed.error.flatten());
      return;
    }
    const existing = await query<{ id: string; broker_id: string; prospect_id: string }>(
      'SELECT id, broker_id, prospect_id FROM site_visits WHERE id = $1',
      [req.params.id]
    );
    const visit = existing.rows[0];
    if (!visit) {
      sendError(req, res, 404, 'VISIT_NOT_FOUND', 'Site visit not found');
      return;
    }

    const { role, id } = req.user!;
    if (role === 'broker') {
      if (visit.broker_id !== id) {
        sendError(req, res, 403, 'FORBIDDEN', 'You are not the assigned broker for this tour');
        return;
      }
    } else if (role === 'prospective_tenant' || role === 'active_tenant') {
      if (visit.prospect_id !== id || parsed.data.status !== 'cancelled') {
        sendError(req, res, 403, 'FORBIDDEN', 'Applicants may only cancel their own tours');
        return;
      }
    } else if (role !== 'admin') {
      sendError(req, res, 403, 'FORBIDDEN', 'Not permitted to update tour status');
      return;
    }

    const updated = await withTransaction(async (tx) => {
      const upd = await tx.query(
        `UPDATE site_visits
         SET status = $1, notes = COALESCE($2, notes), updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [parsed.data.status, parsed.data.notes ?? null, visit.id]
      );
      await queueNotification(
        {
          userId: visit.prospect_id,
          eventType: 'visit_updated',
          title: `Site visit ${parsed.data.status}`,
          body: `Your property tour status is now ${parsed.data.status}.`,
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
