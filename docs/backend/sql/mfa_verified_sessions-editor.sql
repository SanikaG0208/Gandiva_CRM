-- =============================================================================
-- mfa_verified_sessions — SQL editor script (#66 / S-07 Bearer MFA)
-- Run in Supabase SQL Editor: STAGING first, then production.
-- Same DDL as supabase/migrations/20261115120000_mfa_verified_sessions.sql
-- Additive, zero-downtime. Safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- BEFORE (catalog only — no row reads of auth data beyond existence checks)
-- -----------------------------------------------------------------------------
-- Expect: 0 rows if table missing; or table exists with RLS on and 0 policies
-- for anon/authenticated.

SELECT to_regclass('public.mfa_verified_sessions') AS table_regclass;

SELECT c.relname,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'mfa_verified_sessions';

SELECT policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'mfa_verified_sessions'
ORDER BY policyname;

-- -----------------------------------------------------------------------------
-- APPLY
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.mfa_verified_sessions (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_mfa_verified_sessions_expires
  ON public.mfa_verified_sessions (expires_at);

ALTER TABLE public.mfa_verified_sessions ENABLE ROW LEVEL SECURITY;

-- Drop any accidental authenticated policies (idempotent harden).
DROP POLICY IF EXISTS "mfa_verified_sessions_select_own" ON public.mfa_verified_sessions;
DROP POLICY IF EXISTS "mfa_verified_sessions_insert_own" ON public.mfa_verified_sessions;
DROP POLICY IF EXISTS "mfa_verified_sessions_update_own" ON public.mfa_verified_sessions;
DROP POLICY IF EXISTS "mfa_verified_sessions_delete_own" ON public.mfa_verified_sessions;

COMMENT ON TABLE public.mfa_verified_sessions IS
  'Email-OTP MFA OK bound to GoTrue session_id; 12h TTL; service-role only (RLS, no anon/authenticated policies).';

-- -----------------------------------------------------------------------------
-- AFTER
-- -----------------------------------------------------------------------------
-- Expect: table_regclass not null; rls_enabled = true; ZERO rows in pg_policies
-- for this table (service role bypasses RLS; anon/authenticated must have no path).

SELECT to_regclass('public.mfa_verified_sessions') AS table_regclass;

SELECT c.relname,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'mfa_verified_sessions';

SELECT policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'mfa_verified_sessions'
ORDER BY policyname;
-- Expect: 0 rows

SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'mfa_verified_sessions'
ORDER BY indexname;
-- Expect: idx_mfa_verified_sessions_expires (+ PK index)

-- -----------------------------------------------------------------------------
-- ROLLBACK (only if you must remove the table; breaks Bearer email-MFA until re-applied)
-- -----------------------------------------------------------------------------
-- DROP TABLE IF EXISTS public.mfa_verified_sessions;
