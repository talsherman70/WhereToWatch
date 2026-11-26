-- Migration 0006: Row Level Security for catalog and ingestion tables
--
-- Background
-- ───────────
-- Supabase Security Advisor flagged nine tables for rls_disabled_in_public:
--   ingestion_jobs, title_embeddings, titles, availability_observations,
--   seasons, providers, external_title_ids, title_genres, genres
--
-- All nine tables are accessed EXCLUSIVELY via the Drizzle ORM `db` singleton,
-- which connects through DATABASE_URL (Supabase transaction pooler, port 6543).
-- The connection user is postgres.<project-ref>, which Supabase maps to the
-- `postgres` superuser role. Superusers bypass RLS unconditionally in PostgreSQL.
-- No application code path, API route, or browser client ever queries these
-- tables through the anon or authenticated Supabase JS client.
--
-- Connection role verification
-- ────────────────────────────
-- DATABASE_URL   → postgres.<project-ref> → `postgres` superuser → BYPASSRLS.
-- DATABASE_URL_UNPOOLED → same user, direct port 5432 → same superuser status.
-- SUPABASE_SERVICE_ROLE_KEY auth client → `service_role` role → BYPASSRLS granted
--   explicitly via "ALTER ROLE service_role BYPASSRLS" in Supabase init.
-- Neither `postgres` nor `service_role` appear in any REVOKE statement below.
-- All existing backend read/write paths are unaffected.
--
-- Default Supabase initialization grants (applied at project creation):
--   GRANT SELECT                        ON ALL TABLES IN SCHEMA public TO anon;
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
-- Without RLS these grants allow direct PostgREST reads/writes — unintended exposure.
--
-- Fix: three independent defence layers applied together
--   1. ENABLE ROW LEVEL SECURITY with no permissive policies.
--      Even if a grant survives, RLS returns 0 rows on SELECT and raises a
--      policy-violation error on INSERT/UPDATE/DELETE for anon and authenticated.
--   2. REVOKE ALL from anon and authenticated explicitly.
--      Removes the named-role grants from layer 1's fallback surface.
--   3. REVOKE ALL from PUBLIC.
--      Supabase PG15 projects have no default PUBLIC table grants, but this
--      REVOKE is idempotent (no-op if absent) and closes the PUBLIC-inheritance
--      path: anon and authenticated are members of PUBLIC and would inherit any
--      PUBLIC privilege even after the named-role REVOKE in layer 2.
--
-- Why all three layers?
--   • Layer 1 alone: protects via RLS but grants remain in pg_class — visible in
--     pg_dump, confusing in information_schema, and exploitable if RLS is ever
--     accidentally disabled.
--   • Layers 1+2: correct for new Supabase PG15 projects with no PUBLIC grants.
--     Fails silently on older projects or if PUBLIC was ever explicitly granted.
--   • All three layers: complete regardless of project history or grant state.
--
-- Production impact
-- ─────────────────
-- ZERO functional impact. Every read/write path goes through postgres/service_role
-- (both BYPASSRLS), which are unaffected by RLS policies and by REVOKE statements
-- that target only anon, authenticated, and PUBLIC. Specifically:
--   • Guest browsing     — browseEligibleTitles() / searchTitles() → Drizzle (postgres). ✓
--   • Auth browsing      — same Drizzle path. ✓
--   • Recommendations    — engine.ts, sections.ts → Drizzle (postgres). ✓
--   • Ingestion scripts  — worker.ts, refresh.ts, jobs.ts → Drizzle (postgres). ✓
--   • Search/embeddings  — hybrid.ts, embeddings.ts → Drizzle (postgres). ✓
--   • Watchlist          — service.ts → Drizzle (postgres). ✓
--   • /api/providers, /api/genres, /api/titles → Drizzle (postgres). ✓
--
-- SECURITY DEFINER function audit
-- ────────────────────────────────
-- Exactly one SECURITY DEFINER function exists across all migrations:
--
--   public.handle_new_user()   (migration 0001)
--     • Type: TRIGGER function (AFTER INSERT ON auth.users).
--     • Not callable via PostgREST RPC — trigger functions are not registered
--       as callable routines in the PostgREST schema cache.
--     • Body: INSERT INTO public.profiles (user_id) VALUES (NEW.id)
--              ON CONFLICT (user_id) DO NOTHING
--     • Never reads or writes any of the nine tables covered here.
--     • No bypass path.
--
-- Supabase system functions (auth.uid(), auth.role(), etc.) are SECURITY DEFINER
-- functions in the auth schema. They read JWT claims from session settings and
-- return scalars — they never query application tables. No bypass path.
--
-- Idempotency
-- ───────────
-- ALTER TABLE ... ENABLE ROW LEVEL SECURITY: idempotent (PostgreSQL no-ops if
--   already enabled).
-- REVOKE ALL ... FROM <role>: idempotent (no-op if privilege was already absent).
--   PostgreSQL issues a NOTICE, not an error, when revoking a non-existent privilege.

-- ── 1. Enable RLS ────────────────────────────────────────────────────────────
-- No permissive policies are added. Under this configuration:
--   • postgres / service_role → bypasses RLS entirely (BYPASSRLS). Unchanged.
--   • anon                   → SELECT returns 0 rows; DML raises policy error.
--   • authenticated          → same as anon.

-- Catalog content tables
ALTER TABLE titles                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE seasons                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE genres                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE providers                 ENABLE ROW LEVEL SECURITY;

-- Catalog relationship / metadata tables
ALTER TABLE title_genres              ENABLE ROW LEVEL SECURITY;
ALTER TABLE availability_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_title_ids        ENABLE ROW LEVEL SECURITY;
ALTER TABLE title_embeddings          ENABLE ROW LEVEL SECURITY;

-- Ingestion / server-only tables
ALTER TABLE ingestion_jobs            ENABLE ROW LEVEL SECURITY;

-- ── 2. Revoke named-role grants (defence in depth) ───────────────────────────
-- Removes the Supabase-default explicit grants from the named roles.
-- `postgres` and `service_role` are intentionally NOT listed — they retain full
-- access via their BYPASSRLS status.

REVOKE ALL ON TABLE titles                    FROM anon, authenticated;
REVOKE ALL ON TABLE seasons                   FROM anon, authenticated;
REVOKE ALL ON TABLE genres                    FROM anon, authenticated;
REVOKE ALL ON TABLE providers                 FROM anon, authenticated;
REVOKE ALL ON TABLE title_genres              FROM anon, authenticated;
REVOKE ALL ON TABLE availability_observations FROM anon, authenticated;
REVOKE ALL ON TABLE external_title_ids        FROM anon, authenticated;
REVOKE ALL ON TABLE title_embeddings          FROM anon, authenticated;
REVOKE ALL ON TABLE ingestion_jobs            FROM anon, authenticated;

-- ── 3. Revoke PUBLIC grants (defence in depth) ───────────────────────────────
-- Closes the PUBLIC-inheritance path. anon and authenticated are members of the
-- PUBLIC pseudo-role; any privilege granted to PUBLIC is inherited by both.
-- Supabase PG15 projects have no default PUBLIC table grants, so these REVOKEs
-- will typically be no-ops. They are included for completeness and to protect
-- against projects that were upgraded from older PostgreSQL versions or that had
-- PUBLIC grants applied manually.

REVOKE ALL ON TABLE titles                    FROM PUBLIC;
REVOKE ALL ON TABLE seasons                   FROM PUBLIC;
REVOKE ALL ON TABLE genres                    FROM PUBLIC;
REVOKE ALL ON TABLE providers                 FROM PUBLIC;
REVOKE ALL ON TABLE title_genres              FROM PUBLIC;
REVOKE ALL ON TABLE availability_observations FROM PUBLIC;
REVOKE ALL ON TABLE external_title_ids        FROM PUBLIC;
REVOKE ALL ON TABLE title_embeddings          FROM PUBLIC;
REVOKE ALL ON TABLE ingestion_jobs            FROM PUBLIC;
