# Deployment, Trade-offs & Known Limitations

## Vercel Serverless + Supabase Setup
1. **Supabase Project**: `propertysphere` (`clydzfhyfstcpbykxcwd`, `ap-south-1`), PostgreSQL 17 with RLS enabled across all 18 `public` tables and initial schema + seed data applied.
2. **Vercel Project**: `propertysphere` (`https://vercel.com/deeps-projects-0922e7b3/propertysphere`), configured via `vercel.json`:
   - Next.js App Router + Express Serverless Bridge at `/api/[[...route]]`
   - Python FastAPI Serverless Function at `/api/py/index.py`
3. **Environment Variables on Vercel**:
   - `NODE_ENV=production`
   - `DATABASE_URL` = Supabase Transaction Pooler URI (`postgresql://postgres.clydzfhyfstcpbykxcwd:<DB_PASSWORD>@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`)
   - `NEXT_PUBLIC_SUPABASE_URL=https://clydzfhyfstcpbykxcwd.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (set via Vercel env)
   - `JWT_SECRET`, `JWT_REFRESH_SECRET`, `WEBHOOK_SECRET`, `DOCUMENT_SIGNING_SECRET` (64-hex generated secrets)

## Architecture Trade-offs & Known Limitations
- **Haversine vs PostGIS**: Geo search uses spherical Haversine distance in Python FastAPI (`R=6371 km`) so it runs identically on Supabase free tier and local PGlite without requiring PostGIS extensions.
- **Trigger-enforced Overlap Prevention vs `btree_gist`**: Uses `trg_prevent_overlapping_leases` PL/pgSQL trigger + transactional `SELECT ... FOR UPDATE` so identical DDL runs in both PostgreSQL 17 and PGlite.
- **Sandbox Integrations**: Payment confirmation (`ach_sandbox`, `card_sandbox`, `wire_sandbox`), e-signature (`e_sign_envelope_id`), and document binary previews are demonstration sandboxes — not legally binding signatures or real payment rails.
- **In-Process Python Fallback**: When running standalone Node/Next.js without a separate FastAPI server, `pythonBridge.ts` falls back transparently to identical JS calculations while marking `engine: 'node_fallback'`.
