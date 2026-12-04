# PropertySphere Architecture, ER & Data-Flow Diagrams

## 1. System Architecture
```mermaid
flowchart LR
  User["Browser (6 Role Workspaces)"] --> Next["Next.js 15 App Router"]
  Next --> Bridge["/api/v1/* Express Bridge"]
  Next --> PyBridge["/api/py/* FastAPI Bridge"]
  Bridge --> DB["PostgreSQL 17 (Supabase) / Local PGlite"]
  Bridge --> PyBridge
  PyBridge --> Analytics["Yield, Valuation & Haversine Geo Search"]
```

## 2. Database Entity-Relationship Diagram
```mermaid
erDiagram
  USERS ||--o{ PROPERTIES : owns
  PROPERTIES ||--o{ UNITS : contains
  UNITS ||--o{ LISTINGS : advertises
  LISTINGS ||--o{ INQUIRIES : receives
  LISTINGS ||--o{ SITE_VISITS : schedules
  LISTINGS ||--o{ APPLICATIONS : receives
  APPLICATIONS ||--o| LEASES : converts_to
  UNITS ||--o{ LEASES : leases
  LEASES ||--o{ RENT_SCHEDULES : bills
  LEASES ||--|| DEPOSITS : secures
  LEASES ||--o{ PAYMENTS : records
  UNITS ||--o{ MAINTENANCE_REQUESTS : tracks
  LEASES ||--o{ DOCUMENTS : stores
```

## 3. Rental Lifecycle & Capstone Lease Activation Flow
```mermaid
sequenceDiagram
  participant P as Prospective Tenant
  participant B as Leasing Broker
  participant O as Property Owner
  participant DB as PostgreSQL
  P->>B: Inquiry & Site Visit
  P->>DB: Submit Application (idempotent, 1 active per unit)
  B->>DB: Pre-screen (submitted -> under_review)
  O->>DB: Approve Application -> Lease pending_signature + Unit reserved
  P->>DB: Sign Sandbox E-Signature (POST /leases/:id/sign)
  DB-->>DB: Lock Unit + Check Overlap Trigger -> Lease active + Unit occupied
```
