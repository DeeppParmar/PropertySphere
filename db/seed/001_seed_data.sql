-- Idempotent seed data for PropertySphere
-- All demo users share password: DemoPass123!

INSERT INTO users (id, email, password_hash, full_name, phone, role)
VALUES
  ('usr_prospect_1', 'prospect@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'Maya Lin', '+1-512-555-0141', 'prospective_tenant'),
  ('usr_tenant_1', 'tenant@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'Jordan Alvarez', '+1-512-555-0142', 'active_tenant'),
  ('usr_owner_1', 'owner@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'Elena Vance', '+1-512-555-0143', 'owner'),
  ('usr_owner_2', 'owner2@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'Claire Beaumont', '+1-206-555-0144', 'owner'),
  ('usr_broker_1', 'broker@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'Marcus Sterling', '+1-512-555-0145', 'broker'),
  ('usr_facility_1', 'facility@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'Priya Nair', '+1-512-555-0146', 'facility_manager'),
  ('usr_admin_1', 'admin@propertysphere.local', 'propertysphere_demo_salt_2026:c86335c19144d9c2fae9c57237b48edaf628e4a69fb0918d354f0d70ecb15f97524a9767b6b412423d357ae30d6c963da08ee89cbb92044028870006caab3a40', 'David Chen', '+1-512-555-0147', 'admin')
ON CONFLICT (id) DO NOTHING;

INSERT INTO properties (id, owner_id, facility_manager_id, name, address_line, city, state, postal_code, latitude, longitude, property_type, year_built, purchase_price_cents, monthly_operating_cost_cents, status)
VALUES
  ('prop_austin_1', 'usr_owner_1', 'usr_facility_1', 'Cedar Courtyard Residences', '412 South Congress Ave', 'Austin', 'TX', '78704', 30.2586, -97.7493, 'apartment', 2019, 145000000, 320000, 'active'),
  ('prop_austin_2', 'usr_owner_1', 'usr_facility_1', 'Barton Creek Townhomes', '1180 Barton Springs Rd', 'Austin', 'TX', '78704', 30.2624, -97.7618, 'townhouse', 2021, 98000000, 185000, 'active'),
  ('prop_denver_1', 'usr_owner_1', 'usr_facility_1', 'LoDo Brick Lofts', '1640 Blake St', 'Denver', 'CO', '80202', 39.7511, -104.9986, 'apartment', 2016, 112000000, 260000, 'active'),
  ('prop_seattle_1', 'usr_owner_2', 'usr_facility_1', 'Ballard Harbor Flats', '5412 Ballard Ave NW', 'Seattle', 'WA', '98107', 47.6669, -122.3847, 'apartment', 2020, 134000000, 290000, 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO units (id, property_id, unit_number, floor, bedrooms, bathrooms, area_sqft, market_rent_cents, deposit_cents, status)
VALUES
  ('unit_ac_101', 'prop_austin_1', '101', 1, 2, 2.0, 1080, 245000, 245000, 'occupied'),
  ('unit_ac_204', 'prop_austin_1', '204', 2, 1, 1.0, 760, 189000, 189000, 'available'),
  ('unit_ac_302', 'prop_austin_1', '302', 3, 2, 2.0, 1140, 265000, 265000, 'available'),
  ('unit_bc_1a',  'prop_austin_2', '1A',  1, 3, 2.5, 1620, 340000, 340000, 'reserved'),
  ('unit_bc_2b',  'prop_austin_2', '2B',  1, 3, 2.5, 1650, 350000, 350000, 'available'),
  ('unit_ld_405', 'prop_denver_1', '405', 4, 2, 2.0, 1190, 275000, 275000, 'occupied'),
  ('unit_ld_210', 'prop_denver_1', '210', 2, 1, 1.0, 810, 205000, 205000, 'maintenance'),
  ('unit_bh_301', 'prop_seattle_1', '301', 3, 2, 2.0, 1050, 295000, 295000, 'available')
ON CONFLICT (id) DO NOTHING;

INSERT INTO listings (id, unit_id, property_id, broker_id, title, description, monthly_rent_cents, deposit_cents, available_from, min_lease_months, amenities, status, published_at)
VALUES
  ('lst_ac_204', 'unit_ac_204', 'prop_austin_1', 'usr_broker_1', 'Sunlit Courtyard 1BR off South Congress', 'Quiet second-floor one-bedroom overlooking the landscaped courtyard, oak floors, washer-dryer in unit, and shaded bike storage.', 189000, 189000, '2026-12-15', 12, '["Courtyard view","In-unit laundry","Bike storage","EV charging"]', 'active', NOW() - INTERVAL '10 days'),
  ('lst_ac_302', 'unit_ac_302', 'prop_austin_1', 'usr_broker_1', 'Corner 2BR Residence with Skyline Terrace', 'Top-floor corner residence with natural north-south light, quartz kitchen island, and dedicated covered parking.', 265000, 265000, '2026-12-20', 12, '["Private terrace","Covered parking","Dishwasher","Pet friendly"]', 'active', NOW() - INTERVAL '7 days'),
  ('lst_bc_2b',  'unit_bc_2b',  'prop_austin_2', 'usr_broker_1', 'Three-Bedroom Townhome near Zilker Park', 'Three-story townhome steps from Barton Springs greenbelt with two-car garage and fenced side patio.', 350000, 350000, '2027-01-01', 12, '["Two-car garage","Private patio","Walk to park","Smart thermostat"]', 'active', NOW() - INTERVAL '5 days'),
  ('lst_bh_301', 'unit_bh_301', 'prop_seattle_1', 'usr_broker_1', 'Ballard Harbor 2BR with Marine Breeze Balcony', 'Bright timber-accent apartment above Ballard Avenue shops with harbor balcony and secure package lockers.', 295000, 295000, '2027-01-05', 12, '["Harbor balcony","Package lockers","Transit access","Fiber internet"]', 'active', NOW() - INTERVAL '4 days'),
  ('lst_bc_1a',  'unit_bc_1a',  'prop_austin_2', 'usr_broker_1', 'Barton Creek 3BR End-Unit Townhome', 'Reserved for approved applicant pending final contract signature.', 340000, 340000, '2026-12-15', 12, '["End unit","Garage","Solar ready"]', 'paused', NOW() - INTERVAL '18 days'),
  ('lst_ac_101', 'unit_ac_101', 'prop_austin_1', 'usr_broker_1', 'Ground-Level 2BR Garden Suite', 'Currently leased through November 2027.', 245000, 245000, '2026-06-01', 12, '["Garden patio","Step-free access"]', 'leased', NOW() - INTERVAL '180 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO inquiries (id, listing_id, unit_id, prospect_id, broker_id, message, broker_reply, preferred_move_in, status)
VALUES
  ('inq_1', 'lst_ac_204', 'unit_ac_204', 'usr_prospect_1', 'usr_broker_1', 'Is covered parking included with Unit 204 or billed separately?', 'One reserved spot is included in the courtyard garage; a second stall is optional.', '2026-12-15', 'responded'),
  ('inq_2', 'lst_ac_302', 'unit_ac_302', 'usr_prospect_1', 'usr_broker_1', 'Would a 15-month lease term be acceptable starting January 1?', NULL, '2027-01-01', 'open')
ON CONFLICT (id) DO NOTHING;

INSERT INTO site_visits (id, listing_id, unit_id, prospect_id, broker_id, scheduled_at, notes, status)
VALUES
  ('vis_1', 'lst_ac_204', 'unit_ac_204', 'usr_prospect_1', 'usr_broker_1', NOW() + INTERVAL '2 days', 'Afternoon walkthrough of Unit 204 and courtyard amenities.', 'confirmed'),
  ('vis_2', 'lst_ac_302', 'unit_ac_302', 'usr_prospect_1', 'usr_broker_1', NOW() + INTERVAL '4 days', 'Requested sunset light check on terrace.', 'requested')
ON CONFLICT (id) DO NOTHING;

INSERT INTO applications (id, listing_id, unit_id, applicant_id, broker_id, monthly_income_cents, employment_status, household_size, desired_move_in, lease_months, notes, decision_notes, status)
VALUES
  ('app_1', 'lst_bc_1a', 'unit_bc_1a', 'usr_prospect_1', 'usr_broker_1', 1180000, 'Full-time Product Designer', 2, '2026-12-15', 12, 'Strong rental references and verified income 3.4x rent.', 'Approved by owner Elena Vance; ready for e-signature.', 'approved'),
  ('app_2', 'lst_ac_204', 'unit_ac_204', 'usr_prospect_1', 'usr_broker_1', 840000, 'Full-time Operations Lead', 1, '2027-01-01', 12, 'Interested in courtyard unit if townhome falls through.', NULL, 'under_review')
ON CONFLICT (id) DO NOTHING;

-- Two active leases (on separate units: unit_ac_101 and unit_ld_405) + one pending_signature lease on unit_bc_1a
INSERT INTO leases (id, unit_id, property_id, tenant_id, owner_id, application_id, start_date, end_date, monthly_rent_cents, deposit_cents, e_sign_envelope_id, e_sign_status, signed_by_name, signed_at, status)
VALUES
  ('lse_active_1', 'unit_ac_101', 'prop_austin_1', 'usr_tenant_1', 'usr_owner_1', NULL, '2026-06-01', '2027-05-31', 245000, 245000, 'env_seed_001', 'signed', 'Jordan Alvarez', NOW() - INTERVAL '180 days', 'active'),
  ('lse_active_2', 'unit_ld_405', 'prop_denver_1', 'usr_tenant_1', 'usr_owner_1', NULL, '2026-09-01', '2027-08-31', 275000, 275000, 'env_seed_002', 'signed', 'Jordan Alvarez', NOW() - INTERVAL '90 days', 'active'),
  ('lse_pending_1', 'unit_bc_1a', 'prop_austin_2', 'usr_prospect_1', 'usr_owner_1', 'app_1', '2026-12-15', '2027-12-14', 340000, 340000, 'env_seed_003', 'pending', NULL, NULL, 'pending_signature')
ON CONFLICT (id) DO NOTHING;

INSERT INTO occupants (id, lease_id, full_name, relation, is_primary)
VALUES
  ('occ_1', 'lse_active_1', 'Jordan Alvarez', 'Primary Tenant', TRUE),
  ('occ_2', 'lse_active_1', 'Samira Alvarez', 'Partner', FALSE),
  ('occ_3', 'lse_pending_1', 'Maya Lin', 'Primary Applicant', TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO rent_schedules (id, lease_id, tenant_id, owner_id, period_label, due_date, amount_due_cents, amount_paid_cents, late_fee_cents, status)
VALUES
  ('rs_101_oct', 'lse_active_1', 'usr_tenant_1', 'usr_owner_1', '2026-10', '2026-10-01', 245000, 245000, 0, 'paid'),
  ('rs_101_nov', 'lse_active_1', 'usr_tenant_1', 'usr_owner_1', '2026-11', '2026-11-01', 245000, 245000, 0, 'paid'),
  ('rs_101_dec', 'lse_active_1', 'usr_tenant_1', 'usr_owner_1', '2026-12', '2026-12-01', 245000, 0, 7500, 'overdue'),
  ('rs_101_jan', 'lse_active_1', 'usr_tenant_1', 'usr_owner_1', '2027-01', '2027-01-01', 245000, 0, 0, 'due'),
  ('rs_405_nov', 'lse_active_2', 'usr_tenant_1', 'usr_owner_1', '2026-11', '2026-11-01', 275000, 275000, 0, 'paid'),
  ('rs_405_dec', 'lse_active_2', 'usr_tenant_1', 'usr_owner_1', '2026-12', '2026-12-05', 275000, 0, 0, 'due')
ON CONFLICT (id) DO NOTHING;

INSERT INTO deposits (id, lease_id, unit_id, tenant_id, amount_cents, held_cents, refunded_cents, deduction_cents, status)
VALUES
  ('dep_1', 'lse_active_1', 'unit_ac_101', 'usr_tenant_1', 245000, 245000, 0, 0, 'held'),
  ('dep_2', 'lse_active_2', 'unit_ld_405', 'usr_tenant_1', 275000, 275000, 0, 0, 'held'),
  ('dep_3', 'lse_pending_1', 'unit_bc_1a', 'usr_prospect_1', 340000, 0, 0, 0, 'pending')
ON CONFLICT (id) DO NOTHING;

INSERT INTO payments (id, lease_id, rent_schedule_id, deposit_id, payer_id, payment_type, amount_cents, currency, payment_method, provider_ref, idempotency_key, receipt_number, status, confirmed_at)
VALUES
  ('pay_1', 'lse_active_1', 'rs_101_oct', NULL, 'usr_tenant_1', 'rent', 245000, 'USD', 'ach_sandbox', 'ach_sbx_1001', 'seed_pay_oct_101', 'RCP-2026-1001', 'confirmed', NOW() - INTERVAL '62 days'),
  ('pay_2', 'lse_active_1', 'rs_101_nov', NULL, 'usr_tenant_1', 'rent', 245000, 'USD', 'ach_sandbox', 'ach_sbx_1002', 'seed_pay_nov_101', 'RCP-2026-1002', 'confirmed', NOW() - INTERVAL '32 days'),
  ('pay_3', 'lse_active_1', NULL, 'dep_1', 'usr_tenant_1', 'deposit', 245000, 'USD', 'wire_sandbox', 'wire_sbx_1003', 'seed_dep_101', 'RCP-2026-1003', 'confirmed', NOW() - INTERVAL '180 days'),
  ('pay_4', 'lse_active_2', 'rs_405_nov', NULL, 'usr_tenant_1', 'rent', 275000, 'USD', 'card_sandbox', 'card_sbx_1004', 'seed_pay_nov_405', 'RCP-2026-1004', 'confirmed', NOW() - INTERVAL '30 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO maintenance_requests (id, property_id, unit_id, lease_id, reported_by_id, assigned_to_id, title, description, category, priority, status, estimated_cost_cents, actual_cost_cents, resolution_notes, scheduled_for)
VALUES
  ('mnt_1', 'prop_austin_1', 'unit_ac_101', 'lse_active_1', 'usr_tenant_1', 'usr_facility_1', 'Kitchen faucet slow drip under pressure', 'Cold valve cartridge drips steadily after shutoff.', 'plumbing', 'medium', 'in_progress', 18000, 0, 'Replacement cartridge ordered for Friday morning.', CURRENT_DATE + 1),
  ('mnt_2', 'prop_denver_1', 'unit_ld_210', NULL, 'usr_owner_1', 'usr_facility_1', 'Pre-leasing HVAC filter and thermostat calibration', 'Seasonal preventive service before listing Unit 210.', 'hvac', 'high', 'triaged', 32000, 0, 'Vendor technician assigned.', CURRENT_DATE + 2),
  ('mnt_3', 'prop_austin_1', 'unit_ac_101', 'lse_active_1', 'usr_tenant_1', 'usr_facility_1', 'Patio door latch alignment', 'Sliding latch sticks slightly when locking.', 'structural', 'low', 'resolved', 9500, 9000, 'Adjusted strike plate and lubricated track.', CURRENT_DATE - 5)
ON CONFLICT (id) DO NOTHING;

INSERT INTO documents (id, property_id, unit_id, lease_id, application_id, uploader_id, owner_id, tenant_id, doc_type, filename, mime_type, size_bytes, storage_key, sha256, is_confidential)
VALUES
  ('doc_1', 'prop_austin_1', 'unit_ac_101', 'lse_active_1', NULL, 'usr_owner_1', 'usr_owner_1', 'usr_tenant_1', 'lease_contract', 'Cedar_Courtyard_101_Lease_2026.pdf', 'application/pdf', 24810, 'seed/cedar-courtyard-101-lease.pdf', '8f9a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4', TRUE),
  ('doc_2', 'prop_austin_2', 'unit_bc_1a', 'lse_pending_1', 'app_1', 'usr_prospect_1', 'usr_owner_1', 'usr_prospect_1', 'income_proof', 'Maya_Lin_Income_Verification.pdf', 'application/pdf', 14200, 'seed/maya-lin-income.pdf', '1a2b3c4d5e6f708192a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5', TRUE),
  ('doc_3', 'prop_seattle_1', 'unit_bh_301', NULL, NULL, 'usr_owner_2', 'usr_owner_2', NULL, 'inspection_report', 'Ballard_Harbor_301_Inspection.pdf', 'application/pdf', 19400, 'seed/ballard-301-inspection.pdf', '9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d', TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO notifications (id, user_id, channel, event_type, title, body, status)
VALUES
  ('ntf_1', 'usr_prospect_1', 'in_app', 'application_approved', 'Application approved for Unit 1A', 'Your rental application for Barton Creek Townhomes Unit 1A is approved. Review and sign your lease to activate tenancy.', 'sent'),
  ('ntf_2', 'usr_tenant_1', 'in_app', 'rent_overdue', 'December rent balance due', 'Rent for Cedar Courtyard Unit 101 (2026-12) has a balance of $2,450.00 plus $75.00 late fee.', 'sent'),
  ('ntf_3', 'usr_facility_1', 'in_app', 'maintenance_assigned', '2 active maintenance tickets assigned', 'Unit 101 plumbing repair and Unit 210 HVAC service are scheduled.', 'sent')
ON CONFLICT (id) DO NOTHING;

INSERT INTO audit_logs (id, actor_id, actor_role, action, resource_type, resource_id, details, request_id)
VALUES
  ('aud_1', 'usr_owner_1', 'owner', 'application.approved', 'application', 'app_1', '{"unit_id":"unit_bc_1a","lease_id":"lse_pending_1"}'::jsonb, 'req_seed_001'),
  ('aud_2', 'usr_tenant_1', 'active_tenant', 'payment.confirmed', 'payment', 'pay_4', '{"receipt":"RCP-2026-1004","amount_cents":275000}'::jsonb, 'req_seed_002')
ON CONFLICT (id) DO NOTHING;
