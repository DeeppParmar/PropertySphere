import { env } from '../config/env.js';

export interface PropertyMetricPayload {
  property_id: string;
  name: string;
  city: string;
  purchase_price_cents: number;
  monthly_operating_cost_cents: number;
  total_units: number;
  occupied_units: number;
  monthly_contracted_rent_cents: number;
  billed_rent_cents: number;
  overdue_rent_cents: number;
  maintenance_cost_cents: number;
}

export interface GeoListingPayload {
  id: string;
  property_id: string;
  property_name: string;
  city: string;
  title: string;
  latitude: number;
  longitude: number;
  monthly_rent_cents: number;
  bedrooms: number;
  area_sqft: number;
  status: string;
}

function haversineKmLocal(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a))) * 100) / 100;
}

async function postPython<T>(path: string, body: unknown, requestId?: string): Promise<T | null> {
  if (!env.pythonServiceUrl) return null;
  const base = env.pythonServiceUrl.replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(requestId ? { 'x-request-id': requestId } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runPortfolioAnalytics(
  properties: PropertyMetricPayload[],
  requestId?: string
): Promise<{ engine: 'python_fastapi' | 'node_fallback'; result: Record<string, unknown> }> {
  const py = await postPython<Record<string, unknown>>('/analytics/portfolio', { properties }, requestId);
  if (py) return { engine: 'python_fastapi', result: py };

  const capRate = 0.055;
  const grm = 14.5;
  let totUnits = 0;
  let totOccupied = 0;
  let totPurchase = 0;
  let totGross = 0;
  let totNoi = 0;
  let totBilled = 0;
  let totOverdue = 0;
  let totMaint = 0;

  const perProp = properties.map((p) => {
    const occ = p.total_units > 0 ? Math.round((p.occupied_units / p.total_units) * 10000) / 100 : 0;
    const annualGross = p.monthly_contracted_rent_cents * 12;
    const annualOp = p.monthly_operating_cost_cents * 12;
    const annualNoi = annualGross - annualOp - p.maintenance_cost_cents;
    const grossYield = Math.round((annualGross / p.purchase_price_cents) * 10000) / 100;
    const netYield = Math.round((annualNoi / p.purchase_price_cents) * 10000) / 100;
    const arrears = p.billed_rent_cents > 0 ? Math.round((p.overdue_rent_cents / p.billed_rent_cents) * 10000) / 100 : 0;
    const capVal = Math.max(0, Math.round(annualNoi / capRate));
    const grmVal = Math.round(annualGross * grm);
    const estVal = capVal > 0 ? Math.round((capVal + grmVal) / 2) : grmVal;

    totUnits += p.total_units;
    totOccupied += p.occupied_units;
    totPurchase += p.purchase_price_cents;
    totGross += annualGross;
    totNoi += annualNoi;
    totBilled += p.billed_rent_cents;
    totOverdue += p.overdue_rent_cents;
    totMaint += p.maintenance_cost_cents;

    return {
      property_id: p.property_id,
      name: p.name,
      city: p.city,
      occupancy_pct: occ,
      gross_yield_pct: grossYield,
      net_yield_pct: netYield,
      arrears_pct: arrears,
      maintenance_cost_cents: p.maintenance_cost_cents,
      annual_noi_cents: annualNoi,
      estimated_valuation_cents: estVal,
      cap_rate_valuation_cents: capVal,
      grm_valuation_cents: grmVal,
    };
  });

  const totCapVal = Math.max(0, Math.round(totNoi / capRate));
  const totGrmVal = Math.round(totGross * grm);
  return {
    engine: 'node_fallback',
    result: {
      summary: {
        total_properties: properties.length,
        total_units: totUnits,
        occupied_units: totOccupied,
        occupancy_pct: totUnits > 0 ? Math.round((totOccupied / totUnits) * 10000) / 100 : 0,
        gross_yield_pct: totPurchase > 0 ? Math.round((totGross / totPurchase) * 10000) / 100 : 0,
        net_yield_pct: totPurchase > 0 ? Math.round((totNoi / totPurchase) * 10000) / 100 : 0,
        arrears_pct: totBilled > 0 ? Math.round((totOverdue / totBilled) * 10000) / 100 : 0,
        overdue_rent_cents: totOverdue,
        maintenance_cost_cents: totMaint,
        annual_noi_cents: totNoi,
        estimated_portfolio_value_cents: totCapVal > 0 ? Math.round((totCapVal + totGrmVal) / 2) : totGrmVal,
      },
      properties: perProp,
      assumptions: {
        cap_rate: capRate,
        gross_rent_multiplier: grm,
        valuation_method:
          '50/50 blend of Direct Capitalization (NOI / cap_rate) and Gross Rent Multiplier (Annual Rent * GRM); indicative only.',
      },
    },
  };
}

export async function runGeoSearch(
  params: {
    originLat: number;
    originLng: number;
    radiusKm: number;
    minRentCents?: number;
    maxRentCents?: number;
    minBedrooms?: number;
    city?: string;
    sortBy: 'distance' | 'rent_asc' | 'rent_desc';
    listings: GeoListingPayload[];
  },
  requestId?: string
): Promise<{ engine: 'python_fastapi' | 'node_fallback'; result: Record<string, unknown> }> {
  const py = await postPython<Record<string, unknown>>(
    '/geo/search',
    {
      origin_lat: params.originLat,
      origin_lng: params.originLng,
      radius_km: params.radiusKm,
      min_rent_cents: params.minRentCents ?? null,
      max_rent_cents: params.maxRentCents ?? null,
      min_bedrooms: params.minBedrooms ?? null,
      city: params.city ?? null,
      sort_by: params.sortBy,
      listings: params.listings,
    },
    requestId
  );
  if (py) return { engine: 'python_fastapi', result: py };

  const cityFilter = params.city?.trim().toLowerCase();
  const results = params.listings
    .filter((item) => item.status === 'active')
    .filter((item) => !cityFilter || item.city.toLowerCase().includes(cityFilter))
    .filter((item) => params.minRentCents === undefined || item.monthly_rent_cents >= params.minRentCents)
    .filter((item) => params.maxRentCents === undefined || item.monthly_rent_cents <= params.maxRentCents)
    .filter((item) => params.minBedrooms === undefined || item.bedrooms >= params.minBedrooms)
    .map((item) => ({
      ...item,
      distance_km: haversineKmLocal(params.originLat, params.originLng, item.latitude, item.longitude),
      rent_per_sqft_usd: Math.round(((item.monthly_rent_cents / 100) / item.area_sqft) * 100) / 100,
    }))
    .filter((item) => item.distance_km <= params.radiusKm);

  results.sort((a, b) => {
    if (params.sortBy === 'rent_asc') return a.monthly_rent_cents - b.monthly_rent_cents;
    if (params.sortBy === 'rent_desc') return b.monthly_rent_cents - a.monthly_rent_cents;
    return a.distance_km - b.distance_km || a.monthly_rent_cents - b.monthly_rent_cents;
  });

  return {
    engine: 'node_fallback',
    result: {
      total_matches: results.length,
      origin: { latitude: params.originLat, longitude: params.originLng, radius_km: params.radiusKm },
      distance_method: 'Haversine spherical Earth distance (R=6371.0 km).',
      results,
      area_summary: [],
    },
  };
}
