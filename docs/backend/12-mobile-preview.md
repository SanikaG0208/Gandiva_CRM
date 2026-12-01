# 12 — Calling Vercel preview / staging from the mobile app

Vercel **Deployment Protection** blocks anonymous hits to preview (and sometimes staging) URLs. The mobile **dev** build must bypass that so Expo can call the web API against a preview deployment.

## Protection Bypass for Automation

1. In the Vercel project → **Settings → Deployment Protection** → create a **Protection Bypass for Automation** secret (or use the existing one).
2. Store it only in local / EAS **development** env — never in production Release builds.

### Headers (dev builds only)

```http
x-vercel-protection-bypass: <VERCEL_AUTOMATION_BYPASS_SECRET>
x-vercel-set-bypass-cookie: true
```

Send both on every request from the Expo **dev** client to a protected preview/staging host. `x-vercel-set-bypass-cookie: true` lets subsequent browser-style requests reuse the bypass cookie when applicable.

### Suggested Expo env

| Var | When | Notes |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | all | Preview/staging/production API origin (no trailing slash) — use the **#66** preview URL while testing Bearer |
| `EXPO_PUBLIC_VERCEL_BYPASS_SECRET` | **development only** | Same value as Vercel’s automation bypass secret |

In the API client (dev only):

```ts
if (__DEV__ && process.env.EXPO_PUBLIC_VERCEL_BYPASS_SECRET) {
  headers["x-vercel-protection-bypass"] =
    process.env.EXPO_PUBLIC_VERCEL_BYPASS_SECRET;
  headers["x-vercel-set-bypass-cookie"] = "true";
}
```

### Do not

- Embed the bypass secret in production / TestFlight / Play store builds.
- Commit the secret to git.
- Rely on turning Deployment Protection off for the whole project.

Production (`gaandiva.com` / production Vercel env) should use normal auth (`Authorization: Bearer <access_token>`) with no bypass header.

---

## How to test #66 (Bearer) from the mobile dev build

**Prerequisite:** Apply `docs/backend/sql/mfa_verified_sessions-editor.sql` on the Supabase project the preview points at (staging preferred). Preview deploy of `feat/require-api-bearer` (#66).

1. Set `EXPO_PUBLIC_API_URL` to the #66 Vercel preview origin (no trailing slash).
2. Set `EXPO_PUBLIC_VERCEL_BYPASS_SECRET` (dev only) and send the two bypass headers above on every request.
3. Sign in with Supabase Auth in the app → keep `session.access_token`.
4. Smoke login-flow (no MFA/device yet — must be 200 if account active):
   - `GET /api/mobile/session` → `200`, `auth_mode: "bearer"`.
   - `GET /api/profile` → profile + roles; `client_features` object if `client_viewer`, else `null`.
5. If org MFA is enforced (email OTP): complete MFA; server writes `mfa_verified_sessions` for Bearer (web still uses `gandiv_mfa_ok` cookie).
6. `POST {API}/api/devices/register` with `Authorization: Bearer <access_token>` → store returned `deviceToken`; send `X-Device-Token: <deviceToken>` on later **data** calls when device enforcement is on. Admin-approve if pending.
7. Data routes (after MFA + device):
   - **client_viewer:** `GET /api/command/campaigns?enrich=1&limit=10`.
   - **OM:** `GET /api/tl/dashboard/summary?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD&tz=…`.
   - Without MFA/device when org enforces: expect `403` `MFA_REQUIRED` / `DEVICE_*` (not the deactivated message).
8. Confirm cookie/web login on the same preview still works — `GET /api/profile` after password must **not** 403 for MFA.

Route map: `docs/backend/15-mobile-v1-routes.md`.
