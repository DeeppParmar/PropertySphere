import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { newId } from '../lib/crypto.js';
import { getRequestId, parsePagination, sendError, sendOk } from '../lib/errors.js';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.js';

const router = Router();

const createPropertySchema = z.object({
  name: z.string().min(2).max(160),
  addressLine: z.string().min(4).max(200),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(40),
  postalCode: z.string().min(3).max(20),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  propertyType: z.enum(['apartment', 'townhouse', 'commercial', 'duplex']),
  yearBuilt: z.number().int().min(1850).max(2100),
  purchasePriceCents: z.number().int().positive(),
  monthlyOperatingCostCents: z.number().int().min(0).default(0),
});

const createUnitSchema = z.object({
  unitNumber: z.string().min(1).max(30),
  floor: z.number().int().min(0).max(200).default(1),
  bedrooms: z.number().int().min(0).max(20),
  bathrooms: z.number().positive().max(20),
  areaSqft: z.number().int().positive().max(50000),
  marketRentCents: z.number().int().positive(),
  depositCents: z.number().int().min(0),
});

const updateUnitStatusSchema = z.object({
  status: z.enum(['available', 'reserved', 'occupied', 'maintenance']),
  marketRentCents: z.number().int().positive().optional(),
});

router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const role = req.user?.role;
    const userId = req.user?.id;

    let where = "p.status = 'active'";
    const params: unknown[] = [];

    if (role === 'owner' && userId) {
      params.push(userId);
      where = `p.owner_id = $${params.length}`;
    } else if (role === 'facility_manager' && userId) {
      params.push(userId);
      where = `p.facility_manager_id = $${params.length}`;
    }

    const totalRes = await query<{ count: string }>(`SELECT count(*)::text AS count FROM properties p WHERE ${where}`, params);
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const listRes = await query(
      `SELECT p.id, p.owner_id, p.facility_manager_id, p.name, p.address_line, p.city, p.state, p.postal_code,
              p.latitude, p.longitude, p.property_type, p.year_built,
              CASE WHEN $1::text IN ('owner', 'admin') THEN p.purchase_price_cents ELSE NULL END AS purchase_price_cents,
              CASE WHEN $1::text IN ('owner', 'admin') THEN p.monthly_operating_cost_cents ELSE NULL END AS monthly_operating_cost_cents,
              p.status,
              COUNT(u.id)::int AS unit_count,
              COUNT(u.id) FILTER (WHERE u.status = 'occupied')::int AS occupied_count,
              COUNT(u.id) FILTER (WHERE u.status = 'available')::int AS available_count
       FROM properties p
       LEFT JOIN units u ON u.property_id = p.id
       WHERE ${where}
       GROUP BY p.id
       ORDER BY p.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      [role ?? 'public', ...params.slice(0, params.length - 2), limit, offset].slice(1)
    );
    // Re-run cleanly with explicit role param at $N so index alignment is exact
    void listRes;
    const finalParams = [...params.slice(0, params.length - 2), role ?? 'public', limit, offset];
    const roleIdx = finalParams.length - 2;
    const limIdx = finalParams.length - 1;
    const offIdx = finalParams.length;
    const cleanRows = await query(
      `SELECT p.id, p.owner_id, p.facility_manager_id, p.name, p.address_line, p.city, p.state, p.postal_code,
              p.latitude, p.longitude, p.property_type, p.year_built,
              CASE WHEN $${roleIdx}::text IN ('owner', 'admin') THEN p.purchase_price_cents ELSE NULL END AS purchase_price_cents,
              CASE WHEN $${roleIdx}::text IN ('owner', 'admin') THEN p.monthly_operating_cost_cents ELSE NULL END AS monthly_operating_cost_cents,
              p.status,
              COUNT(u.id)::int AS unit_count,
              COUNT(u.id) FILTER (WHERE u.status = 'occupied')::int AS occupied_count,
              COUNT(u.id) FILTER (WHERE u.status = 'available')::int AS available_count
       FROM properties p
       LEFT JOIN units u ON u.property_id = p.id
       WHERE ${where}
       GROUP BY p.id
       ORDER BY p.created_at DESC
       LIMIT $${limIdx} OFFSET $${offIdx}`,
      finalParams
    );

    sendOk(req, res, cleanRows.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const propRes = await query<Record<string, unknown>>('SELECT * FROM properties WHERE id = $1', [req.params.id]);
    const prop = propRes.rows[0];
    if (!prop) {
      sendError(req, res, 404, 'PROPERTY_NOT_FOUND', 'Property not found');
      return;
    }
    if (req.user!.role === 'owner' && prop.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'You can only view properties you own');
      return;
    }
    const unitsRes = await query('SELECT * FROM units WHERE property_id = $1 ORDER BY unit_number ASC', [prop.id]);
    sendOk(req, res, { ...prop, units: unitsRes.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = createPropertySchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid property payload', parsed.error.flatten());
      return;
    }
    const d = parsed.data;
    const ownerId = req.user!.role === 'admin' && typeof req.body?.ownerId === 'string' ? req.body.ownerId : req.user!.id;
    const propertyId = newId('prop');

    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO properties (
           id, owner_id, facility_manager_id, name, address_line, city, state, postal_code,
           latitude, longitude, property_type, year_built, purchase_price_cents, monthly_operating_cost_cents
         ) VALUES ($1,$2,'usr_facility_1',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [
          propertyId,
          ownerId,
          d.name.trim(),
          d.addressLine.trim(),
          d.city.trim(),
          d.state.trim(),
          d.postalCode.trim(),
          d.latitude,
          d.longitude,
          d.propertyType,
          d.yearBuilt,
          d.purchasePriceCents,
          d.monthlyOperatingCostCents,
        ]
      );
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'property.created',
          resourceType: 'property',
          resourceId: propertyId,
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

router.post('/:id/units', requireAuth, requireRole('owner', 'admin'), async (req, res, next) => {
  try {
    const parsed = createUnitSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid unit payload', parsed.error.flatten());
      return;
    }
    const propRes = await query<{ id: string; owner_id: string }>('SELECT id, owner_id FROM properties WHERE id = $1', [
      req.params.id,
    ]);
    const prop = propRes.rows[0];
    if (!prop) {
      sendError(req, res, 404, 'PROPERTY_NOT_FOUND', 'Property not found');
      return;
    }
    if (req.user!.role === 'owner' && prop.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can add units to this property');
      return;
    }

    const d = parsed.data;
    const unitId = newId('unit');
    const ins = await query(
      `INSERT INTO units (id, property_id, unit_number, floor, bedrooms, bathrooms, area_sqft, market_rent_cents, deposit_cents)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [unitId, prop.id, d.unitNumber.trim(), d.floor, d.bedrooms, d.bathrooms, d.areaSqft, d.marketRentCents, d.depositCents]
    );
    sendOk(req, res, ins.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

router.patch('/units/:unitId', requireAuth, requireRole('owner', 'facility_manager', 'admin'), async (req, res, next) => {
  try {
    const parsed = updateUnitStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid unit update payload', parsed.error.flatten());
      return;
    }
    const unitRes = await query<{ id: string; status: string; owner_id: string; facility_manager_id: string | null }>(
      `SELECT u.id, u.status, p.owner_id, p.facility_manager_id
       FROM units u JOIN properties p ON p.id = u.property_id
       WHERE u.id = $1`,
      [req.params.unitId]
    );
    const unit = unitRes.rows[0];
    if (!unit) {
      sendError(req, res, 404, 'UNIT_NOT_FOUND', 'Unit not found');
      return;
    }
    if (req.user!.role === 'owner' && unit.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the property owner can modify this unit');
      return;
    }
    if (req.user!.role === 'facility_manager') {
      if (unit.facility_manager_id !== req.user!.id || !['available', 'maintenance'].includes(parsed.data.status)) {
        sendError(req, res, 403, 'FORBIDDEN', 'Facility managers may only toggle assigned units between maintenance and available');
        return;
      }
    }
    if (parsed.data.status === 'available') {
      const activeLease = await query(
        "SELECT id FROM leases WHERE unit_id = $1 AND status IN ('active', 'renewal_requested')",
        [unit.id]
      );
      if (activeLease.rowCount > 0) {
        sendError(req, res, 409, 'UNIT_HAS_ACTIVE_LEASE', 'Cannot mark unit available while an active lease exists');
        return;
      }
    }

    const updated = await query(
      `UPDATE units
       SET status = $1,
           market_rent_cents = COALESCE($2, market_rent_cents),
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [parsed.data.status, parsed.data.marketRentCents ?? null, unit.id]
    );
    sendOk(req, res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

export default router;
