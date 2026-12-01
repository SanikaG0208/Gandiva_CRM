-- R2a: trusted_devices mobile push columns (SQL editor apply)
-- Zero-downtime, additive. Prefer staging first; keep OUTSIDE auto-apply if you
-- already applied via supabase/migrations — this file is the human-run companion.
-- Rollback: supabase/rollbacks/20261115140000_trusted_devices_mobile_push.rollback.sql
-- Checklist: docs/backend/r2a-verification-checklist.md

-- =============================================================================
-- 0. BEFORE (baseline) — expect 0 rows if columns are missing
-- =============================================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'trusted_devices'
  AND column_name IN ('push_token', 'platform', 'app_version')
ORDER BY column_name;

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'trusted_devices'
  AND indexname = 'idx_trusted_devices_push_token_active';

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.trusted_devices'::regclass
  AND conname = 'trusted_devices_platform_check';

-- =============================================================================
-- 1. APPLY
-- =============================================================================
ALTER TABLE public.trusted_devices
  ADD COLUMN IF NOT EXISTS push_token text,
  ADD COLUMN IF NOT EXISTS platform text,
  ADD COLUMN IF NOT EXISTS app_version text;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'trusted_devices_platform_check'
  ) THEN
    ALTER TABLE public.trusted_devices
      ADD CONSTRAINT trusted_devices_platform_check
      CHECK (platform IS NULL OR platform IN ('ios', 'android', 'web'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_trusted_devices_push_token_active
  ON public.trusted_devices (push_token)
  WHERE push_token IS NOT NULL AND status IN ('pending', 'approved');

COMMENT ON COLUMN public.trusted_devices.push_token IS
  'Expo push token (or FCM/APNs token). Null for browser whitelist devices.';
COMMENT ON COLUMN public.trusted_devices.platform IS
  'ios | android | web. Phones count toward the max-2 internal limit.';

-- =============================================================================
-- 2. AFTER — expect 3 columns, 1 index, 1 check constraint
-- =============================================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'trusted_devices'
  AND column_name IN ('push_token', 'platform', 'app_version')
ORDER BY column_name;

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'trusted_devices'
  AND indexname = 'idx_trusted_devices_push_token_active';

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.trusted_devices'::regclass
  AND conname = 'trusted_devices_platform_check';
