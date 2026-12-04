from fastapi.testclient import TestClient

from app.main import app, haversine_km

client = TestClient(app)


def test_health_and_ready():
    r1 = client.get("/health")
    assert r1.status_code == 200
    assert r1.json()["status"] == "ok"
    assert "x-request-id" in r1.headers

    r2 = client.get("/ready")
    assert r2.status_code == 200
    assert r2.json()["earth_radius_km"] == 6371.0


def test_portfolio_analytics_success_and_zero_division_boundary():
    res = client.post(
        "/analytics/portfolio",
        json={
            "assumed_cap_rate": 0.06,
            "assumed_grm": 15.0,
            "properties": [
                {
                    "property_id": "p1",
                    "name": "Cedar",
                    "city": "Austin",
                    "purchase_price_cents": 100_000_000,
                    "monthly_operating_cost_cents": 100_000,
                    "total_units": 4,
                    "occupied_units": 3,
                    "monthly_contracted_rent_cents": 750_000,
                    "billed_rent_cents": 1_000_000,
                    "overdue_rent_cents": 100_000,
                    "maintenance_cost_cents": 200_000,
                },
                {
                    "property_id": "p2",
                    "name": "Empty Lot",
                    "city": "Denver",
                    "purchase_price_cents": 50_000_000,
                    "monthly_operating_cost_cents": 0,
                    "total_units": 0,
                    "occupied_units": 0,
                    "monthly_contracted_rent_cents": 0,
                    "billed_rent_cents": 0,
                    "overdue_rent_cents": 0,
                    "maintenance_cost_cents": 0,
                },
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["summary"]["occupancy_pct"] == 75.0
    assert body["summary"]["arrears_pct"] == 10.0
    assert body["properties"][0]["gross_yield_pct"] == 9.0
    assert body["properties"][1]["occupancy_pct"] == 0.0
    assert "valuation_method" in body["assumptions"]


def test_portfolio_analytics_invalid_occupied_exceeds_total():
    res = client.post(
        "/analytics/portfolio",
        json={
            "properties": [
                {
                    "property_id": "p1",
                    "name": "Invalid",
                    "city": "Austin",
                    "purchase_price_cents": 10_000_000,
                    "monthly_operating_cost_cents": 0,
                    "total_units": 2,
                    "occupied_units": 5,
                    "monthly_contracted_rent_cents": 0,
                    "billed_rent_cents": 0,
                    "overdue_rent_cents": 0,
                    "maintenance_cost_cents": 0,
                }
            ]
        },
    )
    assert res.status_code == 422


def test_geo_search_haversine_filtering_and_invalid_bounds():
    assert haversine_km(30.2586, -97.7493, 30.2586, -97.7493) == 0.0
    res = client.post(
        "/geo/search",
        json={
            "origin_lat": 30.26,
            "origin_lng": -97.75,
            "radius_km": 15.0,
            "min_bedrooms": 1,
            "sort_by": "distance",
            "listings": [
                {
                    "id": "l1",
                    "property_id": "p1",
                    "property_name": "Cedar",
                    "city": "Austin",
                    "title": "1BR",
                    "latitude": 30.2586,
                    "longitude": -97.7493,
                    "monthly_rent_cents": 189000,
                    "bedrooms": 1,
                    "area_sqft": 760,
                    "status": "active",
                },
                {
                    "id": "l2",
                    "property_id": "p2",
                    "property_name": "Seattle",
                    "city": "Seattle",
                    "title": "Far Away",
                    "latitude": 47.6669,
                    "longitude": -122.3847,
                    "monthly_rent_cents": 295000,
                    "bedrooms": 2,
                    "area_sqft": 1050,
                    "status": "active",
                },
            ],
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["total_matches"] == 1
    assert data["results"][0]["id"] == "l1"
    assert data["area_summary"][0]["city"] == "Austin"

    bad = client.post(
        "/geo/search",
        json={
            "origin_lat": 30.26,
            "origin_lng": -97.75,
            "min_rent_cents": 300000,
            "max_rent_cents": 100000,
            "listings": [],
        },
    )
    assert bad.status_code == 422
