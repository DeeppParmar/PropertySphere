"""PropertySphere Python FastAPI service: property financial analytics & geospatial search."""

from __future__ import annotations

import math
import time
import uuid
from typing import Literal, Optional

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

EARTH_RADIUS_KM = 6371.0

app = FastAPI(
    title="PropertySphere Analytics & Geospatial Service",
    version="1.0.0",
    description="Bounded Python service for property occupancy, yield, arrears, valuation indicators, and Haversine geospatial search.",
)


@app.middleware("http")
async def request_context_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or f"req_{uuid.uuid4().hex[:12]}"
    start = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
    response.headers["x-request-id"] = request_id
    response.headers["x-response-time-ms"] = str(elapsed_ms)
    return response


@app.exception_handler(Exception)
async def safe_exception_handler(_request: Request, _exc: Exception):
    return JSONResponse(
        status_code=500,
        content={"error": {"code": "INTERNAL_ERROR", "message": "Unexpected analytics service error"}},
    )


class PropertyMetricsInput(BaseModel):
    property_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    city: str = Field(min_length=1)
    purchase_price_cents: int = Field(gt=0)
    monthly_operating_cost_cents: int = Field(ge=0)
    total_units: int = Field(ge=0)
    occupied_units: int = Field(ge=0)
    monthly_contracted_rent_cents: int = Field(ge=0)
    billed_rent_cents: int = Field(ge=0)
    overdue_rent_cents: int = Field(ge=0)
    maintenance_cost_cents: int = Field(ge=0)

    @model_validator(mode="after")
    def check_unit_counts(self) -> "PropertyMetricsInput":
        if self.occupied_units > self.total_units:
            raise ValueError("occupied_units cannot exceed total_units")
        if self.overdue_rent_cents > self.billed_rent_cents and self.billed_rent_cents > 0:
            raise ValueError("overdue_rent_cents cannot exceed billed_rent_cents")
        return self


class AnalyticsRequest(BaseModel):
    properties: list[PropertyMetricsInput] = Field(min_length=1, max_length=500)
    assumed_cap_rate: float = Field(default=0.055, gt=0.01, lt=0.25)
    assumed_grm: float = Field(default=14.5, gt=2.0, lt=40.0)


class ListingGeoItem(BaseModel):
    id: str
    property_id: str
    property_name: str
    city: str
    title: str
    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)
    monthly_rent_cents: int = Field(gt=0)
    bedrooms: int = Field(ge=0)
    area_sqft: int = Field(gt=0)
    status: str = "active"


class GeoSearchRequest(BaseModel):
    origin_lat: float = Field(ge=-90.0, le=90.0)
    origin_lng: float = Field(ge=-180.0, le=180.0)
    radius_km: float = Field(default=25.0, ge=0.0, le=5000.0)
    min_rent_cents: Optional[int] = Field(default=None, ge=0)
    max_rent_cents: Optional[int] = Field(default=None, ge=0)
    min_bedrooms: Optional[int] = Field(default=None, ge=0)
    city: Optional[str] = None
    sort_by: Literal["distance", "rent_asc", "rent_desc"] = "distance"
    listings: list[ListingGeoItem] = Field(default_factory=list, max_length=2000)

    @model_validator(mode="after")
    def validate_rent_bounds(self) -> "GeoSearchRequest":
        if self.min_rent_cents is not None and self.max_rent_cents is not None:
            if self.min_rent_cents > self.max_rent_cents:
                raise ValueError("min_rent_cents cannot exceed max_rent_cents")
        return self


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle spherical Earth distance (WGS-84 mean radius 6371 km)."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return round(EARTH_RADIUS_KM * c, 2)


@app.get("/health")
def health():
    return {"status": "ok", "service": "propertysphere-py"}


@app.get("/ready")
def ready():
    return {"status": "ready", "service": "propertysphere-py", "earth_radius_km": EARTH_RADIUS_KM}


@app.post("/analytics/portfolio")
def compute_portfolio_analytics(payload: AnalyticsRequest):
    per_property = []
    tot_units = 0
    tot_occupied = 0
    tot_purchase = 0
    tot_annual_gross = 0
    tot_annual_noi = 0
    tot_billed = 0
    tot_overdue = 0
    tot_maint = 0

    for p in payload.properties:
        occupancy_pct = round((p.occupied_units / p.total_units) * 100.0, 2) if p.total_units > 0 else 0.0
        annual_gross = p.monthly_contracted_rent_cents * 12
        annual_op = p.monthly_operating_cost_cents * 12
        annual_noi = annual_gross - annual_op - p.maintenance_cost_cents
        gross_yield_pct = round((annual_gross / p.purchase_price_cents) * 100.0, 2)
        net_yield_pct = round((annual_noi / p.purchase_price_cents) * 100.0, 2)
        arrears_pct = round((p.overdue_rent_cents / p.billed_rent_cents) * 100.0, 2) if p.billed_rent_cents > 0 else 0.0

        cap_val_cents = max(0, int(round(annual_noi / payload.assumed_cap_rate)))
        grm_val_cents = int(round(annual_gross * payload.assumed_grm))
        blended_val_cents = int(round((cap_val_cents + grm_val_cents) / 2.0)) if cap_val_cents > 0 else grm_val_cents

        tot_units += p.total_units
        tot_occupied += p.occupied_units
        tot_purchase += p.purchase_price_cents
        tot_annual_gross += annual_gross
        tot_annual_noi += annual_noi
        tot_billed += p.billed_rent_cents
        tot_overdue += p.overdue_rent_cents
        tot_maint += p.maintenance_cost_cents

        per_property.append(
            {
                "property_id": p.property_id,
                "name": p.name,
                "city": p.city,
                "occupancy_pct": occupancy_pct,
                "gross_yield_pct": gross_yield_pct,
                "net_yield_pct": net_yield_pct,
                "arrears_pct": arrears_pct,
                "maintenance_cost_cents": p.maintenance_cost_cents,
                "annual_noi_cents": annual_noi,
                "estimated_valuation_cents": blended_val_cents,
                "cap_rate_valuation_cents": cap_val_cents,
                "grm_valuation_cents": grm_val_cents,
            }
        )

    portfolio_occupancy = round((tot_occupied / tot_units) * 100.0, 2) if tot_units > 0 else 0.0
    portfolio_gross_yield = round((tot_annual_gross / tot_purchase) * 100.0, 2) if tot_purchase > 0 else 0.0
    portfolio_net_yield = round((tot_annual_noi / tot_purchase) * 100.0, 2) if tot_purchase > 0 else 0.0
    portfolio_arrears = round((tot_overdue / tot_billed) * 100.0, 2) if tot_billed > 0 else 0.0
    tot_cap_val = max(0, int(round(tot_annual_noi / payload.assumed_cap_rate)))
    tot_grm_val = int(round(tot_annual_gross * payload.assumed_grm))

    return {
        "summary": {
            "total_properties": len(payload.properties),
            "total_units": tot_units,
            "occupied_units": tot_occupied,
            "occupancy_pct": portfolio_occupancy,
            "gross_yield_pct": portfolio_gross_yield,
            "net_yield_pct": portfolio_net_yield,
            "arrears_pct": portfolio_arrears,
            "overdue_rent_cents": tot_overdue,
            "maintenance_cost_cents": tot_maint,
            "annual_noi_cents": tot_annual_noi,
            "estimated_portfolio_value_cents": int(round((tot_cap_val + tot_grm_val) / 2.0)) if tot_cap_val > 0 else tot_grm_val,
        },
        "properties": per_property,
        "assumptions": {
            "cap_rate": payload.assumed_cap_rate,
            "gross_rent_multiplier": payload.assumed_grm,
            "valuation_method": "50/50 blend of Direct Capitalization (NOI / cap_rate) and Gross Rent Multiplier (Annual Rent * GRM); indicative only, not a certified appraisal.",
            "noi_formula": "(monthly_contracted_rent * 12) - (monthly_operating_cost * 12) - trailing_maintenance_cost",
        },
    }


@app.post("/geo/search")
def geo_search(payload: GeoSearchRequest):
    matches = []
    city_filter = payload.city.strip().lower() if payload.city else None

    for item in payload.listings:
        if item.status != "active":
            continue
        if city_filter and city_filter not in item.city.lower():
            continue
        if payload.min_rent_cents is not None and item.monthly_rent_cents < payload.min_rent_cents:
            continue
        if payload.max_rent_cents is not None and item.monthly_rent_cents > payload.max_rent_cents:
            continue
        if payload.min_bedrooms is not None and item.bedrooms < payload.min_bedrooms:
            continue

        dist_km = haversine_km(payload.origin_lat, payload.origin_lng, item.latitude, item.longitude)
        if dist_km <= payload.radius_km:
            rent_per_sqft = round((item.monthly_rent_cents / 100.0) / item.area_sqft, 2)
            matches.append(
                {
                    **item.model_dump(),
                    "distance_km": dist_km,
                    "rent_per_sqft_usd": rent_per_sqft,
                }
            )

    if payload.sort_by == "distance":
        matches.sort(key=lambda x: (x["distance_km"], x["monthly_rent_cents"]))
    elif payload.sort_by == "rent_asc":
        matches.sort(key=lambda x: (x["monthly_rent_cents"], x["distance_km"]))
    else:
        matches.sort(key=lambda x: (-x["monthly_rent_cents"], x["distance_km"]))

    by_city: dict[str, list[dict]] = {}
    for m in matches:
        by_city.setdefault(m["city"], []).append(m)

    area_summary = []
    for city_name, rows in sorted(by_city.items()):
        rents = sorted(r["monthly_rent_cents"] for r in rows)
        mid = len(rents) // 2
        median_rent = rents[mid] if len(rents) % 2 == 1 else (rents[mid - 1] + rents[mid]) // 2
        avg_psf = round(sum(r["rent_per_sqft_usd"] for r in rows) / len(rows), 2)
        area_summary.append(
            {
                "city": city_name,
                "active_listings": len(rows),
                "avg_rent_cents": sum(rents) // len(rents),
                "median_rent_cents": median_rent,
                "avg_rent_per_sqft_usd": avg_psf,
            }
        )

    return {
        "total_matches": len(matches),
        "origin": {"latitude": payload.origin_lat, "longitude": payload.origin_lng, "radius_km": payload.radius_km},
        "distance_method": "Haversine spherical Earth distance (R=6371.0 km); suitable for metro-scale proximity search without PostGIS dependency.",
        "results": matches,
        "area_summary": area_summary,
    }
