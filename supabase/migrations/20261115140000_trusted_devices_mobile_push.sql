-- R2a: mobile push fields on trusted_devices (additive, zero-downtime).
-- Web browser rows keep platform null/'web'; push_token null.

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

-- One active Expo/FCM token per device row; helps dedupe re-registers.
CREATE UNIQUE INDEX IF NOT EXISTS idx_trusted_devices_push_token_active
  ON public.trusted_devices (push_token)
  WHERE push_token IS NOT NULL AND status IN ('pending', 'approved');

COMMENT ON COLUMN public.trusted_devices.push_token IS
  'Expo push token (or FCM/APNs token). Null for browser whitelist devices.';
COMMENT ON COLUMN public.trusted_devices.platform IS
  'ios | android | web. Phones count toward the max-2 internal limit.';
