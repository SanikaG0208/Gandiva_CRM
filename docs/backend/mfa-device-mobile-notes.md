# MFA verified sessions + X-Device-Token (#66)

## `mfa_verified_sessions`

| Rule | Status |
|---|---|
| RLS enabled | Yes |
| Policies for `anon` / `authenticated` | **None** (service role only) |
| Key | `(user_id, session_id)` where `session_id` is the GoTrue JWT `session_id` claim |
| Expiry | `expires_at` = now + 12h (same as `gandiv_mfa_ok`); `hasMfaVerifiedSession` rejects expired rows |
| Writes | Service role via `recordMfaVerifiedSession` after email OTP verify |
| Reads | Service role only (`requireApi` → `getAdminClientSafe`) |
| Sign-out | `POST /api/auth/signout` deletes the row for that `session_id` (or all rows for the user if claim missing). Cookie MFA cleared as before |
| Revoked GoTrue session | MFA row is removed on sign-out. A still-unexpired **access JWT** may continue to pass `getUser` until it expires — **TODO:** optionally assert `auth.sessions` row is still live inside `requireApi` for hard kill |

## Routes using `requireApi` (cookie | Bearer) — first wave

**client_viewer / Command:** `GET/PATCH /api/profile`; `GET /api/command/overview`; `GET/POST /api/command/campaigns`; `GET/PATCH /api/command/campaigns/[id]`; analytics/history/files; `GET /api/command/leads`; lead detail/history/client-disposition; all `/api/command/campaigns/[id]/feed/**` via `authorizeCampaignFeed(campaignId, request)`.

**admin / OM:** `GET /api/admin/dashboard`; `GET /api/tl/dashboard/summary`; `GET /api/tl/campaigns`; `GET /api/tl/campaigns/[id]/om-detail`; `GET /api/tl/team-performance`.

**Bootstrap:** `GET /api/mobile/session`; MFA email; devices register; signout.

See also `docs/backend/15-mobile-v1-routes.md` and SQL editor script `docs/backend/sql/mfa_verified_sessions-editor.sql`.

## `X-Device-Token`

| Step | Behaviour |
|---|---|
| **Issue (web)** | `POST /api/devices/register` generates a random token, stores `token_hash` on `trusted_devices`, sets httpOnly `gandiv_device` cookie |
| **Issue (mobile)** | Same register endpoint: if request has `Authorization: Bearer`, response also includes **`deviceToken`** (plaintext, once). App must store it securely and send `X-Device-Token` on later API calls. Full mobile register (push token, platform, 2-device cap) remains a later TODO |
| **Check** | `requireApprovedDevice` accepts cookie **or** `X-Device-Token`, hashes it, requires `trusted_devices.status = approved` when enforcement is on |
| **Revoke** | Admin `POST /api/admin/devices/:id/revoke` sets `status=revoked`. Next `requireApi` → 403 `DEVICE_REVOKED`. Token string is not rotated; the hash row stays revoked |

## Enforcement matrix (critical — web login)

| Caller | Default MFA/device | Override |
|---|---|---|
| Cookie | **Off** | `API_ENFORCE_WEB_MFA_DEVICE=true` |
| Bearer | **On** | Login-flow: `REQUIRE_API_LOGIN_FLOW` (`requireMfa`/`requireDevice` false) |

Login-flow routes: `/api/profile`, `/api/mobile/session`, `/api/devices/register`, `/api/devices/status`, `/api/auth/mfa/*`.

Inactive 403 body matches main profile: `{ "error": "Your account has been deactivated. Contact your Team Leader." }` (AuthContext signs out on any profile 403).

## Routes using `requireApi` (Bearer + cookie) — first wave

**SQL editor apply:** `docs/backend/sql/mfa_verified_sessions-editor.sql` (before / apply / after / rollback).

**Login-flow:** `GET|PATCH /api/profile` (+ `client_features` for client_viewer), `GET /api/mobile/session`, devices register/status (via `getDeviceApiUser`), MFA email verify (writes `mfa_verified_sessions`), signout.

**client_viewer data:** `GET /api/command/overview`; `GET|POST /api/command/campaigns`; `GET|PATCH /api/command/campaigns/[id]`; analytics / history / files; `GET /api/command/leads`; `GET /api/command/leads/[id]` (+ history, client-disposition); feed via `authorizeCampaignFeed(campaignId, request)`.

**admin / OM data:** `GET /api/admin/dashboard`; `GET /api/tl/dashboard/summary`; `GET /api/tl/campaigns`; `GET /api/tl/campaigns/[id]/om-detail`; `GET /api/tl/team-performance`.

**Mobile map:** `docs/backend/15-mobile-v1-routes.md`. Preview test: `docs/backend/12-mobile-preview.md`.
