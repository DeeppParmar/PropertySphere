"""Micro-benchmark for PropertySphere FastAPI analytics & geospatial search."""

import time

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

SAMPLE_LISTINGS = [
    {
        "id": f"lst_{i}",
        "property_id": f"prop_{i % 25}",
        "property_name": f"Property {i % 25}",
        "city": ["Austin", "Denver", "Seattle"][i % 3],
        "title": f"Unit {i}",
        "latitude": 30.25 + (i % 40) * 0.005,
        "longitude": -97.75 + (i % 40) * 0.005,
        "monthly_rent_cents": 160000 + (i % 10) * 20000,
        "bedrooms": (i % 3) + 1,
        "area_sqft": 700 + (i % 5) * 150,
        "status": "active",
    }
    for i in range(1000)
]

t0 = time.perf_counter()
res = client.post(
    "/geo/search",
    json={"origin_lat": 30.26, "origin_lng": -97.75, "radius_km": 20.0, "listings": SAMPLE_LISTINGS},
)
elapsed_ms = (time.perf_counter() - t0) * 1000
assert res.status_code == 200
print(f"geo_search(1000 listings): {elapsed_ms:.2f} ms, matches={res.json()['total_matches']}")
