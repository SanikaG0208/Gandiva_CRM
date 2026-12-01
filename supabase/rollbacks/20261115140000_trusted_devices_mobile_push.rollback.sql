-- ROLLBACK for 20261115140000_trusted_devices_mobile_push.sql
-- Drops R2a mobile push columns/index/check from trusted_devices.
-- Run only if the forward migration must be undone. Prefer staging first.
-- Kept OUTSIDE supabase/migrations so it is never auto-applied.

DROP INDEX IF EXISTS public.idx_trusted_devices_push_token_active;

ALTER TABLE public.trusted_devices
  DROP CONSTRAINT IF EXISTS trusted_devices_platform_check;

ALTER TABLE public.trusted_devices
  DROP COLUMN IF EXISTS push_token,
  DROP COLUMN IF EXISTS platform,
  DROP COLUMN IF EXISTS app_version;
