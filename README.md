# PropertySphere — Property Listings, Rental Lifecycle & Facility Management Platform

PropertySphere is a full-stack property listings, rental lifecycle, rent billing, and facility operations platform built with **Next.js 15**, **Node.js/Express**, **Python/FastAPI**, and **PostgreSQL** (Supabase in production, zero-config PGlite locally).

## Distinct Role Workspaces
All demo logins use password `DemoPass123!`:

| Role | Email | Workspace | Scope |
| --- | --- | --- | --- |
| **Prospective Tenant** | `prospect@propertysphere.local` | `/`, `/applications` | Geo search, ask broker, book tours, apply, sign approved lease |
| **Active Tenant** | `tenant@propertysphere.local` | `/tenant` | Active lease, request renewal, pay rent/deposits with confirmation & receipts, submit repairs |
| **Property Owner** | `owner@propertysphere.local` | `/owner` | Manage own properties & units, approve/decline applications, decide renewals, view yield & valuation |
| **Broker** | `broker@propertysphere.local` | `/broker` | Answer inquiries, confirm/complete tours, pre-screen leads |
| **Facility Manager** | `facility@propertysphere.local` | `/facility` | Triage & resolve maintenance tickets, track costs, toggle unit readiness |
| **Administrator** | `admin@propertysphere.local` | `/admin` | Platform analytics, user/role governance, audit logs, lease overlap check |

## Local Setup & Verification
```bash
cp .env.example .env

# 1. Python FastAPI analytics & geospatial service
cd py
pip install -r requirements.txt
python -m pytest -v
python benchmark.py

# 2. Express API (migrations, seed, tests, incident simulation)
cd ../backend
npm install
npm run typecheck
npm test
node dist/scripts/incident-sim.js

# 3. Next.js frontend + serverless API bridge
cd ../web
npm install
npm run typecheck
npm test
npm run build
npm run start
```

## Documentation
- OpenAPI 3.0 Spec: [docs/openapi.yaml](docs/openapi.yaml) (`/api/v1/docs`)
- Postman Collection: [docs/postman_collection.json](docs/postman_collection.json)
- Architecture & ER Diagrams: [docs/diagrams.md](docs/diagrams.md)
- Assessments A01–A15: [docs/A01-A15.md](docs/A01-A15.md)
- Incident RCA: [docs/INCIDENT-001.md](docs/INCIDENT-001.md)
- Vercel & Deployment Guide: [docs/DEPLOY.md](docs/DEPLOY.md)
