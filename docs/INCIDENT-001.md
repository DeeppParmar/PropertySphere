# Incident Simulation & Root-Cause Analysis (INCIDENT-001)

This document summarizes the five production-style failure scenarios executed via `backend/src/scripts/incident-sim.ts`:

1. **Pending Reservation Treated as Occupied Tenancy (`INCIDENT-01`)**
   - **Symptom**: An approved application creates a `pending_signature` lease before e-signature.
   - **Guard**: Unit transitions only to `reserved` and listing to `paused`; `leases.status` becomes `active` and `units.status` becomes `occupied` only inside `POST /api/v1/leases/:id/sign` after verifying `e_sign_status = 'signed'`.
2. **Duplicate Application Submission (`INCIDENT-02`)**
   - **Symptom**: Double-submit or retry by the same applicant on the same unit.
   - **Guard**: Partial unique index `ux_applications_active_unit_applicant` plus `idempotency_key` replay returns `200` on exact retry or `409 DUPLICATE_APPLICATION` on duplicate attempt.
3. **Rent Payment Amount Tampering / Mismatch (`INCIDENT-03`)**
   - **Symptom**: Client submits `$500.00` against an overdue `$2,525.00` rent + late fee schedule.
   - **Guard**: Server calculates `amount_due_cents + late_fee_cents - amount_paid_cents` inside `FOR UPDATE` transaction and rejects mismatches with `400 PAYMENT_AMOUNT_MISMATCH`.
4. **Confidential Document Exposure (`INCIDENT-04`)**
   - **Symptom**: Broker or unrelated user requests `GET /api/v1/documents/:id/download` on Owner 2's inspection report (`doc_3`).
   - **Guard**: `canAccessDocument` rejects with `403 DOCUMENT_ACCESS_DENIED` and writes a `document.access_denied` audit entry to `audit_logs`.
5. **Overlapping Active Lease Activation (`INCIDENT-05`)**
   - **Symptom**: Concurrent or forged activation attempts for an overlapping date range on `unit_ac_101`.
   - **Guard**: Enforced simultaneously by `SELECT ... FOR UPDATE` in `leases.ts` and the database trigger `trg_prevent_overlapping_leases` (`SQLSTATE 23P01`).
