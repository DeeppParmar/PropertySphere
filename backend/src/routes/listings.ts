import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { newId } from '../lib/crypto.js';
import { getRequestId, parsePagination, sendError, sendOk } from '../lib/errors.js';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.js';
import { runGeoSearch, type GeoListingPayload } from '../services/pythonBridge.js';

const router = Router();

const createListingSchema = z.object({
  unitId: z.string().min(1),
  title: z.string().min(4).max(160),
  description: z.string().min(10).max(2000),
  monthlyRentCents: z.number().int().positive(),
  depositCents: z.number().int().min(0),
  availableFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  minLeaseMonths: z.number().int().min(1).max(60).default(12),
  amenities: z.array(z.string()).default([]),
  brokerId: z.string().optional(),
});

const patchListingSchema = z.object({
  status: z.enum(['draft', 'active', 'paused', 'leased']).optional(),
  monthlyRentCents: z.number().int().positive().optional(),
  title: z.string().min(4).max(160).optional(),
});

router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query);
    const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    const minBedrooms = req.query.minBedrooms !== undefined ? Number(req.query.minBedrooms) : null;
    const maxRentCents = req.query.maxRentCents !== undefined ? Number(req.query.maxRentCents) : null;
    const includeAll = req.query.includeAll === 'true' && req.user && ['owner', 'broker', 'admin'].includes(req.user.role);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (!includeAll) {
      conditions.push("l.status = 'active'");
    } else if (req.user!.role === 'owner') {
      params.push(req.user!.id);
      conditions.push(`p.owner_id = $${params.length}`);
    } else if (req.user!.role === 'broker') {
      params.push(req.user!.id);
      conditions.push(`l.broker_id = $${params.length}`);
    }

    if (city) {
      params.push(`%${city}%`);
      conditions.push(`p.city ILIKE $${params.length}`);
    }
    if (minBedrooms !== null && Number.isFinite(minBedrooms)) {
      params.push(minBedrooms);
      conditions.push(`u.bedrooms >= $${params.length}`);
    }
    if (maxRentCents !== null && Number.isFinite(maxRentCents)) {
      params.push(maxRentCents);
      conditions.push(`l.monthly_rent_cents <= $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const totalRes = await query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM listings l
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       ${where}`,
      params
    );
    const total = Number(totalRes.rows[0]?.count ?? 0);

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT l.id, l.unit_id, l.property_id, l.broker_id, l.title, l.description,
              l.monthly_rent_cents, l.deposit_cents, l.available_from, l.min_lease_months,
              l.amenities, l.status, l.published_at,
              u.unit_number, u.bedrooms, u.bathrooms::float AS bathrooms, u.area_sqft, u.status AS unit_status,
              p.name AS property_name, p.address_line, p.city, p.state, p.postal_code,
              p.latitude, p.longitude, p.property_type, p.owner_id,
              b.full_name AS broker_name
       FROM listings l
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users b ON b.id = l.broker_id
       ${where}
       ORDER BY l.published_at DESC NULLS LAST, l.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    sendOk(req, res, rowsRes.rows, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.get('/search/geo', async (req, res, next) => {
  try {
    const originLat = Number(req.query.lat ?? 30.26);
    const originLng = Number(req.query.lng ?? -97.75);
    const radiusKm = Number(req.query.radiusKm ?? 50);
    const minBedrooms = req.query.minBedrooms !== undefined && req.query.minBedrooms !== '' ? Number(req.query.minBedrooms) : undefined;
    const maxRentCents = req.query.maxRentCents !== undefined && req.query.maxRentCents !== '' ? Number(req.query.maxRentCents) : undefined;
    const city = typeof req.query.city === 'string' && req.query.city.trim() ? req.query.city.trim() : undefined;
    const sortBy = req.query.sortBy === 'rent_asc' || req.query.sortBy === 'rent_desc' ? req.query.sortBy : 'distance';

    if (!Number.isFinite(originLat) || originLat < -90 || originLat > 90 || !Number.isFinite(originLng) || originLng < -180 || originLng > 180) {
      sendError(req, res, 400, 'INVALID_COORDINATES', 'Valid lat (-90..90) and lng (-180..180) are required');
      return;
    }

    const rowsRes = await query<{
      id: string;
      property_id: string;
      property_name: string;
      city: string;
      title: string;
      latitude: number;
      longitude: number;
      monthly_rent_cents: string;
      bedrooms: number;
      area_sqft: number;
      status: string;
    }>(
      `SELECT l.id, l.property_id, p.name AS property_name, p.city, l.title,
              p.latitude, p.longitude, l.monthly_rent_cents, u.bedrooms, u.area_sqft, l.status
       FROM listings l
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       WHERE l.status = 'active'`
    );

    const payload: GeoListingPayload[] = rowsRes.rows.map((r) => ({
      ...r,
      monthly_rent_cents: Number(r.monthly_rent_cents),
    }));

    const out = await runGeoSearch(
      { originLat, originLng, radiusKm, minBedrooms, maxRentCents, city, sortBy, listings: payload },
      getRequestId(req)
    );
    sendOk(req, res, { ...out.result, engine: out.engine });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const rowRes = await query(
      `SELECT l.*, u.unit_number, u.floor, u.bedrooms, u.bathrooms::float AS bathrooms, u.area_sqft, u.status AS unit_status,
              p.name AS property_name, p.address_line, p.city, p.state, p.postal_code, p.latitude, p.longitude,
              p.property_type, p.year_built, p.owner_id,
              b.full_name AS broker_name, b.email AS broker_email
       FROM listings l
       JOIN units u ON u.id = l.unit_id
       JOIN properties p ON p.id = l.property_id
       JOIN users b ON b.id = l.broker_id
       WHERE l.id = $1`,
      [req.params.id]
    );
    if (rowRes.rowCount === 0) {
      sendError(req, res, 404, 'LISTING_NOT_FOUND', 'Listing not found');
      return;
    }
    sendOk(req, res, rowRes.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requireRole('owner', 'broker', 'admin'), async (req, res, next) => {
  try {
    const parsed = createListingSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid listing input', parsed.error.flatten());
      return;
    }
    const d = parsed.data;
    const unitRes = await query<{ id: string; property_id: string; owner_id: string; status: string }>(
      `SELECT u.id, u.property_id, u.status, p.owner_id
       FROM units u JOIN properties p ON p.id = u.property_id
       WHERE u.id = $1`,
      [d.unitId]
    );
    const unit = unitRes.rows[0];
    if (!unit) {
      sendError(req, res, 404, 'UNIT_NOT_FOUND', 'Unit not found');
      return;
    }
    if (req.user!.role === 'owner' && unit.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'Only the owner of this property can create a listing for its unit');
      return;
    }
    if (unit.status !== 'available') {
      sendError(req, res, 409, 'UNIT_NOT_AVAILABLE', `Unit is currently '${unit.status}' and cannot be published`);
      return;
    }

    const brokerId = req.user!.role === 'broker' ? req.user!.id : d.brokerId ?? 'usr_broker_1';
    const listingId = newId('lst');
    const created = await withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO listings (
           id, unit_id, property_id, broker_id, title, description,
           monthly_rent_cents, deposit_cents, available_from, min_lease_months, amenities, status, published_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,'active',NOW())
         RETURNING *`,
        [
          listingId,
          unit.id,
          unit.property_id,
          brokerId,
          d.title.trim(),
          d.description.trim(),
          d.monthlyRentCents,
          d.depositCents,
          d.availableFrom,
          d.minLeaseMonths,
          JSON.stringify(d.amenities),
        ]
      );
      await recordAudit(
        {
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: 'listing.published',
          resourceType: 'listing',
          resourceId: listingId,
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

router.patch('/:id', requireAuth, requireRole('owner', 'broker', 'admin'), async (req, res, next) => {
  try {
    const parsed = patchListingSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid listing update', parsed.error.flatten());
      return;
    }
    const existing = await query<{ id: string; broker_id: string; owner_id: string }>(
      `SELECT l.id, l.broker_id, p.owner_id
       FROM listings l JOIN properties p ON p.id = l.property_id
       WHERE l.id = $1`,
      [req.params.id]
    );
    const row = existing.rows[0];
    if (!row) {
      sendError(req, res, 404, 'LISTING_NOT_FOUND', 'Listing not found');
      return;
    }
    if (req.user!.role === 'owner' && row.owner_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'You do not own this listing');
      return;
    }
    if (req.user!.role === 'broker' && row.broker_id !== req.user!.id) {
      sendError(req, res, 403, 'FORBIDDEN', 'You are not the assigned broker for this listing');
      return;
    }

    const updated = await query(
      `UPDATE listings
       SET status = COALESCE($1, status),
           monthly_rent_cents = COALESCE($2, monthly_rent_cents),
           title = COALESCE($3, title),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [parsed.data.status ?? null, parsed.data.monthlyRentCents ?? null, parsed.data.title ?? null, row.id]
    );
    sendOk(req, res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

export default router;
