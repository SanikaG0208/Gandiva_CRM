# R2a verification checklist (`trusted_devices` push columns)

Apply the forward migration on **staging first** (or a maintenance window on live if no
staging project exists). Do not merge/apply without signing this off.

SQL editor companion:
`docs/backend/sql/r2a-trusted-devices-mobile-push-editor.sql`

## 0. Before apply (baseline)

- [ ] BEFORE block in the editor SQL shows **0** of `{push_token, platform, app_version}`
      on `public.trusted_devices` (or note if already partially applied).
- [ ] No index `idx_trusted_devices_push_token_active`.
- [ ] No constraint `trusted_devices_platform_check`.
- [ ] Existing web device whitelist still lists devices (admin devices UI).

## 1. After apply — schema

- [ ] AFTER block shows all three columns (`text`, nullable).
- [ ] Unique partial index `idx_trusted_devices_push_token_active` exists.
- [ ] Check constraint allows `NULL | ios | android | web` only.

## 2. After apply — API

With a mobile Bearer token (org-scoped user):

- [ ] `POST /api/mobile/devices/register` with `push_token`, `platform=ios|android`
      returns `deviceToken` and persists a `trusted_devices` row with those columns.
- [ ] Re-register same `push_token` does not create a duplicate active token row
      (unique index).
- [ ] Web cookie session device flows still work (platform null / web rows OK).

## 3. Rollback

If any of §1–2 fail: run
`supabase/rollbacks/20261115140000_trusted_devices_mobile_push.rollback.sql`
(kept OUTSIDE `supabase/migrations` so it is never auto-applied) and re-check §0.

## 4. Sign-off

| Check | Tester | OK | Date |
|---|---|---|---|
| Schema AFTER | | | |
| Mobile register | | | |
| Web devices UI | | | |
