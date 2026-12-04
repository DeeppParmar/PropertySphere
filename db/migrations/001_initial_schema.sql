-- PropertySphere Initial Relational Schema (PostgreSQL 16/17 & PGlite compatible)
-- Covers: users, refresh_tokens, properties, units, listings, inquiries, site_visits,
-- applications, leases, occupants, rent_schedules, deposits, maintenance_requests,
-- documents, payments, notifications, audit_logs.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (
    role IN (
      'prospective_tenant',
      'active_tenant',
      'owner',
      'broker',
      'facility_manager',
      'admin'
    )
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  facility_manager_id TEXT REFERENCES users(id),
  name TEXT NOT NULL,
  address_line TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  postal_code TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  property_type TEXT NOT NULL CHECK (property_type IN ('apartment', 'townhouse', 'commercial', 'duplex')),
  year_built INTEGER NOT NULL CHECK (year_built >= 1850 AND year_built <= 2100),
  purchase_price_cents BIGINT NOT NULL CHECK (purchase_price_cents > 0),
  monthly_operating_cost_cents BIGINT NOT NULL DEFAULT 0 CHECK (monthly_operating_cost_cents >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS units (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_number TEXT NOT NULL,
  floor INTEGER NOT NULL DEFAULT 1,
  bedrooms INTEGER NOT NULL CHECK (bedrooms >= 0),
  bathrooms NUMERIC(3,1) NOT NULL CHECK (bathrooms > 0),
  area_sqft INTEGER NOT NULL CHECK (area_sqft > 0),
  market_rent_cents BIGINT NOT NULL CHECK (market_rent_cents > 0),
  deposit_cents BIGINT NOT NULL CHECK (deposit_cents >= 0),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'occupied', 'maintenance')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (property_id, unit_number)
);

CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  broker_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  monthly_rent_cents BIGINT NOT NULL CHECK (monthly_rent_cents > 0),
  deposit_cents BIGINT NOT NULL CHECK (deposit_cents >= 0),
  available_from DATE NOT NULL,
  min_lease_months INTEGER NOT NULL DEFAULT 12 CHECK (min_lease_months BETWEEN 1 AND 60),
  amenities JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'paused', 'leased')),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inquiries (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  prospect_id TEXT NOT NULL REFERENCES users(id),
  broker_id TEXT NOT NULL REFERENCES users(id),
  message TEXT NOT NULL,
  broker_reply TEXT,
  preferred_move_in DATE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'responded', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS site_visits (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  prospect_id TEXT NOT NULL REFERENCES users(id),
  broker_id TEXT NOT NULL REFERENCES users(id),
  scheduled_at TIMESTAMPTZ NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  applicant_id TEXT NOT NULL REFERENCES users(id),
  broker_id TEXT REFERENCES users(id),
  monthly_income_cents BIGINT NOT NULL CHECK (monthly_income_cents > 0),
  employment_status TEXT NOT NULL,
  household_size INTEGER NOT NULL DEFAULT 1 CHECK (household_size BETWEEN 1 AND 20),
  desired_move_in DATE NOT NULL,
  lease_months INTEGER NOT NULL DEFAULT 12 CHECK (lease_months BETWEEN 1 AND 60),
  notes TEXT,
  decision_notes TEXT,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (
    status IN ('submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'converted')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate active rental applications for the same unit by the same applicant
CREATE UNIQUE INDEX IF NOT EXISTS ux_applications_active_unit_applicant
  ON applications (unit_id, applicant_id)
  WHERE status IN ('submitted', 'under_review', 'approved');

CREATE UNIQUE INDEX IF NOT EXISTS ux_applications_idempotency
  ON applications (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS leases (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  property_id TEXT NOT NULL REFERENCES properties(id),
  tenant_id TEXT NOT NULL REFERENCES users(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  application_id TEXT UNIQUE REFERENCES applications(id),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  monthly_rent_cents BIGINT NOT NULL CHECK (monthly_rent_cents > 0),
  deposit_cents BIGINT NOT NULL CHECK (deposit_cents >= 0),
  e_sign_envelope_id TEXT NOT NULL,
  e_sign_status TEXT NOT NULL DEFAULT 'pending' CHECK (e_sign_status IN ('pending', 'signed')),
  signed_by_name TEXT,
  signed_at TIMESTAMPTZ,
  renewal_requested_end_date DATE,
  status TEXT NOT NULL DEFAULT 'pending_signature' CHECK (
    status IN ('pending_signature', 'active', 'renewal_requested', 'terminated', 'expired')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date > start_date)
);

-- Enforce domain-specific invariant: A unit cannot have overlapping active leases.
CREATE OR REPLACE FUNCTION prevent_overlapping_active_leases()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IN ('active', 'renewal_requested') THEN
    IF NEW.e_sign_status <> 'signed' THEN
      RAISE EXCEPTION 'Cannot activate lease without completed e-signature step'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM leases l
      WHERE l.unit_id = NEW.unit_id
        AND l.id <> NEW.id
        AND l.status IN ('active', 'renewal_requested')
        AND l.start_date <= NEW.end_date
        AND l.end_date >= NEW.start_date
    ) THEN
      RAISE EXCEPTION 'Overlapping active lease exists for unit %', NEW.unit_id
        USING ERRCODE = 'exclusion_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE TRIGGER trg_prevent_overlapping_leases
  BEFORE INSERT OR UPDATE ON leases
  FOR EACH ROW
  EXECUTE FUNCTION prevent_overlapping_active_leases();

CREATE TABLE IF NOT EXISTS occupants (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  relation TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rent_schedules (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES users(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  period_label TEXT NOT NULL,
  due_date DATE NOT NULL,
  amount_due_cents BIGINT NOT NULL CHECK (amount_due_cents > 0),
  amount_paid_cents BIGINT NOT NULL DEFAULT 0 CHECK (amount_paid_cents >= 0),
  late_fee_cents BIGINT NOT NULL DEFAULT 0 CHECK (late_fee_cents >= 0),
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'due', 'paid', 'overdue', 'waived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lease_id, period_label)
);

CREATE TABLE IF NOT EXISTS deposits (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL UNIQUE REFERENCES leases(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id),
  tenant_id TEXT NOT NULL REFERENCES users(id),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  held_cents BIGINT NOT NULL DEFAULT 0 CHECK (held_cents >= 0),
  refunded_cents BIGINT NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  deduction_cents BIGINT NOT NULL DEFAULT 0 CHECK (deduction_cents >= 0),
  deduction_reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'held', 'partially_refunded', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maintenance_requests (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  lease_id TEXT REFERENCES leases(id),
  reported_by_id TEXT NOT NULL REFERENCES users(id),
  assigned_to_id TEXT REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('plumbing', 'electrical', 'hvac', 'appliance', 'structural', 'general')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'triaged', 'in_progress', 'resolved', 'closed')),
  estimated_cost_cents BIGINT NOT NULL DEFAULT 0 CHECK (estimated_cost_cents >= 0),
  actual_cost_cents BIGINT NOT NULL DEFAULT 0 CHECK (actual_cost_cents >= 0),
  resolution_notes TEXT,
  scheduled_for DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  property_id TEXT REFERENCES properties(id) ON DELETE SET NULL,
  unit_id TEXT REFERENCES units(id) ON DELETE SET NULL,
  lease_id TEXT REFERENCES leases(id) ON DELETE SET NULL,
  application_id TEXT REFERENCES applications(id) ON DELETE SET NULL,
  uploader_id TEXT NOT NULL REFERENCES users(id),
  owner_id TEXT REFERENCES users(id),
  tenant_id TEXT REFERENCES users(id),
  doc_type TEXT NOT NULL CHECK (
    doc_type IN ('lease_contract', 'id_proof', 'income_proof', 'inspection_report', 'payment_receipt')
  ),
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  storage_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  is_confidential BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
  rent_schedule_id TEXT REFERENCES rent_schedules(id) ON DELETE SET NULL,
  deposit_id TEXT REFERENCES deposits(id) ON DELETE SET NULL,
  payer_id TEXT NOT NULL REFERENCES users(id),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('rent', 'deposit', 'late_fee')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  payment_method TEXT NOT NULL CHECK (payment_method IN ('ach_sandbox', 'card_sandbox', 'wire_sandbox')),
  provider_ref TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  receipt_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed', 'failed', 'refunded')),
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'webhook')),
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent', 'failed')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  dead_lettered BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Measured query indexes
CREATE INDEX IF NOT EXISTS ix_properties_owner_city ON properties (owner_id, city);
CREATE INDEX IF NOT EXISTS ix_properties_geo ON properties (latitude, longitude);
CREATE INDEX IF NOT EXISTS ix_units_property_status ON units (property_id, status);
CREATE INDEX IF NOT EXISTS ix_listings_status_rent ON listings (status, monthly_rent_cents);
CREATE INDEX IF NOT EXISTS ix_listings_broker ON listings (broker_id, status);
CREATE INDEX IF NOT EXISTS ix_inquiries_prospect ON inquiries (prospect_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_visits_broker_sched ON site_visits (broker_id, scheduled_at);
CREATE INDEX IF NOT EXISTS ix_applications_unit_status ON applications (unit_id, status);
CREATE INDEX IF NOT EXISTS ix_leases_unit_status ON leases (unit_id, status);
CREATE INDEX IF NOT EXISTS ix_leases_tenant ON leases (tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_rent_schedules_due ON rent_schedules (status, due_date);
CREATE INDEX IF NOT EXISTS ix_maintenance_prop_status ON maintenance_requests (property_id, status, priority);
CREATE INDEX IF NOT EXISTS ix_documents_lease_app ON documents (lease_id, application_id);
CREATE INDEX IF NOT EXISTS ix_payments_lease ON payments (lease_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_created ON audit_logs (created_at DESC);
