-- Server-side MFA verification for Bearer (mobile) callers.
-- Email-OTP today only sets the gandiv_mfa_ok cookie (web). Mobile cannot use that cookie,
-- so successful email MFA records (user_id, session_id) here with the same 12h TTL.
-- Additive, zero-downtime. requireApi accepts aal2 OR a non-expired row.
--
-- Security: RLS enabled with NO policies for anon/authenticated.
-- Only the service role (admin client) can read/write. requireApi must use getAdminClientSafe().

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
