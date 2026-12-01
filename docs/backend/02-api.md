# 02 — Gaandiva web API inventory

Source: web repo `D:\Gandiv` at commit `f2ae95c`. 296 route files (`src/app/api/**/route.ts`), 363 exported
handlers. File citations in the tables are relative to `src/app/api/`. `Lnn` = line in that file.

**How this was produced.** A script extracted per-file signals: handlers, `getUser`, guard helpers, `status: 403`,
role functions, service-role client, `organization_id` filters, caller/owner filters, team/client scope helpers,
response keys, query/body keys, writes, notifications, audit, e-mail, storage, money columns. Every route then got
a verdict from fixed rules (legend below). **46 routes were read and checked by hand.** These are all the high-risk
ones, every route the script flagged NOT SCOPED or UI-ONLY in mobile scope, and the client-facing Command Center
routes. They are marked ✔. Routes without ✔ carry the rule-based verdict with the line that triggered it.
Out-of-scope areas (Sales, Marketing, SM agent, DC, EMM, Lead Finder) are marked _(auto)_ and were not checked by hand.

### API test harness (Step 0)

- Runner: **Vitest** (`npm test`). Config: `vitest.config.ts`. Suites: `tests/api/`.
- Staging sign-in helper: `tests/api/helpers/auth.ts` (`signInAsRole`, `apiFetch` with cookie or Bearer).
- Credentials: `TEST_SUPABASE_*` + `TEST_USER_<ROLE>_EMAIL/PASSWORD` — see `docs/backend/08-testing.md`. Never commit passwords.
- Smoke: `tests/api/smoke.test.ts` (skips when env missing). Pass smoke before security/mobile API PRs.
- Mobile experience codes (app routes): `client` | `agent` | `tl` | `qa` | `mis` | `mgmt`.

---

## Summary

| Measure | All routes | In mobile scope¹ |
|---|---|---|
| Route files | **296** | 225 |
| Use the **service-role client** (`getAdminClientSafe`, bypasses RLS) | **205** | 150 |
| Covered by middleware auth/role gate | **0**. `src/middleware.ts:317-322` excludes `/api/*` except `/api/agent/*`, and that only gets the office-network gate (`:146-176`) | 0 |
| Public by design (no session) | 3 (`auth/forgot-password`, `auth/reset-password`, `webhooks/msg91/whatsapp`) + 1 stub (`chat/conversations` → 410) | same |
| **UI-ONLY CHECK ⚠️** (role restriction exists only in the web UI) | **22** | **9** |
| **NOT SCOPED ⚠️** (record chosen by an ID/filter with no org, owner, team or client limit, or the limit misses a hard rule) | **6** (3 of them out of scope, `_(auto)_`) | **3** |
| Org-only scope (any user who passes the role check sees **every** record in the org; for this single-org deployment that means no team/client/assignment limit; includes routes that narrow only for some roles) | — | 104 |
| Team/campaign-scoped · client-scoped · caller-scoped · RLS only | — | 56 · 24 · 19 · 3, plus 7 other RLS-gated or n/a, 3 NOT SCOPED, 9 helper-specific (agent asset helper, feed, thread). Total 225 |
| Mention money columns (`cpl`/`revenue`/`booked`/`total_campaign_spend`), marked 💰 | 22 | 18 |
| OpenAPI / Swagger file | **none** (searched `openapi`, `swagger`: 0 hits) | — |
| Server actions / server-component DB calls | **none** (see `00-overview.md` §5.1; browser-side Supabase calls listed there) | — |

¹ In mobile scope = everything except `sales`, `marketing`, `sm-agent`, `dc`, `emm`, `admin/lead-finder`, `admin/organizations`, `cron/simplified-sheet-sync` (71 routes).

UI-ONLY CHECK in mobile scope: `agent/campaigns`, `agent/dashboard`, `agent/leads` (caller-scoped, so low impact), `qa/recordings`, `qa/recordings/:campaignId`, `tl/agents`, `tl/campaigns/:id/files/presign`, `stl/campaigns/:id/files/presign`, `tl/campaigns/:id/leads` (PARTIAL).
NOT SCOPED in mobile scope: `command/leads/:id`, `tl/campaigns/:id/leads`, `qatl/campaigns/:id/leads`.

### The 10 riskiest routes (all checked by hand)

"Can a user read or change other users' or clients' data by changing an ID or a parameter?"

| # | Route | Who can abuse it | What they get / can do | Evidence |
|---|---|---|---|---|
| 1 | `GET /api/command/leads/:id` | any client_viewer | Opens **any lead of their client's campaigns by ID, including leads that are not Delivered**, and gets **every column** (`select("*")`: QA comments, `qa_name`, notes, agent IDs, rectification, prospect contact data). **Fails spec acceptance test 2 and hard rule 2** | `command/leads/[id]/route.ts:26-41` |
| 2 | `GET /api/command/leads` | any client_viewer | Full `*` lead rows + assigned agent/TL names (`attachAssignedUsers`) + lead history, **CSV export** (`format=csv`). Clients configured for "all leads view" also see **non-delivered** leads. **Fails test 7** | `command/leads/route.ts:223-224,306,321-322,459-460,497,655-661` |
| 3 | `GET /api/command/campaigns`, `GET /api/command/campaigns/:id` | any client_viewer | Campaign rows spread with `...c` / `select("*")`, so the client receives **`cpl`, `revenue`, `booked`, `total_campaign_spend`**. **Breaks hard rule 1** | `command/campaigns/route.ts:124-129,239`; `command/campaigns/[id]/route.ts:51-58` |
| 4 | `GET /api/tl/revenue-report` (+ `/export`, STL copies) | **agent, client_viewer**, TL, STL, OM | `canAccessRevenueReport` explicitly admits agent and client_viewer. The response has `cpl`, `revenue`, `booked`, monthly revenue. **Breaks hard rule 1 / test 12** | `src/lib/revenue-report/query.ts:120-128,193-210,479-482,545-546`; `tl/revenue-report/route.ts:37-39` |
| 5 | `GET /api/qa/recordings/:campaignId` (+ `GET /api/qa/recordings`) | **any signed-in user** in the org (agent, client_viewer, …) | No role check. For any campaign ID: 1-hour signed URLs to **every voice recording**, plus lead emails and agent names. Breaks hard rule 4 | `qa/recordings/[campaignId]/route.ts:57-100,11`; `qa/recordings/route.ts:7-44` |
| 6 | `PATCH`/`DELETE /api/tl/users/:id`, `/api/stl/users/:id` | any TL / STL / operations_manager | Deactivate or **permanently delete any user in the org**, admins and clients included (`auth.admin.deleteUser`). Only check: same org, not the caller's team | `tl/users/[id]/route.ts:8-32,81-82,155-159`; same lines in `stl/users/[id]/route.ts` |
| 7 | `PATCH /api/tl/campaigns/:id/leads` (QA decisions and MIS delivery from the web) | qa, mis, mis_tl, admin, email_marketing_manager (service role); any other signed-in user (RLS) | Edits any lead in any campaign by ID (campaign lookup has **no org filter**, no assignment scope). QA can change prospect phone/email (spec 4.1 forbids). MIS sets Delivered with **no gate checks** | `tl/campaigns/[id]/leads/route.ts:47-60,68-72,290-320,377-378,412-417` |
| 8 | `PATCH /api/qatl/campaigns/:id/leads` | qa_tl, admin (service role) | Same pattern as #7. **QA TL can set `delivery_status`** (spec: only MIS delivers) | `qatl/campaigns/[id]/leads/route.ts:45-48,63-67,371-372` |
| 9 | `POST /api/tl/campaigns/:id/files/presign`, `/api/stl/…/presign` | any signed-in user | No role check. Signed **upload** URL into `campaign-files` for any campaign in the org (the bucket that also stores recordings and campaign documents) | `tl/campaigns/[id]/files/presign/route.ts:19,39-40` |
| 10 | `GET /api/tl/agents`; TL/STL/QA/QATL/MIS/MISTL campaign endpoints | any signed-in user / internal roles | `tl/agents`: no role check, lists every agent's name and email. Campaign list/detail endpoints for TL, STL, QA, QA TL, MIS, MIS TL return **`cpl`, `revenue`, `booked`** (hard rule 1) | `tl/agents/route.ts:9,49-54`; `tl/campaigns/route.ts:80`; `qa/dashboard/route.ts:64`; `qa/campaigns/[id]/route.ts:133`; `mis/campaigns/[id]/route.ts:76`; `mistl/campaigns/[id]/route.ts:76`; `qatl/campaigns/[id]/route.ts:83` |

Systemic: because `/api/*` is outside the middleware matcher, **no API route gets the MFA gate, the device-whitelist gate
or role routing**. A session cookie obtained before MFA or device approval can call every API directly (MFA/device gates:
`src/middleware.ts:197-239` apply to pages only). Mobile has to get its own server-side gate (bearer + device + role) in Part B.

---

## Legend

| Mark | Meaning |
|---|---|
| `cookie session (getUser Lnn)` | Supabase cookie session read in the handler |
| `requireApi` / Bearer | Shared guard `src/lib/api/require-api.ts`: cookie **or** `Authorization: Bearer <access token>` (verified via `getUser`), role allowlist, inactive reject, MFA (aal2 **or** `gandiv_mfa_ok` cookie **or** service-role `mfa_verified_sessions` for JWT `session_id`, 12h TTL, cleared on sign-out), approved device (cookie **or** `X-Device-Token`). First consumer: `GET /api/mobile/session`. See `docs/backend/mfa-device-mobile-notes.md`. Roll out to other `/api/*` area by area (S-07) |
| **server-checked (403 Lnn)** | The handler returns 403 for disallowed roles at that line (or a guard helper does) |
| server-checked: role-derived filter, no 403 | Role decides the data filter. A wrong role gets an empty/own-only result, not 403 |
| **UI-ONLY CHECK ⚠️** | No role code in the handler. Any signed-in user may call it. "RLS policies are the only gate" = user client, so DB policies may still limit rows |
| PARTIAL ⚠️ | Some fields/actions role-checked, others not |
| scoped to caller | Filter or ownership check on the caller's own `user.id` |
| client-scoped | `buildClientViewerCampaignScope` / `applyClientViewer*` / `getClientViewerCampaignIds` (`src/lib/command/client-viewer-scope.ts:112-174`) |
| team/campaign-scoped | TL/STL assignment, `campaign_assignments`, or similar |
| org-only | Only `organization_id`. In this deployment every user is in the same org, so org-only = **everyone with the role sees everything** |
| RLS only | User client with no explicit filter. Row visibility depends on the RLS policies in `01-database.md` (not verified per route) |
| **NOT SCOPED ⚠️** | Record selected by caller-supplied ID/filter with no org/owner/team/client limit, or a client scope that misses the Delivered rule |
| Svc role = yes | Handler uses `getAdminClientSafe()` (service role). RLS does **not** apply |
| 💰 | Handler selects or returns money columns |
| ✔ | Verdict checked by hand |
| Paging | `page/limit (offset)` = `parseListPagination` or `.range()`: `?page=&limit=` (default 10, max 100, `src/lib/api-pagination.ts:2-3`) or `?offset=&limit=`; response `pagination:{page,limit,total,totalPages}` where used. `cursor?` = a cursor parameter is present |
| Request | `q:` query-string keys read by the handler; `b:` body keys detected |
| Response keys | Top-level keys of success JSON responses. Error bodies are `{ error: string }` (+ `code` on some) |
| Errors | Every HTTP status literal in the file |

---

## Mobile needs per role experience (spec Section 4 / 8)

"Reuse" = endpoint exists. ⚠️ = must be fixed server-side before mobile uses it (see top-10). "Missing" = no endpoint; goes to `05-gap-analysis.md` "Missing for mobile".

| Experience | Screen / need | Existing endpoint(s) | Status |
|---|---|---|---|
| All | Login, OTP, refresh, logout | Login still browser / supabase-js. OTP: `POST/PUT /api/auth/mfa/email` now accepts **Bearer** and records `mfa_verified_sessions` (12h, same as cookie). Signout still cookie. Refresh = GoTrue | Partial (B1 guard landed; dedicated login HTTP still optional) |
| All | Session probe (roles, is_active) | `GET /api/mobile/session` via `requireApi` → `{ ok, is_active, auth_mode, user, roles, organization_id, client_id }` | **New** |
| All | Bootstrap (role, tabs, badges, flags) | `GET /api/profile` returns `{ profile: { …users row, roles[], manager_name, assigned_campaigns, client_logo_urls } }` (`profile/route.ts:48-54,214-223`) | Partial, **missing** bootstrap (B2); experience codes: `client\|agent\|tl\|qa\|mis\|mgmt` |
| All | Device register + push token | Web: `POST /api/devices/register` (cookie). Mobile: `POST /api/mobile/devices/register` (Bearer + push_token, platform, app_version; returns deviceToken; max 2 phones internal) | **Partial (R2a)** |
| All | Notification centre | `GET /api/notifications?limit&offset` (max 50) → `{ notifications:[{id,title,message,type,sender_id,reference_type,reference_id,is_read,created_at}], unread_count }` (`notifications/route.ts:19-43`); `GET /api/notifications/unread-count` → `{unread_count}`; `PATCH /api/notifications/:id`; `POST /api/notifications/read-all` | Reuse (no priority/category/deep_link yet) |
| All | Announcements | `GET /api/announcements/pending`; `POST /api/announcements/:id/read`, `/acknowledge`, `/dismiss` | Reuse |
| Client | Home KPIs | `GET /api/command/overview` | ⚠️ returns `total_campaign_spend` |
| Client | Leads & Meetings list | `GET /api/command/leads` | ⚠️ #2: full rows, agent names, CSV |
| Client | Lead record | `GET /api/command/leads/:id`, `GET /api/command/leads/:id/lho` | ⚠️ #1: no Delivered check, `select *` |
| Client | Approve / reject (reason code) / ask question / meeting status / outcome | only `PATCH /api/command/leads/:id/client-disposition`, restricted to one client's fixed value list (a client-specific constant in `src/lib/command/`); questions via `GET /api/chat/thread` + `/api/chat/threads/:threadId/messages` | **Missing** generic review actions |
| Client | Campaigns (pacing, status, script version) | `GET /api/command/campaigns`, `GET /api/command/campaigns/:id` | ⚠️ #3 money |
| Client | Request hold | — | **Missing** |
| Client | Reports (counts only), documents, suppression/TAL upload | `GET /api/command/campaigns/:id/performance-report`; campaign files come inside campaign detail (`campaign_files(...)`) | Reports partial; upload **missing** |
| Agent | Home | `GET /api/agent/dashboard` → `{summary, leadTrend, campaignLeads, completionPredictions, recentCampaigns}` | Reuse (caller-scoped) |
| Agent | My Leads | `GET /api/agent/leads?page&limit&q` | Reuse but returns ~90 columns incl. prospect phone/email (`agent/leads/route.ts:14-17`) |
| Agent | Fix (flagged fields only) | `PATCH /api/agent/campaigns/:id/leads` edits **any** field | **Missing** rectify (B6) |
| Agent | Campaigns (brief, script, CQs) | `GET /api/agent/campaigns`, `GET /api/agent/campaigns/:id` (signed file URLs) | Reuse |
| TL / STL | Home | `GET /api/tl/dashboard/summary`, `GET /api/tl/campaigns/stats`; STL: `GET /api/stl/dashboard/summary` | Reuse |
| TL / STL | Campaign pacing, add agents | `GET /api/tl/campaigns`, `GET /api/tl/campaigns/:id`, `POST /api/tl/campaigns/:id/assign` (STL copies) | ⚠️ money columns (#10) |
| TL / STL | Team scorecard, agent detail | `GET /api/tl/team-performance`, `GET /api/tl/agents/:id/profile`, `GET /api/tl/team/hierarchy`; STL `team-leaders`, `team/hierarchy` | Reuse |
| TL / STL | Lead transfer | `GET /api/tl/leads/transfer/preview`, `/eligible-agents`, `POST /api/tl/leads/transfer` (direct transfer, no request/approve step) | Partial: "approve transfer requests" **missing** |
| QA | Home, queue | `GET /api/qa/dashboard`, `GET /api/qa/campaigns`, `GET /api/qa/campaigns/:id` | ⚠️ money columns |
| QA | Audit recording | `GET /api/qa/recordings/:campaignId` (whole campaign), `GET /api/agent/leads/:id/voice-lock` (one lead, role-checked in helper) | ⚠️ #5; per-lead streaming endpoint **missing** |
| QA | Qualify / disqualify / send back | `PATCH /api/tl/campaigns/:id/leads` (fields `qa_status`, `disqualification_reasons`, …) | ⚠️ #7; reason codes + flagged fields **missing** |
| QA TL | Reassign queue | — | **Missing** |
| MIS | Home, deliver list | `GET /api/mis/dashboard`, `GET /api/mis/campaigns`, `GET /api/mis/campaigns/:id`, `GET /api/mis/leads` | Reuse (money on campaign detail) |
| MIS | Delivery gate, deliver one, batch deliver | `PATCH /api/tl/campaigns/:id/leads` with `delivery_status:"delivered"` (no gate) | **Missing** gate + batch (B6) |
| MIS | Client tab (questions, rejections) | `GET /api/chat/threads/:threadId/messages` | Partial |
| Management | Home | `GET /api/admin/dashboard` (admin); OM uses TL endpoints (OM is in `TL_ACCESS_ROLES`, `src/lib/auth/tl-access.ts:4`) | Partial: one summary call **missing** |
| Management | Approvals (holds, disputes), withdraw | — | **Missing** |
| Management | Devices (admin revoke) | `GET /api/admin/devices`, `POST /api/admin/devices/:id/approve|reject|revoke`, `GET /api/admin/devices/pending-count` | Reuse (browser devices) |
| Management | Broadcast | `POST /api/announcements`, `GET /api/announcements/options`, `/audience-preview`, `/permissions` | Reuse |
| Management | Revenue (Ops Head only) | `GET /api/tl/revenue-report` | ⚠️ #4: currently open to many roles |

---

## Endpoints the mobile app can reuse as-is

`GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id`, `POST /api/notifications/read-all`,
`GET /api/announcements/pending`, `POST /api/announcements/:id/read|acknowledge|dismiss`, `POST /api/announcements` (+ `options`, `audience-preview`, `permissions`),
`GET /api/agent/dashboard`, `GET /api/agent/campaigns`, `GET /api/agent/campaigns/:id`, `GET /api/agent/leads/:id/voice-lock`,
`GET /api/tl/dashboard/summary`, `GET /api/tl/team-performance`, `GET /api/tl/team/hierarchy`, `GET /api/tl/agents/:id/profile`, `GET /api/tl/leads/transfer/preview`, `POST /api/tl/leads/transfer` (and STL equivalents),
`GET /api/mis/dashboard`, `GET /api/mis/leads`, `GET /api/admin/devices` + approve/reject/revoke, `GET /api/leads/:id/activity-log`.
"As-is" means server-side role and scope are acceptable. **All of them still need bearer-token auth (Part B1) before a phone can call them.**

## Endpoints that exist but return too much for mobile

| Endpoint | Excess | Evidence |
|---|---|---|
| `GET /api/agent/leads` | ~90 columns per row incl. `phone`, `email`, `direct_number`, `qa_comments`, `qa_name` | `agent/leads/route.ts:14-17,47` |
| `GET /api/command/leads`, `GET /api/command/leads/:id` | `select("*")` + agent/TL names + history (client-facing) | top-10 #1, #2 |
| `GET /api/command/campaigns`, `/:id`, `GET /api/command/overview` | money columns to client | top-10 #3; `command/overview/route.ts:123,130` |
| `GET /api/tl/campaigns`, `/api/stl/campaigns`, `/:id` variants; `GET /api/qa/dashboard`, `/api/qa/campaigns/:id`, `/api/qatl/campaigns/:id`, `/api/mis/campaigns/:id`, `/api/mistl/campaigns/:id` | `cpl`, `revenue`, `booked` to roles that must not see money | top-10 #10 |
| `GET /api/qa/recordings/:campaignId` | every recording of a campaign in one response | top-10 #5 |
| `GET /api/tl/revenue-report` (+ export) | revenue data to non-Ops-Head roles | top-10 #4 |

Every list endpoint is offset-paged with default limit 10 (`src/lib/api-pagination.ts:2`). Mobile wants 20 per page (`?limit=20` works where `parseListPagination` is used).

## Server actions / direct DB calls with no HTTP endpoint

None server-side. Browser-side direct Supabase calls (login, TOTP MFA, realtime) are listed in `00-overview.md` §5.1. Mobile needs HTTP equivalents for login and TOTP verify.

## OpenAPI / Swagger

None exists. Part B7 creates `docs/backend/openapi.json`.

## Schema drift noticed while reading routes (for 01-database.md / A8)

- `leads.client_disposition`, `client_disposition_at`, `client_disposition_by` are written by `command/leads/[id]/client-disposition/route.ts:65-70` but no repo migration creates them.

---

## Verification
Citations spot-checked at the end of session 2 (see below). Full verification in A8.

---

# Route inventory (all 296)

### Auth / MFA (7)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/auth/forgot-password` | `auth/forgot-password/route.ts:18` | public (by design) | n/a ✔ | n/a ✔ | yes | none | b: email | ok, message, GENERIC_OK | 400,429,500,503 | update password_reset_tokens; email (L97) |  |
| POST `/api/auth/mfa/backup-codes` | `auth/mfa/backup-codes/route.ts:11` | cookie session (`getUser` L16) | n/a: any signed-in user (own data) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("user_id", user.id)` L52) | yes | none | b: code | ok | 400,401,429,500,503 | update mfa_backup_codes |  |
| POST, PUT `/api/auth/mfa/email` | `auth/mfa/email/route.ts` | cookie **or** Bearer via `createClientFromRequest` | server-checked (403 inactive) | caller-scoped OTP | yes | none | b: code, mode | ok, backupCodes | 400,401,403,429,500,503 | update mfa_email_otps; upsert user_mfa_enrollment; upsert **mfa_verified_sessions** (session_id, 12h); set gandiv_mfa_ok cookie; email | **ALL (OTP)** |
| GET `/api/auth/mfa/status` | `auth/mfa/status/route.ts:19` | cookie session (`getUser` L24,43) | server-checked: role-derived filter, no 403 (`isMfaExemptRole` L12) | org-only (caller `orgId` passed to data helper, L53,82) | yes | none | — | authenticated, userId, organizationId, orgId, mfaRequired, exempt, enforced, inGracePeriod, graceDaysRemaining, enrolled, emailEnrolled, totpEnrolled, needsSetup, needsChallenge | 400,401,500 | — | **ALL** |
| POST `/api/auth/mfa/totp/complete` | `auth/mfa/totp/complete/route.ts:14` | cookie session (`getUser` L19) | n/a: any signed-in user (own data) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("user_id", user.id)` L55) | yes | none | b: mode | ok, backupCodes, undefined, aal | 400,401,500,503 | delete mfa_backup_codes |  |
| POST `/api/auth/reset-password` | `auth/reset-password/route.ts:10` | public, reset token in body | n/a ✔ | n/a ✔ | yes | none | b: token, password | ok | 400,500,503 | update password_reset_tokens; auth.admin user write |  |
| POST `/api/auth/signout` | `auth/signout/route.ts:22` | cookie session (`getUser` L33) | n/a: any signed-in user (own data) | scoped to caller (own session/account) | no | none | — | success |  | audit (L46) | **ALL** |

### Profile (2)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/profile/avatar` | `profile/avatar/route.ts:4` | cookie session (`getUser` L6) | n/a: any signed-in user (own data) | scoped to caller (own session/account) | no | none | — | avatar_url, avatarUrl | 400,401,500 | update users; storage URL (L32) |  |
| GET, PATCH `/api/profile` | `profile/route.ts:11` | cookie session (`getUser` L13,229) | server-checked (403 L26) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", user.id)` L140) | yes | none | b: phone, date_of_birth, employee_id | profile, data | 400,401,403,500 | update users; rpc get_my_profile_context | **ALL** |
| GET `/api/mobile/session` | `mobile/session/route.ts` | `requireApi` (cookie \| Bearer) | any active signed-in user | org + roles on caller | no | none | — | ok, is_active, auth_mode, user, roles, organization_id, client_id | 400,401,403,500 | — | **ALL (mobile)** |
| POST `/api/mobile/devices/register` | `mobile/devices/register/route.ts` | `requireApi` Bearer (device not required yet) | any active mobile user | caller-owned device | yes | none | b: push_token, platform, app_version, device_name?, os?, model? | ok, deviceId, status, deviceToken, existing, enforcementActive | 400,401,403,409,500,503 | insert/update trusted_devices (push_token, platform, app_version); max 2 approved phones for internal | **ALL (R2a)** |

### Devices (13)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET, PUT `/api/admin/device-settings` | `admin/device-settings/route.ts:8` | cookie session via `verifyOrgAdmin` (L10) | server-checked (`verifyOrgAdmin` L10) | org-only (L21) | yes | none | b: enabled, graceDays | settings, ok, enabled, graceEndsAt | 500,503 | upsert org_device_settings |  |
| POST `/api/admin/devices/:id/approve` | `admin/devices/[id]/approve/route.ts:39` | cookie session via `verifyOrgAdmin` (L45) | server-checked (`verifyOrgAdmin` L45) | org-only (L35) | yes | none | — | ok, alreadyApproved | 400,404,409,500,503 | update trusted_devices | **MG Devices** |
| POST `/api/admin/devices/:id/reject` | `admin/devices/[id]/reject/route.ts:12` | cookie session via `verifyOrgAdmin` (L18) | server-checked (`verifyOrgAdmin` L18) | org-only (L44) | yes | none | — | ok | 400,404,500,503 | update trusted_devices | **MG Devices** |
| POST `/api/admin/devices/:id/revoke-and-approve` | `admin/devices/[id]/revoke-and-approve/route.ts:12` | cookie session via `verifyOrgAdmin` (L18) | server-checked (`verifyOrgAdmin` L18) | org-only (L50,70) | yes | none | b: revokeDeviceId | ok | 400,404,500,503 | update trusted_devices |  |
| POST `/api/admin/devices/:id/revoke` | `admin/devices/[id]/revoke/route.ts:8` | cookie session via `verifyOrgAdmin` (L14) | server-checked (`verifyOrgAdmin` L14) | org-only (L40) | yes | none | — | ok, alreadyRevoked | 404,500,503 | update trusted_devices | **MG Devices (test 14)** |
| GET `/api/admin/devices/pending-count` | `admin/devices/pending-count/route.ts:7` | cookie session via `verifyOrgAdmin` (L9) | server-checked (`verifyOrgAdmin` L9) | org-only (L19) | no | none | — | pending_count | 500 | — | **MG badge** |
| GET `/api/admin/devices` | `admin/devices/route.ts:8` | cookie session via `verifyOrgAdmin` (L10) | server-checked (`verifyOrgAdmin` L10) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("user_id", userId)` L40) | yes | none | q: status, userId, role, q | devices, enriched, pending_count | 500,503 | — | **MG More→Devices** |
| POST `/api/devices/:id/remove` | `devices/[id]/remove/route.ts:14` | cookie session via `getDeviceApiUser` (L20) | n/a: any signed-in user (own data) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("user_id", user.id)` L36) | yes | none | — | ok, alreadyRevoked, isCurrent | 404,500,503 | update trusted_devices |  |
| POST `/api/devices/:id/rename` | `devices/[id]/rename/route.ts:7` | cookie session via `getDeviceApiUser` (L13) | n/a: any signed-in user (own data) ✔ | scoped to caller: `row.user_id !== user.id` → 404 (L41) ✔ | yes | none | b: deviceName | ok, device, data | 400,404,500,503 | update trusted_devices |  |
| GET `/api/devices/mine` | `devices/mine/route.ts:7` | cookie session via `getDeviceApiUser` (L9) | n/a: any signed-in user (own data) | scoped to caller (`.eq("user_id", user.id)` L21) | no | none | — | devices | 500 | — | **ALL** |
| POST `/api/devices/notify-again` | `devices/notify-again/route.ts:13` | cookie session via `getDeviceApiUser` (L15) | n/a: any signed-in user (own data) ✔ | scoped to caller (`getDeviceApiUser` L15) ✔ | yes | none | — | ok, notifiedAdmins, canNotifyAgainAt | 400,404,429,500,503 | update trusted_devices |  |
| POST `/api/devices/register` | `devices/register/route.ts:25` | cookie session via `getDeviceApiUser` (L27) | n/a: any signed-in user (own data) ✔ | scoped to caller (registers the caller's own device, `getDeviceApiUser` L27) ✔ | yes | none | — | reason, deviceId, existing, deviceName, browser, os, location, notifiedAdmins, enforcementActive, bootstrap, grace, inGrace | 500,503 | insert trusted_devices; update trusted_devices | **ALL (needs mobile variant)** |
| GET `/api/devices/status` | `devices/status/route.ts:17` | cookie session via `getDeviceApiUser` (L19) | n/a: any signed-in user (own data) ✔ | scoped to caller (`getDeviceApiUser` L19) ✔ | yes | none | — | enforcementActive, reason, deviceId, deviceName, browser, os, location, notifiedAdmins, canNotifyAgainAt, rejected | 500 | update trusted_devices | **ALL (needs mobile variant)** |

### Network (4)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PATCH `/api/admin/network/office-ips/:id` | `admin/network/office-ips/[id]/route.ts:11` | cookie session via `verifyOrgAdmin` (L16) | server-checked (`verifyOrgAdmin` L16) | org-only (L35) | yes | none | b: is_active | network, updated | 400,404,500,503 | update office_networks |  |
| POST `/api/admin/network/office-ips` | `admin/network/office-ips/route.ts:12` | cookie session via `verifyOrgAdmin` (L14) | server-checked (`verifyOrgAdmin` L14) ✔ | org-only: inserts with caller `orgId` (L47) ✔ | yes | none | b: label, cidr | network, inserted | 201,400,500,503 | insert office_networks |  |
| GET, PATCH `/api/admin/network/settings` | `admin/network/settings/route.ts:13` | cookie session via `verifyOrgAdmin` (L15) | server-checked (`verifyOrgAdmin` L15) | org-only (L29,34) | yes | none | b: agent_ip_restriction_enabled, monitor_only, override_hours | policy, networks, blocked_24h, ok | 400,500,503 | upsert org_network_policy |  |
| GET `/api/network/whoami` | `network/whoami/route.ts:12` | cookie session (`getUser` L16) | n/a: any signed-in user (own data) | scoped to caller (own session/account) | no | none | — | client_ip, clientIp, note | 401 | — | **ALL (internal)** |

### Users / Roles (admin) (8)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/admin/create-user` | `admin/create-user/route.ts:9` | cookie session (`getUser` L12) | server-checked (403 L31,81) | client-scoped for client_viewer (L126); others RLS | yes | none | b: email, password, full_name, role_id, department, designation, client_id, phone, employee_id | success, user_id, createdUserId, message | 400,401,403,500,503 | update users; insert user_roles; auth.admin user write; audit (L169) |  |
| GET, PUT `/api/admin/mfa-settings` | `admin/mfa-settings/route.ts:42` | cookie session (`getUser` L12) | server-checked (403 L26) | org-only (L52) | yes | none | b: enforced, graceDays | settings, ok, enforced, graceEndsAt | 400,401,403,500,503 | upsert org_mfa_settings |  |
| PATCH, DELETE `/api/admin/roles/:id` | `admin/roles/[id]/route.ts:39` | cookie session (`getUser` L10) | server-checked (403 L26) | org-only (L69,120) | yes | none | b: name, description | role, data, success | 400,401,403,404,409,500,503 | update roles; audit (L84) |  |
| GET, POST `/api/admin/roles` | `admin/roles/route.ts:43` | cookie session (`getUser` L10) | server-checked (403 L26) | org-only (L55) | yes | none | b: name, description | roles, role, data | 400,401,403,409,500,503 | insert roles; audit (L98) |  |
| POST `/api/admin/roles/seed` | `admin/roles/seed/route.ts:28` | cookie session (`getUser` L31) | server-checked (403 L47) | client-scoped for client_viewer (L23); others org-only | yes | none | — | message, created | 400,401,403,500,503 | insert roles |  |
| POST `/api/admin/users/:id/mfa-reset` | `admin/users/[id]/mfa-reset/route.ts:49` | cookie session (`getUser` L14) | server-checked (403 L29,83,95) | org-only (L82) | yes | none | — | ok | 400,401,403,404,500,503 | delete user_mfa_enrollment |  |
| PATCH, DELETE `/api/admin/users/:id` | `admin/users/[id]/route.ts:50` | cookie session (`getUser` L16) | server-checked (403 L33,95,106) | client-scoped for client_viewer (L220,221); others org-only | yes | none | b: status, password, email, full_name, department, designation, role_id, client_id, phone, employee_id | success, password_updated, passwordUpdated | 400,401,403,404,409,500,503 | update users; insert user_roles; auth.admin.deleteUser; auth.admin user write; audit (L270) |  |
| GET `/api/admin/users` | `admin/users/route.ts:7` | cookie session (`getUser` L10) | server-checked (403 L26) | org-only (L50,55) | yes | none | — | users, roles, usersWithRoles | 401,403,500,503 | — | **MG Team** |

### Admin other (3)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET `/api/admin/audit-logs` | `admin/audit-logs/route.ts:25` | cookie session via `verifyOrgAdmin` (L27) | server-checked (`verifyOrgAdmin` L27) | org-only (L61,83) | yes | page/limit (offset) | — | logs, pagination | 200,500,503 | audit (L22); file export |  |
| GET, POST, DELETE `/api/admin/clients/:id/logo` | `admin/clients/[id]/logo/route.ts:125` | cookie session (`getUser` L27) | server-checked (403 L41) | org-only (L74,88) | yes | none | b: index, url | logo_urls, nextUrls, logo_url | 400,401,403,404,500,503 | update clients; storage URL (L194) |  |
| GET `/api/admin/dashboard` | `admin/dashboard/route.ts:69` | cookie session (`getUser` L32) | server-checked (403 L47) | org-only (L87,89) | yes | none | — | stats, userGrowthData, roleDistribution, leadStatusData, dailyUploads, salesPipeline, campaignPerformance, recentUsers, recentSalesLeads, activityFeed, mergedActivity, pendingTasks, summary | 400,401,403,500,503 | — | **MG Home (admin)** |

### Agent (11)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/agent/campaigns/:id/leads/import` | `agent/campaigns/[id]/leads/import/route.ts:91` | cookie session (`getUser` L100) | server-checked (403 L137) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", user.id)` L130) | no | none | b: leads | created, updated, total, duplicates, duplicate_rows, errors | 400,401,403,409,500 | rpc agent_import_campaign_leads |  |
| GET, POST, PATCH `/api/agent/campaigns/:id/leads` | `agent/campaigns/[id]/leads/route.ts:35` | cookie session (`getUser` L44,202) | server-checked (403 L236,514) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", user.id)` L81) | no | page/limit (offset) | — | leads, leadsWithNames, pagination, lead_id, id, success | 400,401,403,404,409,500 | rpc agent_create_campaign_lead; rpc agent_update_campaign_lead; audit (L446) | **AG Fix (PATCH)** |
| GET `/api/agent/campaigns/:id` | `agent/campaigns/[id]/route.ts:35` | cookie session (`getUser` L44) | server-checked (403 L53) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", userId)` L28) | no | none | — | campaign, enrichedCampaign, files, filesWithUrls | 400,401,403,404,500 | storage URL (L139) | **AG Campaign brief** |
| GET `/api/agent/campaigns` | `agent/campaigns/route.ts:8` | cookie session (`getUser` L14) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", user.id)` L38) | no | page/limit (offset) | q: status, q | campaigns, pagination, campaignsWithStats | 400,401,500 | — | **AG Campaigns** |
| GET `/api/agent/dashboard` | `agent/dashboard/route.ts:57` | cookie session (`getUser` L66) | UI-ONLY CHECK ⚠️ (no role code; service-role client) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", user.id)` L86) | yes | page/limit (offset) | q: limit | summary, leadTrend, campaignLeads, completionPredictions, recentCampaigns | 400,401,500,503 | — | **AG Home** |
| GET, POST, DELETE `/api/agent/leads/:id/lho` | `agent/leads/[id]/lho/route.ts:76` | cookie session (`getUser` L56) | server-checked in helper (`getLeadForLeadAssetApi` L90) ✔ | same as `/api/agent/leads/:id/voice-lock` ✔ | yes | none | b: path | files | 400,401,500,503 | file export |  |
| POST `/api/agent/leads/:id/voice-lock/presign` | `agent/leads/[id]/voice-lock/presign/route.ts:23` | cookie session (`getUser` L37) | server-checked in helper (`getLeadForLeadAssetApi` L57) ✔ | same as `/api/agent/leads/:id/voice-lock` ✔ | yes | none | b: fileName, mimeType | signedUrl, token, path, objectPath | 400,401,500,503 | storage URL (L88) |  |
| POST `/api/agent/leads/:id/voice-lock/register` | `agent/leads/[id]/voice-lock/register/route.ts:27` | cookie session (`getUser` L41) | server-checked in helper (`getLeadForLeadAssetApi` L61) ✔ | same as `/api/agent/leads/:id/voice-lock` ✔ | yes | none | b: path, fileName, mimeType, fileSize | ok, path | 400,401,500,503 | — |  |
| GET, POST, DELETE `/api/agent/leads/:id/voice-lock` | `agent/leads/[id]/voice-lock/route.ts:80` | cookie session (`getUser` L51) | server-checked in helper: pure agents must be assigned to the lead's campaign, 403 (`src/lib/lead-api-access.ts:57-70`) ✔ | agents: campaign-assignment scoped; TL/OM/QA/MIS/admin (`PRIVILEGED_VOICE_ROLES`, `src/lib/voice-recordings.ts:13`): org-only via service role; any other role (e.g. client_viewer): RLS on `leads` ✔ | yes | none | b: path | recordings | 400,401,500,503 | — | **AG/QA/MIS recording** |
| GET `/api/agent/leads` | `agent/leads/route.ts:19` | cookie session (`getUser` L25) | UI-ONLY CHECK ⚠️ (no role code; low impact because data is caller-scoped) ✔ | scoped to caller: `assigned_agent_id = user.id` (L49, L68) ✔ | no | page/limit (offset) | q: q | leads, pagination | 400,401,500 | — | **AG My Leads** |
| GET, PATCH `/api/agent/product-tour` | `agent/product-tour/route.ts:29` | cookie session (`getUser` L35,68) | n/a: any signed-in user (own data) | scoped to caller (`.eq("user_id", user.id)` L44) | no | none | b: tour_completed, tour_dismissed | — | 400,401,500 | update user_settings; insert user_settings |  |

### Team Leader (34)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET `/api/tl/agents/:id/profile` | `tl/agents/[id]/profile/route.ts:48` | cookie session (`getUser` L57) | server-checked (403 L65) | org-only (L120) | yes | none | q: tz, start_date, end_date | — | 400,401,403,404,500,503 | — | **TL agent detail** |
| GET `/api/tl/agents` | `tl/agents/route.ts:6` | cookie session (`getUser` L9) | UI-ONLY CHECK ⚠️: `getUser` only (L9), no role check ✔ | org-only, RLS: lists every agent's name + email in the org (L49-54) ✔ | no | none | — | agents | 400,401,500 | — |  |
| POST `/api/tl/campaigns/:id/assign-team-leaders` | `tl/campaigns/[id]/assign-team-leaders/route.ts:21` | cookie session (`getUser` L30) | server-checked (403 L40) | team/campaign-scoped (`campaign_team_leader_assignments` L18) | no | none | b: team_leader_ids | success, assigned_team_leader_id, assigned_stl_id | 400,401,403,404,500 | notifications (L155); audit (L173) |  |
| POST `/api/tl/campaigns/:id/assign` | `tl/campaigns/[id]/assign/route.ts:12` | cookie session (`getUser` L18) | server-checked (403 L47,76) | team/campaign-scoped (`assigned_team_leader_id` L53) | no | none | b: agent_ids | success | 400,401,403,404,500 | update campaign_assignments; notifications (L131); audit (L145) | **TL Add agents** |
| POST `/api/tl/campaigns/:id/duplicate` | `tl/campaigns/[id]/duplicate/route.ts:11` | cookie session (`getUser` L20) | server-checked (403 L39) | team/campaign-scoped (`hasOrgWideCampaignAccess` L3) | no | none | b: name | campaign_id, campaign_display_id, campaign_code, files_copied, file_errors, undefined | 400,401,403 | audit (L61) |  |
| DELETE `/api/tl/campaigns/:id/files/:fileId` | `tl/campaigns/[id]/files/[fileId]/route.ts:9` | cookie session (`getUser` L15) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L3) | org-only (L42,57) | no | none | — | success | 400,401,404,500 | delete campaign_files; audit (L73); storage URL (L51) |  |
| POST `/api/tl/campaigns/:id/files/presign` | `tl/campaigns/[id]/files/presign/route.ts:13` | cookie session (`getUser` L19) | UI-ONLY CHECK ⚠️: `getUser` only (L19), no role check (verified) ✔ | org-only: campaign must be in caller org (L39-40); returns a signed **upload** URL into `campaign-files` to any signed-in user ✔ | yes | none | b: files | urls, results, errors, undefined | 400,401,404,500,503 | storage URL (L57) |  |
| POST `/api/tl/campaigns/:id/files/register` | `tl/campaigns/[id]/files/register/route.ts:9` | cookie session (`getUser` L15) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L3) | org-only (L30) | no | none | b: files | uploaded, errors, undefined | 400,401,404,500 | insert campaign_files; audit (L73) |  |
| POST `/api/tl/campaigns/:id/files` | `tl/campaigns/[id]/files/route.ts:33` | cookie session (`getUser` L39) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L4) | org-only (L65) | no | none | — | uploaded, uploadedFiles, errors, undefined | 400,401,404,500 | insert campaign_files; audit (L132); storage URL (L95); file export |  |
| POST `/api/tl/campaigns/:id/leads/import` | `tl/campaigns/[id]/leads/import/route.ts:53` | cookie session (`getUser` L59) | server-checked (403 L99) ✔ | team/campaign-scoped (`campaign_assignments` L140) ✔ · used by QA and MIS screens too (`src/components/QA`, `src/app/mis`) | yes | none | b: leads, file_name | created, updated, total, errors | 400,401,403,404,500,503 | update leads; insert leads; audit (L504) |  |
| POST `/api/tl/campaigns/:id/leads/move` | `tl/campaigns/[id]/leads/move/route.ts:10` | cookie session (`getUser` L19) | server-checked (403 L95,135) | team/campaign-scoped (`assigned_team_leader_id` L102) | no | none | b: lead_ids, target_campaign_id | success, moved, movedCount, source_campaign, target_campaign | 400,401,403,404,500 | update leads; audit (L231) |  |
| PATCH, DELETE `/api/tl/campaigns/:id/leads` | `tl/campaigns/[id]/leads/route.ts:21` | cookie session (`getUser` L30,546) | PARTIAL ⚠️: PATCH has no role gate for ordinary lead fields; only `qa_*` fields are dropped unless role `qa` (L290, L310-320) and `delivery_status` needs mis/mis_tl (403 L377-378). DELETE: `canSoftDeleteLead` 403 (L565-568) ✔ | NOT SCOPED ⚠️: for qa/mis/mis_tl/admin/email_marketing_manager the service-role client is used (L47-60) and the campaign is fetched by ID **without org filter** (L68-72); no team/assignment scope; any lead in that campaign can be edited, including prospect phone/email (spec: QA cannot edit prospect data). Other roles: RLS only. Delivery sets `delivered_at/by` with **no gate checks** (L412-417) ✔ | yes | none | b: lead_ids, lead_id | success, deleted | 400,401,403,404,409,500,503 | update leads; audit (L478) | **QA decision + MIS deliver (PATCH; fix scope first)** |
| GET `/api/tl/campaigns/:id/logs` | `tl/campaigns/[id]/logs/route.ts:10` | cookie session (`getUser` L16) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L4) | team/campaign-scoped (`hasOrgWideCampaignAccess` L5) | yes | none | — | logs | 400,401,404,500 | — |  |
| GET `/api/tl/campaigns/:id/om-detail` | `tl/campaigns/[id]/om-detail/route.ts:36` | cookie session (`getUser` L45) | server-checked (403 L53) | team/campaign-scoped (`hasOrgWideInsightsAccess` L7) | yes | none | q: tz, start_date, end_date | — | 400,401,403,404,500,503 | — |  |
| GET, PATCH, DELETE `/api/tl/campaigns/:id` | `tl/campaigns/[id]/route.ts:53` | cookie session (`getUser` L59,311) | server-checked (403 L466) | team/campaign-scoped (`hasOrgWideCampaignAccess` L5) | yes | page/limit (offset) | — | campaign, campaignWithAllocation, pacing, leads, leadsWithRecordings, leads_pagination, assignments, assignmentsWithNames, files, filesWithUrls, success | 400,401,403,404,409,500 | update campaigns; delete campaigns; notifications (L593); audit (L245); storage URL (L222) 💰 revenue/cpl/booked | **TL Campaign pacing, MG** |
| POST `/api/tl/campaigns/create` | `tl/campaigns/create/route.ts:23` | cookie session (`getUser` L26) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L11) | team/campaign-scoped (`assigned_team_leader_id` L67) | yes | none | — | campaign_id, campaign_display_id, campaign_code | 400,401,409,500 | insert campaigns; notifications (L306); audit (L286) 💰 revenue/cpl/booked |  |
| GET `/api/tl/campaigns` | `tl/campaigns/route.ts:19` | cookie session (`getUser` L22) | server-checked: role-derived filter, no 403 (`hasOrgWideCampaignAccess` L3) ✔ | team-scoped via `assigned_team_leader_id` / TL junction unless org-wide role (L48-73); returns **`cpl`, `revenue`, `booked`** to TL ⚠️ (L80) ✔ | no | page/limit (offset) | q: status, type, client_id, client_name, q, sort, skip_filter_options | campaigns, campaignsWithCounts, pagination, filterOptions | 400,401,500 | — 💰 cpl/revenue/booked | **TL Campaigns, MG Campaigns** |
| GET `/api/tl/campaigns/stats` | `tl/campaigns/stats/route.ts:10` | cookie session (`getUser` L13) | server-checked: role-derived filter, no 403 (`hasOrgWideCampaignAccess` L3) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_team_leader_id", user.id)` L45) | no | none | — | totalCampaigns, activeCampaigns, totalLeads, totalInterested, conversionPct, qualifiedLeads, qualifiedRatePct, deliveredLeads, leadTrend | 400,401,500 | — | **TL Home** |
| GET `/api/tl/dashboard/summary` | `tl/dashboard/summary/route.ts:133` | cookie session (`getUser` L139) | server-checked (403 L147) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_team_leader_id", user.id)` L192) | yes | page/limit (offset) | q: tz, start_date, end_date | — | 400,401,403,500,503 | — | **TL Home** |
| GET `/api/tl/leads` | `tl/leads/route.ts:20` | cookie session (`getUser` L26) | server-checked: role-derived filter, no 403 (`hasOrgWideCampaignAccess` L4) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_team_leader_id", user.id)` L76) | no | page/limit (offset) | — | leads, pagination, agents | 400,401,500 | audit (L177) | **TL Leads** |
| GET `/api/tl/leads/transfer/eligible-agents` | `tl/leads/transfer/eligible-agents/route.ts:18` | cookie session (`getUser` L24) | server-checked: role-derived filter, no 403 (`isCampaignTeamLeaderRole` L4) | team/campaign-scoped (`getAgentsUnderTl` L9) | yes | none | — | agents | 401,500,503 | — | **TL transfer** |
| GET `/api/tl/leads/transfer/history` | `tl/leads/transfer/history/route.ts:28` | cookie session (`getUser` L34) | server-checked (403 L45) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("transferred_by_tl_id", user.id)` L75) | yes | page/limit (offset) | — | items, pagination | 400,401,403,500,503 | — |  |
| GET `/api/tl/leads/transfer/preview` | `tl/leads/transfer/preview/route.ts:21` | cookie session (`getUser` L27) | server-checked (403 L38,74) | team/campaign-scoped (`getAgentsUnderTl` L11) | yes | none | q: from_agent_id | from_agent, fromAgent, active_agents, activeWithCounts, total_leads, campaigns | 400,401,403,404,500,503 | — | **TL transfer** |
| POST `/api/tl/leads/transfer` | `tl/leads/transfer/route.ts:28` | cookie session (`getUser` L34) | server-checked (403 L45,128,134) | team/campaign-scoped (`getAgentsUnderTl` L10) | yes | none | b: from_agent_id, to_agent_id, transfer_mode, campaign_id, lead_ids, notes | success, transfer_id, transferHistoryId, leads_transferred, from_agent_id, fromAgentId, to_agent_id, toAgentId | 400,401,403,404,500,503 | insert lead_transfer_history; update leads; delete lead_transfer_history; insert lead_history; notifications (L281) | **TL transfer** |
| GET `/api/tl/revenue-report/export` | `tl/revenue-report/export/route.ts:34` | cookie session (`getUser` L40) | server-checked: `canAccessRevenueReport` 403 (L47-48) ⚠️ allows agent + client_viewer ✔ | same as `/api/tl/revenue-report` ⚠️ money, file export ✔ | no | none | q: format | — | 400,401,403,500 | file export 💰 revenue |  |
| GET `/api/tl/revenue-report` | `tl/revenue-report/route.ts:25` | cookie session (`getUser` L31) | server-checked: `canAccessRevenueReport` 403 (L37-39), which ALLOWS **agent and client_viewer** besides TL/STL/OM (`src/lib/revenue-report/query.ts:120-128`) ⚠️ ✔ | agent → own campaigns, client_viewer → own `client_id` (`query.ts:193-210`); response carries `cpl`, `revenue`, `booked`, monthly revenue (`query.ts:479-482,545-546`) ⚠️ money to agent/client ✔ | no | page/limit (offset) | — | clients, pageClients, campaigns, pageRows, summary, charts, filterOptions, period, pagination | 400,401,403,500 | — 💰 revenue |  |
| GET `/api/tl/team-leaders/:id/profile` | `tl/team-leaders/[id]/profile/route.ts:49` | cookie session (`getUser` L58) | server-checked (403 L66) | team/campaign-scoped (`hasOrgWideInsightsAccess` L7) | yes | none | q: tz, start_date, end_date | — | 400,401,403,404,500,503 | — |  |
| GET `/api/tl/team-leaders` | `tl/team-leaders/route.ts:9` | cookie session (`getUser` L12) | server-checked: role-derived filter, no 403 (`isCampaignTeamLeaderRole` L4) | org-only (L38) | yes | none | — | team_leaders, teamLeaders | 400,401,500,503 | — |  |
| GET `/api/tl/team-performance` | `tl/team-performance/route.ts:426` | cookie session (`getUser` L432) | server-checked (403 L440) | team/campaign-scoped (`hasOrgWideInsightsAccess` L11) | yes | page/limit (offset) | q: tz, start_date, end_date, campaign_id, user_id | — | 400,401,403,500,503 | rpc team_performance_lead_groups | **TL Team scorecard** |
| POST `/api/tl/team/assign` | `tl/team/assign/route.ts:24` | cookie session (`getUser` L30) | server-checked (403 L42,114,136) | team/campaign-scoped (`reporting_manager_id` L18) | yes | none | b: agent_id, team_leader_id | success, agent_id, agentId, team_leader_id, teamLeaderId, unchanged | 400,401,403,404,500,503 | update users; notifications (L175) |  |
| GET `/api/tl/team/hierarchy` | `tl/team/hierarchy/route.ts:40` | cookie session (`getUser` L46) | server-checked (403 L57) | team/campaign-scoped (`campaign_assignments` L24) | yes | page/limit (offset) | — | scope, updated_at | 400,401,403,500,503 | — | **TL/MG Team** |
| PATCH, DELETE `/api/tl/users/:id` | `tl/users/[id]/route.ts:49` | cookie session (`getUser` L14) | server-checked: TL/OM/admin (`verifyTLOrAdmin` L8-32) ✔ | org-only ⚠️: any user in the org, not only the TL's team (L81-82, L155-156); PATCH sets `status` (active/inactive), DELETE calls `auth.admin.deleteUser` (L159), so a TL can deactivate or delete admins/clients ✔ | yes | none | b: status, full_name, department, designation | success | 400,401,403,404,500,503 | update users; auth.admin.deleteUser |  |
| POST `/api/tl/users/create` | `tl/users/create/route.ts:8` | cookie session (`getUser` L11) | server-checked (403 L29) | team/campaign-scoped (`reporting_manager_id` L120) | yes | none | b: email, password, full_name, role_id, department, designation | success, user_id, createdUserId, message | 400,401,403,500,503 | update users; insert user_roles; auth.admin user write |  |
| GET `/api/tl/users` | `tl/users/route.ts:8` | cookie session (`getUser` L11) | server-checked (403 L29) | org-only (L52,57) | yes | none | — | users, roles, usersWithRoles, canManage, agentOnly, agentRoleIds | 401,403,500,503 | — |  |

### Senior Team Leader (37)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET `/api/stl/agents/:id/profile` | `stl/agents/[id]/profile/route.ts:48` | cookie session (`getUser` L57) | server-checked (403 L65) | org-only (L120) | yes | none | q: tz, start_date, end_date | — | 400,401,403,404,500,503 | — | **STL agent detail** |
| GET `/api/stl/agents` | `stl/agents/route.ts:6` | cookie session (`getUser` L9) | server-checked: role-derived filter, no 403 (`from("user_roles")` L40) | org-only (L29,52) | no | none | — | agents | 400,401,500 | — |  |
| POST `/api/stl/campaigns/:id/assign-stl` | `stl/campaigns/[id]/assign-stl/route.ts:13` | cookie session (`getUser` L22) | server-checked (403 L32) | team/campaign-scoped (`stl_id` L53) | no | none | b: stl_ids | success, assigned_stl_id, primarySTLId | 400,401,403,404,500 | notifications (L98); audit (L113) |  |
| POST `/api/stl/campaigns/:id/assign-to-team-leader` | `stl/campaigns/[id]/assign-to-team-leader/route.ts:24` | cookie session (`getUser` L33) | server-checked (403 L89) | team/campaign-scoped (`stl_id` L17) | no | none | b: team_leader_ids, team_leader_id | success, assigned_team_leader_id, primaryTeamLeaderId | 400,401,403,404,500 | notifications (L157); audit (L172) |  |
| POST `/api/stl/campaigns/:id/assign` | `stl/campaigns/[id]/assign/route.ts:17` | cookie session (`getUser` L23) | server-checked (403 L52,81) | team/campaign-scoped (`campaign_assignments` L14) | no | none | b: agent_ids | success | 400,401,403,404,500 | update campaign_assignments; notifications (L136); audit (L150) |  |
| POST `/api/stl/campaigns/:id/duplicate` | `stl/campaigns/[id]/duplicate/route.ts:11` | cookie session (`getUser` L20) | server-checked (403 L39) | team/campaign-scoped (`hasOrgWideCampaignAccess` L3) | no | none | b: name | campaign_id, campaign_display_id, campaign_code, files_copied, file_errors, undefined | 400,401,403 | audit (L61) |  |
| DELETE `/api/stl/campaigns/:id/files/:fileId` | `stl/campaigns/[id]/files/[fileId]/route.ts:9` | cookie session (`getUser` L15) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L3) | org-only (L42,57) | no | none | — | success | 400,401,404,500 | delete campaign_files; audit (L73); storage URL (L51) |  |
| POST `/api/stl/campaigns/:id/files/presign` | `stl/campaigns/[id]/files/presign/route.ts:13` | cookie session (`getUser` L19) | UI-ONLY CHECK ⚠️: `getUser` only (L19), no role check ✔ | org-only: same as TL presign ✔ | yes | none | b: files | urls, results, errors, undefined | 400,401,404,500,503 | storage URL (L57) |  |
| POST `/api/stl/campaigns/:id/files/register` | `stl/campaigns/[id]/files/register/route.ts:9` | cookie session (`getUser` L15) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L3) | org-only (L30) | no | none | b: files | uploaded, errors, undefined | 400,401,404,500 | insert campaign_files; audit (L73) |  |
| POST `/api/stl/campaigns/:id/files` | `stl/campaigns/[id]/files/route.ts:33` | cookie session (`getUser` L39) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L4) | org-only (L65) | no | none | — | uploaded, uploadedFiles, errors, undefined | 400,401,404,500 | insert campaign_files; audit (L132); storage URL (L95); file export |  |
| POST `/api/stl/campaigns/:id/leads/import` | `stl/campaigns/[id]/leads/import/route.ts:53` | cookie session (`getUser` L59) | server-checked (403 L99) | team/campaign-scoped (`campaign_assignments` L140) | yes | none | b: leads, file_name | created, updated, total, errors | 400,401,403,404,500,503 | update leads; insert leads; audit (L504) |  |
| POST `/api/stl/campaigns/:id/leads/move` | `stl/campaigns/[id]/leads/move/route.ts:10` | cookie session (`getUser` L19) | server-checked (403 L95,135) | team/campaign-scoped (`assigned_stl_id` L102) | no | none | b: lead_ids, target_campaign_id | success, moved, movedCount, source_campaign, target_campaign | 400,401,403,404,500 | update leads; audit (L231) |  |
| PATCH, DELETE `/api/stl/campaigns/:id/leads` | `stl/campaigns/[id]/leads/route.ts:21` | cookie session (`getUser` L30,546) | server-checked (403 L378,568,598) | team/campaign-scoped (`assigned_stl_id` L579) | yes | none | b: lead_ids, lead_id | success, deleted | 400,401,403,404,409,500,503 | update leads; audit (L478) |  |
| GET `/api/stl/campaigns/:id/om-detail` | `stl/campaigns/[id]/om-detail/route.ts:37` | cookie session (`getUser` L46) | server-checked (403 L54) | team/campaign-scoped (`hasOrgWideInsightsAccess` L8) | yes | none | q: tz, start_date, end_date | — | 400,401,403,404,500,503 | — |  |
| GET, PATCH, DELETE `/api/stl/campaigns/:id` | `stl/campaigns/[id]/route.ts:39` | cookie session (`getUser` L45,297) | server-checked (403 L419) | team/campaign-scoped (`hasOrgWideCampaignAccess` L3) | no | page/limit (offset) | b: name, client_name, description, industry, geography, target_designation, lead_type, start_date, end_date, status, cpl, revenue, booked, total_allocation, post_qa, weekly_call | campaign, campaignWithAllocation, pacing, leads, leadsWithRecordings, leads_pagination, assignments, assignmentsWithNames, files, filesWithUrls, success | 400,401,403,404,500 | update campaigns; delete campaigns; notifications (L481); audit (L231); storage URL (L208) 💰 cpl/revenue/booked | **STL Campaign** |
| POST `/api/stl/campaigns/create` | `stl/campaigns/create/route.ts:18` | cookie session (`getUser` L21) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L10) | team/campaign-scoped (`assigned_stl_id` L61) | no | none | — | campaign_id, campaign_display_id, campaign_code | 400,401,409,500 | insert campaigns; notifications (L221); audit (L201) 💰 cpl/revenue/booked |  |
| GET `/api/stl/campaigns` | `stl/campaigns/route.ts:19` | cookie session (`getUser` L22) | server-checked: role-derived filter, no 403 (`hasOrgWideCampaignAccess` L3) ✔ | team-scoped via `assigned_stl_id` unless org-wide role (L48-72); returns money columns ⚠️ (same select as TL) ✔ | no | page/limit (offset) | q: status, type, client_id, client_name, q, sort, skip_filter_options | campaigns, campaignsWithCounts, pagination, filterOptions | 400,401,500 | — 💰 cpl/revenue/booked | **STL Campaigns** |
| GET `/api/stl/campaigns/stats` | `stl/campaigns/stats/route.ts:10` | cookie session (`getUser` L13) | server-checked: role-derived filter, no 403 (`hasOrgWideCampaignAccess` L3) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_stl_id", user.id)` L45) | no | none | — | totalCampaigns, activeCampaigns, totalLeads, totalInterested, conversionPct, qualifiedLeads, qualifiedRatePct, deliveredLeads, leadTrend | 400,401,500 | — |  |
| GET `/api/stl/dashboard/summary` | `stl/dashboard/summary/route.ts:118` | cookie session (`getUser` L124) | server-checked (403 L132) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_stl_id", user.id)` L177) | yes | page/limit (offset) | q: tz, start_date, end_date | — | 400,401,403,500,503 | — | **STL Home** |
| GET `/api/stl/leads` | `stl/leads/route.ts:20` | cookie session (`getUser` L26) | server-checked: role-derived filter, no 403 (`hasOrgWideCampaignAccess` L4) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_stl_id", user.id)` L75) | no | page/limit (offset) | — | leads, pagination, agents | 400,401,500 | audit (L173) | **STL Leads** |
| GET `/api/stl/leads/transfer/eligible-agents` | `stl/leads/transfer/eligible-agents/route.ts:18` | cookie session (`getUser` L24) | server-checked: role-derived filter, no 403 (`isSeniorTeamLeaderRole` L4) | team/campaign-scoped (`getAgentsUnderStl` L8) | yes | none | — | agents | 401,500,503 | — |  |
| GET `/api/stl/leads/transfer/history` | `stl/leads/transfer/history/route.ts:28` | cookie session (`getUser` L34) | server-checked (403 L45) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("transferred_by_tl_id", user.id)` L75) | yes | page/limit (offset) | — | items, pagination | 400,401,403,500,503 | — |  |
| GET `/api/stl/leads/transfer/preview` | `stl/leads/transfer/preview/route.ts:19` | cookie session (`getUser` L25) | server-checked (403 L36,72) | team/campaign-scoped (`getAgentsUnderStl` L9) | yes | none | q: from_agent_id | from_agent, fromAgent, active_agents, activeWithCounts, total_leads, campaigns | 400,401,403,404,500,503 | — |  |
| POST `/api/stl/leads/transfer` | `stl/leads/transfer/route.ts:27` | cookie session (`getUser` L33) | server-checked (403 L44,127,133) | team/campaign-scoped (`getAgentsUnderStl` L9) | yes | none | b: from_agent_id, to_agent_id, transfer_mode, campaign_id, lead_ids, notes | success, transfer_id, transferHistoryId, leads_transferred, from_agent_id, fromAgentId, to_agent_id, toAgentId | 400,401,403,404,500,503 | insert lead_transfer_history; update leads; delete lead_transfer_history; insert lead_history; notifications (L280) | **STL transfer** |
| GET `/api/stl/reports/ops-performance/filters` | `stl/reports/ops-performance/filters/route.ts:17` | cookie session (`getUser` L23) | server-checked (403 L44) | team/campaign-scoped (`stl_id` L62) | yes | none | — | team_leaders, agents | 400,401,403,500,503 | — |  |
| GET `/api/stl/reports/ops-performance` | `stl/reports/ops-performance/route.ts:51` | cookie session (`getUser` L57) | server-checked (403 L78) | team/campaign-scoped (`resolveOpsReportAgentScope` L14) | yes | none | — | date_range | 400,401,403,500,503 | — |  |
| GET `/api/stl/revenue-report/export` | `stl/revenue-report/export/route.ts:34` | cookie session (`getUser` L40) | server-checked: `canAccessRevenueReport` ⚠️ allows agent + client_viewer ✔ | same as `/api/tl/revenue-report` ⚠️ money, file export ✔ | no | none | q: format | — | 400,401,403,500 | file export 💰 revenue |  |
| GET `/api/stl/revenue-report` | `stl/revenue-report/route.ts:25` | cookie session (`getUser` L31) | server-checked: same `canAccessRevenueReport` (L37-39) ⚠️ allows agent + client_viewer ✔ | same as `/api/tl/revenue-report` ⚠️ money ✔ | no | page/limit (offset) | — | clients, pageClients, campaigns, pageRows, summary, charts, filterOptions, period, pagination | 400,401,403,500 | — 💰 revenue |  |
| GET `/api/stl/team-leader-options` | `stl/team-leader-options/route.ts:14` | cookie session (`getUser` L17) | server-checked: role-derived filter, no 403 (`hasOperationsManagerAccess` L4) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("stl_id", user.id)` L50) | yes | none | — | team_leaders, teamLeaders | 400,401,500,503 | — |  |
| GET `/api/stl/team-leaders/:id/profile` | `stl/team-leaders/[id]/profile/route.ts:51` | cookie session (`getUser` L60) | server-checked (403 L68) | team/campaign-scoped (`hasOrgWideInsightsAccess` L8) | yes | none | q: tz, start_date, end_date | — | 400,401,403,404,500,503 | — |  |
| GET `/api/stl/team-leaders` | `stl/team-leaders/route.ts:9` | cookie session (`getUser` L12) | server-checked: role-derived filter, no 403 (`isSeniorTeamLeaderRole` L4) | org-only (L37) | yes | none | — | stls, team_leaders | 400,401,500,503 | — | **STL TL switcher** |
| GET `/api/stl/team-performance` | `stl/team-performance/route.ts:270` | cookie session (`getUser` L276) | server-checked (403 L284) | team/campaign-scoped (`hasOrgWideInsightsAccess` L7) | yes | page/limit (offset) | q: tz, start_date, end_date, campaign_id, user_id, tl_id | — | 400,401,403,500,503 | — | **STL Team** |
| POST `/api/stl/team/assign` | `stl/team/assign/route.ts:21` | cookie session (`getUser` L27) | server-checked (403 L38,107,124) | team/campaign-scoped (`stl_id` L14) | yes | none | b: team_leader_id, stl_id | success, team_leader_id, teamLeaderId, stl_id, stlId, unchanged | 400,401,403,404,500,503 | update users; notifications (L158) |  |
| GET `/api/stl/team/hierarchy` | `stl/team/hierarchy/route.ts:13` | cookie session (`getUser` L19) | server-checked (403 L30) | team/campaign-scoped (`stl_id` L52) | yes | none | — | scope, updated_at | 400,401,403,500,503 | — | **STL Team** |
| PATCH, DELETE `/api/stl/users/:id` | `stl/users/[id]/route.ts:49` | cookie session (`getUser` L14) | server-checked: STL/OM/admin (`verifySTLOrAdmin` L8-32) ✔ | org-only ⚠️: same as `/api/tl/users/:id` (L81-82, L155-159) ✔ | yes | none | b: status, full_name, department, designation | success | 400,401,403,404,500,503 | update users; auth.admin.deleteUser |  |
| POST `/api/stl/users/create` | `stl/users/create/route.ts:8` | cookie session (`getUser` L11) | server-checked (403 L29) | team/campaign-scoped (`reporting_manager_id` L120) | yes | none | b: email, password, full_name, role_id, department, designation | success, user_id, createdUserId, message | 400,401,403,500,503 | update users; insert user_roles; auth.admin user write |  |
| GET `/api/stl/users` | `stl/users/route.ts:8` | cookie session (`getUser` L11) | server-checked (403 L29) | org-only (L52,57) | yes | none | — | users, roles, usersWithRoles, canManage, agentOnly, agentRoleIds | 401,403,500,503 | — |  |

### QA (6)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET `/api/qa/campaigns/:id` | `qa/campaigns/[id]/route.ts:85` | cookie session (`getUser` L94) | server-checked (403 L115) | team/campaign-scoped (`canAccessQaCampaignApis` L5) | yes | page/limit (offset) | — | campaign, campaignWithAllocation, leads, leadsWithRecordings, files, filesWithUrls | 400,401,403,404,500,503 | storage URL (L13) 💰 cpl/revenue/booked | **QA Audit queue** |
| GET `/api/qa/campaigns` | `qa/campaigns/route.ts:11` | cookie session (`getUser` L17) | server-checked (403 L38) | team/campaign-scoped (`canAccessQaCampaignApis` L5) | yes | none | — | date_range, summary, campaigns, pagination | 400,401,403,500,503 | — | **QA Audit** |
| GET `/api/qa/dashboard` | `qa/dashboard/route.ts:25` | cookie session (`getUser` L31) | server-checked (403 L51) | team/campaign-scoped (`assigned_team_leader_id` L65) | yes | none | — | campaigns, summary, campaignsWithLeads | 400,401,403,500,503 | — 💰 cpl/revenue/booked | **QA Home** |
| GET `/api/qa/recordings/:campaignId` | `qa/recordings/[campaignId]/route.ts:57` | cookie session (`getUser` L66) | UI-ONLY CHECK ⚠️: only `getUser` (L66) + org lookup, no role check anywhere in the file (verified) ✔ | org-only ⚠️: any campaign by ID (L95-100), returns signed URLs (1 h) for **every voice recording** + lead email + agent name ✔ | yes | page/limit (offset) | — | campaign, leads, leadsWithRecordings | 400,401,404,500,503 | storage URL (L5) | **QA Audit recording (fix role first)** |
| POST `/api/qa/recordings/export-audit` | `qa/recordings/export-audit/route.ts:10` | cookie session (`getUser` L16) | server-checked (403 L41) | org-only (caller `orgId` passed to data helper, L61,83) | no | none | b: export_kind, recording_count, row_count, campaign_name, campaign_id | success | 400,401,403,500 | audit (L60); file export |  |
| GET `/api/qa/recordings` | `qa/recordings/route.ts:7` | cookie session (`getUser` L10) | UI-ONLY CHECK ⚠️: `getUser` only (L10) ✔ | org-only: lists every campaign in the org via service role (L34-38) ✔ | yes | none | — | campaigns | 400,401,500,503 | — |  |

### QA TL (13)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PATCH `/api/qatl/campaign-tracker/:id/status` | `qatl/campaign-tracker/[id]/status/route.ts:12` | cookie session (`getUser` L21) | server-checked (403 L49) | org-only (L76,87) | yes | none | b: status | campaign, updated | 400,401,403,404,500,503 | update campaigns; audit (L96) |  |
| GET `/api/qatl/campaign-tracker/export` | `qatl/campaign-tracker/export/route.ts:30` | cookie session (`getUser` L36) | server-checked (403 L62) | org-only (caller `orgId` passed to data helper, L76) | yes | none | q: format | — | 400,401,403,500,503 | file export |  |
| GET `/api/qatl/campaign-tracker` | `qatl/campaign-tracker/route.ts:49` | cookie session (`getUser` L55) | server-checked (403 L36) | team/campaign-scoped (`assertQatlAccess` L12) | yes | page/limit (offset) | — | clients, campaigns, summary, filterOptions, date_range, pagination | 400,401,403,500,503 | — |  |
| POST `/api/qatl/campaigns/:id/leads/import` | `qatl/campaigns/[id]/leads/import/route.ts:53` | cookie session (`getUser` L59) | server-checked (403 L91) | team/campaign-scoped (`campaign_assignments` L128) | yes | none | b: leads, file_name | created, updated, total, errors | 400,401,403,404,500,503 | update leads; insert leads; audit (L489) |  |
| PATCH `/api/qatl/campaigns/:id/leads` | `qatl/campaigns/[id]/leads/route.ts:19` | cookie session (`getUser` L28) | server-checked for delivery only: 403 unless QA TL (L371-372); other fields no role gate ⚠️ ✔ | NOT SCOPED ⚠️: qa_tl/admin use service role (L45-48), campaign fetched by ID without org filter (L63-67), no team scope. **QA TL can set delivery_status** (spec: MIS delivers) ✔ | yes | none | — | success | 400,401,403,404,409,500,503 | update leads; audit (L473) | **QA TL edit** |
| GET `/api/qatl/campaigns/:id` | `qatl/campaigns/[id]/route.ts:28` | cookie session (`getUser` L37) | server-checked (403 L66) | team/campaign-scoped (`assigned_team_leader_id` L84) | yes | page/limit (offset) | q: export | campaign, leads, leadsWithRecordings, leads_pagination, files, filesWithUrls | 400,401,403,404,500,503 | audit (L202); storage URL (L145) 💰 cpl/revenue/booked | **QA TL** |
| GET `/api/qatl/campaigns` | `qatl/campaigns/route.ts:9` | cookie session (`getUser` L15) | server-checked (403 L44) | org-only (caller `orgId` passed to data helper, L80) | yes | none | — | date_range, summary, lead_types, campaigns, pagination | 400,401,403,500,503 | — | **QA TL** |
| GET `/api/qatl/dashboard` | `qatl/dashboard/route.ts:21` | cookie session (`getUser` L27) | server-checked (403 L60) | org-only (L72) | yes | none | — | stats, dailyUploads, campaignPerformance, campaignTypeDistribution, agentDistribution | 400,401,403,500,503 | — | **QA TL Home** |
| GET `/api/qatl/export` | `qatl/export/route.ts:28` | cookie session (`getUser` L34) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L6) | org-only (L93) | no | page/limit (offset) | q: type, format, campaignId | — | 200,400,401,500 | audit (L248); file export |  |
| GET `/api/qatl/lead-upload/campaigns` | `qatl/lead-upload/campaigns/route.ts:12` | cookie session (`getUser` L18) | server-checked (403 L44) | org-only (L55) | yes | none | — | campaigns | 400,401,403,500,503 | — |  |
| GET `/api/qatl/leads` | `qatl/leads/route.ts:22` | cookie session (`getUser` L28) | server-checked (403 L57) | team/campaign-scoped (`assigned_team_leader_id` L83) | yes | page/limit (offset) | — | leads, pagination, agents | 400,401,403,500,503 | audit (L194) | **QA TL** |
| GET `/api/qatl/reports/ops-performance/filters` | `qatl/reports/ops-performance/filters/route.ts:10` | cookie session (`getUser` L16) | server-checked (403 L35) ✔ | org-only (same helper as MIS, caller org) ✔ | yes | none | — | — | 400,401,403,500,503 | — |  |
| GET `/api/qatl/reports/ops-performance` | `qatl/reports/ops-performance/route.ts:43` | cookie session (`getUser` L49) | server-checked (403 L68) | team/campaign-scoped (`resolveOpsReportAgentScope` L14) | yes | none | — | date_range | 400,401,403,500,503 | — |  |

### MIS (11)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PATCH `/api/mis/campaign-tracker/:id/status` | `mis/campaign-tracker/[id]/status/route.ts:12` | cookie session (`getUser` L21) | server-checked (403 L49) | org-only (L76,87) | yes | none | b: status | campaign, updated | 400,401,403,404,500,503 | update campaigns; audit (L96) |  |
| GET `/api/mis/campaign-tracker/export` | `mis/campaign-tracker/export/route.ts:30` | cookie session (`getUser` L36) | server-checked (403 L62) | org-only (caller `orgId` passed to data helper, L76) | yes | none | q: format | — | 400,401,403,500,503 | file export |  |
| GET `/api/mis/campaign-tracker` | `mis/campaign-tracker/route.ts:49` | cookie session (`getUser` L55) | server-checked (403 L36) | team/campaign-scoped (`assertMisAccess` L12) | yes | page/limit (offset) | — | clients, campaigns, summary, filterOptions, date_range, pagination | 400,401,403,500,503 | — |  |
| GET `/api/mis/campaigns/:id` | `mis/campaigns/[id]/route.ts:21` | cookie session (`getUser` L30) | server-checked (403 L59) | team/campaign-scoped (`assigned_team_leader_id` L77) | yes | page/limit (offset) | q: export | campaign, campaignWithAllocation, leads, leadsWithRecordings, leads_pagination, files, filesWithUrls | 400,401,403,404,500,503 | audit (L174); storage URL (L124) 💰 cpl/revenue/booked | **MIS Deliver** |
| GET `/api/mis/campaigns` | `mis/campaigns/route.ts:9` | cookie session (`getUser` L15) | server-checked (403 L44) | org-only (caller `orgId` passed to data helper, L76) | yes | none | — | date_range, summary, lead_types, campaigns, pagination | 400,401,403,500,503 | — | **MIS Deliver/Pacing** |
| GET `/api/mis/dashboard` | `mis/dashboard/route.ts:18` | cookie session (`getUser` L24) | server-checked (403 L50) | org-only (L61) | yes | none | — | stats, dailyUploads, campaignPerformance, leadStatus, agentDistribution | 400,401,403,500,503 | — | **MIS Home** |
| GET `/api/mis/export` | `mis/export/route.ts:28` | cookie session (`getUser` L34) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L6) | org-only (L93) | no | page/limit (offset) | q: type, format, campaignId | — | 200,400,401,500 | audit (L248); file export |  |
| GET `/api/mis/lead-upload/campaigns` | `mis/lead-upload/campaigns/route.ts:12` | cookie session (`getUser` L18) | server-checked (403 L44) | org-only (L55) | yes | none | — | campaigns | 400,401,403,500,503 | — |  |
| GET `/api/mis/leads` | `mis/leads/route.ts:18` | cookie session (`getUser` L24) | server-checked (403 L53) | team/campaign-scoped (`campaign_assignments` L128) | yes | page/limit (offset) | — | leads, pagination, agents | 400,401,403,500,503 | audit (L175) | **MIS Deliver list** |
| GET `/api/mis/reports/ops-performance/filters` | `mis/reports/ops-performance/filters/route.ts:10` | cookie session (`getUser` L16) | server-checked (403 L35) ✔ | org-only: `loadOpsReportFilterOptions(admin, orgId)` (L43) ✔ | yes | none | — | — | 400,401,403,500,503 | — |  |
| GET `/api/mis/reports/ops-performance` | `mis/reports/ops-performance/route.ts:43` | cookie session (`getUser` L49) | server-checked (403 L68) | team/campaign-scoped (`resolveOpsReportAgentScope` L14) | yes | none | — | date_range | 400,401,403,500,503 | — |  |

### MIS TL (11)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PATCH `/api/mistl/campaign-tracker/:id/status` | `mistl/campaign-tracker/[id]/status/route.ts:12` | cookie session (`getUser` L21) | server-checked (403 L49) | org-only (L76,87) | yes | none | b: status | campaign, updated | 400,401,403,404,500,503 | update campaigns; audit (L96) |  |
| GET `/api/mistl/campaign-tracker/export` | `mistl/campaign-tracker/export/route.ts:30` | cookie session (`getUser` L36) | server-checked (403 L62) | org-only (caller `orgId` passed to data helper, L76) | yes | none | q: format | — | 400,401,403,500,503 | file export |  |
| GET `/api/mistl/campaign-tracker` | `mistl/campaign-tracker/route.ts:49` | cookie session (`getUser` L55) | server-checked (403 L36) | team/campaign-scoped (`assertMistlAccess` L12) | yes | page/limit (offset) | — | clients, campaigns, summary, filterOptions, date_range, pagination | 400,401,403,500,503 | — |  |
| GET `/api/mistl/campaigns/:id` | `mistl/campaigns/[id]/route.ts:21` | cookie session (`getUser` L30) | server-checked (403 L59) | team/campaign-scoped (`assigned_team_leader_id` L77) | yes | page/limit (offset) | q: export | campaign, campaignWithAllocation, leads, leadsWithRecordings, leads_pagination, files, filesWithUrls | 400,401,403,404,500,503 | audit (L174); storage URL (L124) 💰 cpl/revenue/booked | **MIS TL** |
| GET `/api/mistl/campaigns` | `mistl/campaigns/route.ts:9` | cookie session (`getUser` L15) | server-checked (403 L44) | org-only (caller `orgId` passed to data helper, L76) | yes | none | — | date_range, summary, lead_types, campaigns, pagination | 400,401,403,500,503 | — | **MIS TL** |
| GET `/api/mistl/dashboard` | `mistl/dashboard/route.ts:18` | cookie session (`getUser` L24) | server-checked (403 L50) | org-only (L61) | yes | none | — | stats, dailyUploads, campaignPerformance, leadStatus, agentDistribution | 400,401,403,500,503 | — | **MIS TL Home** |
| GET `/api/mistl/export` | `mistl/export/route.ts:28` | cookie session (`getUser` L34) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L6) | org-only (L93) | no | page/limit (offset) | q: type, format, campaignId | — | 200,400,401,500 | audit (L248); file export |  |
| GET `/api/mistl/lead-upload/campaigns` | `mistl/lead-upload/campaigns/route.ts:12` | cookie session (`getUser` L18) | server-checked (403 L44) | org-only (L55) | yes | none | — | campaigns | 400,401,403,500,503 | — |  |
| GET `/api/mistl/leads` | `mistl/leads/route.ts:18` | cookie session (`getUser` L24) | server-checked (403 L53) | team/campaign-scoped (`campaign_assignments` L128) | yes | page/limit (offset) | — | leads, pagination, agents | 400,401,403,500,503 | audit (L176) | **MIS TL** |
| GET `/api/mistl/reports/ops-performance/filters` | `mistl/reports/ops-performance/filters/route.ts:10` | cookie session (`getUser` L16) | server-checked (403 L35) ✔ | org-only (same helper as MIS, caller org) ✔ | yes | none | — | — | 400,401,403,500,503 | — |  |
| GET `/api/mistl/reports/ops-performance` | `mistl/reports/ops-performance/route.ts:43` | cookie session (`getUser` L49) | server-checked (403 L68) | team/campaign-scoped (`resolveOpsReportAgentScope` L14) | yes | none | — | date_range | 400,401,403,500,503 | — |  |

### Command Center (client_viewer + internal command roles) (31)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/command/alerts/:id/acknowledge` | `command/alerts/[id]/acknowledge/route.ts:8` | cookie session (`getUser` L16) | server-checked (403 L22) | RLS only (user client) | no | none | — | alert | 400,401,403 | — |  |
| POST `/api/command/alerts/:id/resolve` | `command/alerts/[id]/resolve/route.ts:8` | cookie session (`getUser` L14) | server-checked (403 L21) | RLS only (user client) | no | none | b: resolution_note, resolution_category | alert | 401,403,500 | — |  |
| GET `/api/command/alerts` | `command/alerts/route.ts:15` | cookie session (`getUser` L19) | server-checked (403 L24) | client-scoped for client_viewer (L11,23); others RLS | no | cursor? | — | alerts, nextCursor, hasMore | 401,403,500 | — |  |
| GET `/api/command/campaigns/:id/analytics` | `command/campaigns/[id]/analytics/route.ts:128` | cookie session (`getUser` L136) | server-checked (403 L141,149) | client-scoped for client_viewer (L6,7); others RLS | no | none | — | metrics, leads, trends, history, alerts | 401,403,500 | — |  |
| POST, PATCH, DELETE `/api/command/campaigns/:id/feed/:postId/reactions` | `command/campaigns/[id]/feed/[postId]/reactions/route.ts:14` | cookie session via `authorizeCampaignFeed` (L20) | server-checked (403 L208) | org-only (caller `orgId` passed to data helper, L79,91) | no | none | q: reply_id · b: emoji, reply_id, pinned | toggled, emoji, id, success, pinned | 400,403,404,500 | insert campaign_feed_reactions; update campaign_feed; update campaign_feed_replies; notifications (L107) |  |
| GET, POST `/api/command/campaigns/:id/feed/:postId/replies` | `command/campaigns/[id]/feed/[postId]/replies/route.ts:34` | cookie session via `authorizeCampaignFeed` (L40) | server-checked (`authorizeCampaignFeed` L40) | org-only (caller `orgId` passed to data helper, L83,100) | no | none | b: content, attachments | replies, id, created_at | 201,400,404,500 | insert campaign_feed_replies; notifications (L125) |  |
| PATCH, DELETE `/api/command/campaigns/:id/feed/:postId` | `command/campaigns/[id]/feed/[postId]/route.ts:18` | cookie session via `authorizeCampaignFeed` (L24) | server-checked (403 L40,103) | org-only (L119) | yes | none | b: content, post_type | success | 403,404,500 | update campaign_feed |  |
| GET `/api/command/campaigns/:id/feed/activity` | `command/campaigns/[id]/feed/activity/route.ts:12` | cookie session via `authorizeCampaignFeed` (L18) | server-checked (`authorizeCampaignFeed` L18) | client-scoped for client_viewer (L45); others RLS | yes | none | q: post_id, limit | activity | 500 | — |  |
| POST `/api/command/campaigns/:id/feed/attachments/presign` | `command/campaigns/[id]/feed/attachments/presign/route.ts:12` | cookie session via `authorizeCampaignFeed` (L18) | server-checked (`authorizeCampaignFeed` L18) ✔ | campaign-scoped: `authorizeCampaignFeed` (L18) checks feed access, 403 (lib `campaign-feed-auth.ts:38`) ✔ | yes | none | b: files | urls, results, errors, undefined | 400,500,503 | storage URL (L47) |  |
| GET `/api/command/campaigns/:id/feed/leads/search` | `command/campaigns/[id]/feed/leads/search/route.ts:15` | cookie session via `authorizeCampaignFeed` (L21) | server-checked (`authorizeCampaignFeed` L21) | org-only (L36) | no | none | q: q, limit, exclude_ids | leads | 500 | — |  |
| GET `/api/command/campaigns/:id/feed/members` | `command/campaigns/[id]/feed/members/route.ts:7` | cookie session via `authorizeCampaignFeed` (L13) | server-checked (`authorizeCampaignFeed` L13) | org-only (caller `orgId` passed to data helper, L24) | no | none | — | members | 500 | — |  |
| GET, POST `/api/command/campaigns/:id/feed` | `command/campaigns/[id]/feed/route.ts:23` | cookie session (`getUser` L166) | server-checked (`authorizeCampaignFeed` L29) | client-scoped for client_viewer (L159); others RLS | no | cursor? | q: limit, cursor, search, user_id, date_from, date_to, post_type · b: content, post_type, attachments, mentions, lead_refs | posts, nextCursor, hasMore, id, created_at | 201,400,500 | insert campaign_feed; email (L180) |  |
| GET, POST `/api/command/campaigns/:id/feed/unread` | `command/campaigns/[id]/feed/unread/route.ts:10` | cookie session via `authorizeCampaignFeed` (L16) | server-checked (`authorizeCampaignFeed` L16) | org-only (caller `orgId` passed to data helper, L22,45) | no | none | — | count, success | 500 | — |  |
| POST `/api/command/campaigns/:id/files/presign` | `command/campaigns/[id]/files/presign/route.ts:15` | cookie session (`getUser` L21) | server-checked (403 L28) | client-scoped for client_viewer (L27); others org-only | yes | none | b: files | urls, results, errors, undefined | 400,401,403,404,500,503 | storage URL (L63) |  |
| POST `/api/command/campaigns/:id/files/register` | `command/campaigns/[id]/files/register/route.ts:9` | cookie session (`getUser` L15) | server-checked (403 L22) | client-scoped for client_viewer (L21); others org-only | yes | none | b: files | uploaded, errors, undefined | 400,401,403,404,500,503 | insert campaign_files |  |
| POST `/api/command/campaigns/:id/files` | `command/campaigns/[id]/files/route.ts:20` | cookie session (`getUser` L29) | server-checked (403 L38) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("created_by", user.id)` L61) | yes | none | — | uploaded, errors, undefined | 400,401,403,404,500,503 | insert campaign_files; storage URL (L93) |  |
| GET `/api/command/campaigns/:id/history` | `command/campaigns/[id]/history/route.ts:12` | cookie session (`getUser` L20) | server-checked (403 L25,32) | client-scoped for client_viewer (L6,7); others RLS | no | none | q: limit | history | 401,403,500 | — |  |
| GET `/api/command/campaigns/:id/performance-report` | `command/campaigns/[id]/performance-report/route.ts:85` | cookie session (`getUser` L95) | server-checked (403 L108,129,136) | org-only (L128) | yes | none | — | report, message | 200,400,401,403,404,500,503 | — | **CL More→Reports** |
| GET `/api/command/campaigns/:id/qa` | `command/campaigns/[id]/qa/route.ts:49` | cookie session (`getUser` L57) | server-checked (403 L62,70) | client-scoped for client_viewer (L7,8); others RLS | no | page/limit (offset) | — | rangeStart, rangeEnd | 401,403,500 | — |  |
| GET `/api/command/campaigns/:id/reps` | `command/campaigns/[id]/reps/route.ts:23` | cookie session (`getUser` L31) | server-checked (403 L36) | client-scoped for client_viewer (L6,7); others RLS | no | none | — | reps | 401,403,404,500 | — |  |
| GET, PATCH `/api/command/campaigns/:id` | `command/campaigns/[id]/route.ts:35` | cookie session (`getUser` L41,132) | server-checked: command roles or client_viewer, 403 (L46) ✔ | client-scoped for client_viewer (`applyClientViewerCampaignListScope`), but `select("*")` on campaigns (L51-52) + `campaign_metrics.total_campaign_spend` (L58) → client receives **`cpl`, `revenue`, `booked`, spend** ⚠️ money leak ✔ | yes | none | b: campaign_questions, client_id, metrics, metric_date, total_leads_delivered, channel_split, deficit_leads, lead_increment, lead_replace, total_campaign_spend, sponsor_name, total_leads_allocated, daily_reporting, leads | campaign, enrichedCampaign | 400,401,403,404,500,503 | update campaigns; insert leads; audit (L283); storage URL (L102) 💰 revenue/total_campaign_spend/cpl | **CL Campaign** |
| GET, POST `/api/command/campaigns` | `command/campaigns/route.ts:59` | cookie session (`getUser` L63,400) | server-checked: 403 (L68) ✔ | client-scoped (L94-113, L329) but rows are spread with `...c` (L239) so client_viewer receives **`cpl`, `revenue`, `total_campaign_spend`** (selected L124-129) ⚠️ money leak ✔ | yes | page/limit (offset) | b: client_id, client_name, campaign_id, name, description, industry, geography, revenue_size, start_date, end_date, status, lead_type, campaign_type, cpl, revenue, total_allocation | campaigns, total, summary, emptySummary, truncated, limit, pagination, tableRows, lead_disposition_counts, total_leads, unclassified_leads, nextCursor, hasMore, items | 201,400,401,403,500,503 | insert campaigns; insert leads; notifications (L614); audit (L641); email (L579) 💰 revenue/cpl/total_campaign_spend | **CL Campaigns** |
| POST `/api/command/lead-dispositions/import` | `command/lead-dispositions/import/route.ts:27` | cookie session via a client-specific viewer guard (L30) | server-checked (client-specific viewer guard L30) | client-scoped for client_viewer (L4,30); others org-only | yes | none | b: rows | updated, not_found, warnings, notFound | 400,500,503 | update leads |  |
| PATCH `/api/command/leads/:id/client-disposition` | `command/leads/[id]/client-disposition/route.ts:17` | cookie session (`getUser` L23) | server-checked: client_viewer only, 403 (L27-28) ✔ | client-scoped: lead must be in the viewer's campaigns (L47-61). Writes `client_disposition`, `client_disposition_at`, `client_disposition_by`, which **no repo migration creates** ✔ | yes | none | b: client_disposition | client_disposition, value | 400,401,403,404,500,503 | update leads | **CL (one client's values only)** |
| GET `/api/command/leads/:id/consent-pdf` | `command/leads/[id]/consent-pdf/route.ts:54` | cookie session (`getUser` L62) | server-checked (403 L67) | client-scoped for client_viewer (L11,12); others RLS | no | none | — | — | 200,401,403,404,500 | file export |  |
| GET `/api/command/leads/:id/history` | `command/leads/[id]/history/route.ts:12` | cookie session (`getUser` L20) | server-checked (403 L25,33) | client-scoped for client_viewer (L6,24); others RLS | no | cursor? | — | history, nextCursor, hasMore | 401,403,500 | — |  |
| GET `/api/command/leads/:id/lho` | `command/leads/[id]/lho/route.ts:20` | cookie session (`getUser` L36) | server-checked (403 L43) | client-scoped for client_viewer (L7,8); others org-only | yes | none | — | files | 400,401,403,404,500,503 | — | **CL Lead record** |
| GET `/api/command/leads/:id` | `command/leads/[id]/route.ts:12` | cookie session (`getUser` L18) | server-checked: command roles or client_viewer, 403 (L22-23) ✔ | NOT SCOPED ⚠️ for clients: client scope applied (L33-35) but **no `delivery_status = delivered` check** and `select("*")` (L28) returns every lead column (QA comments, qa_name, notes, agent ids) → fails spec test 2 / hard rule 2 ✔ | no | none | — | lead | 401,403,404 | — | **CL Lead record** |
| PATCH `/api/command/leads/:id/status` | `command/leads/[id]/status/route.ts:15` | cookie session (`getUser` L21) | server-checked: command roles, 403 (L27-29) ✔ | RLS: lead read through user client, then `cmd_process_lead_status_change` RPC (SECURITY DEFINER) ✔ | no | none | b: status, reason, dq_override | success, alertsCreated | 400,401,403,422 | — |  |
| GET `/api/command/leads` | `command/leads/route.ts:274` | cookie session (`getUser` L278) | server-checked: 403 (L282) ✔ | client-scoped (L351, L459-460), but returns `*` rows (L223) + assigned agent/TL names (`attachAssignedUsers` L497/655) + CSV export (`format=csv` L306) to client_viewer; `allLeadsView` clients see non-delivered leads (L321-322, L460) ⚠️ ✔ | no | page/limit (offset) | — | leads, total, limit, offset, undefined, nextCursor, hasMore, fields, withVoice, all_leads_view, allLeadsView, page, totalPages | 401,403,500 | file export | **CL Leads** |
| GET `/api/command/overview` | `command/overview/route.ts:49` | cookie session (`getUser` L53) | server-checked (403 L58) | client-scoped for client_viewer (L6,7); others org-only | no | none | q: campaign_id | campaigns, selectedCampaignId, campaignRows, kpis | 401,403,500 | — 💰 total_campaign_spend | **CL Home** |

### Leads (shared) (6)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET `/api/leads/:id/activity-log` | `leads/[id]/activity-log/route.ts:27` | cookie session (`getUser` L33) | server-checked (403 L38) ✔ | org-only: `leadOrg !== orgId` → 404 (L57) ✔ | yes | none | q: limit | entries | 401,403,404,500 | — | **internal Lead record (history)** |
| POST `/api/leads/:id/soft-delete` | `leads/[id]/soft-delete/route.ts:12` | cookie session (`getUser` L21) | server-checked (403 L31) | team/campaign-scoped (`assigned_team_leader_id` L64) | yes | none | — | success | 400,401,403,404,500,503 | update leads |  |
| POST `/api/leads/trash/remove` | `leads/trash/remove/route.ts:13` | cookie session via `authorizeTrashAccess` (L15) | server-checked (`authorizeTrashAccess` L15) | org-only (caller `orgId` passed to data helper, L38) | no | none | — | success, removed | 400,404,500 | audit (L37) |  |
| POST `/api/leads/trash/restore` | `leads/trash/restore/route.ts:10` | cookie session via `authorizeTrashAccess` (L12) | server-checked (`authorizeTrashAccess` L12) | org-only (caller `orgId` passed to data helper, L35) | no | none | — | success, restored | 400,404,500 | audit (L34) |  |
| GET `/api/leads/trash` | `leads/trash/route.ts:52` | cookie session via `authorizeTrashAccess` (L54) | server-checked (`authorizeTrashAccess` L54) | org-only (L32,73) | no | page/limit (offset) | — | items, pagination, campaigns, filterCampaigns | 500 | — |  |
| POST `/api/leads/voice-recordings` | `leads/voice-recordings/route.ts:19` | cookie session (`getUser` L25) | server-checked: role-derived filter, no 403 (`from("user_roles")` L60) | org-only (L74) | yes | none | b: leadIds | recordings | 400,401,500 | storage URL (L16) |  |

### Notifications (4)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| PATCH `/api/notifications/:id` | `notifications/[id]/route.ts:6` | cookie session (`getUser` L15) | n/a: any signed-in user (own data) | scoped to caller (`.eq("receiver_id", user.id)` L25) | no | none | — | success | 401,500 | update notifications | **ALL** |
| POST `/api/notifications/read-all` | `notifications/read-all/route.ts:6` | cookie session (`getUser` L12) | n/a: any signed-in user (own data) | scoped to caller (`.eq("receiver_id", user.id)` L21) | no | none | — | success | 401,500 | update notifications | **ALL** |
| GET `/api/notifications` | `notifications/route.ts:6` | cookie session (`getUser` L12) | n/a: any signed-in user (own data) | scoped to caller (`.eq("receiver_id", user.id)` L27) | no | page/limit (offset) | q: limit, offset | notifications, unread_count | 401,500 | — | **ALL** |
| GET `/api/notifications/unread-count` | `notifications/unread-count/route.ts:7` | cookie session (`getUser` L13) | n/a: any signed-in user (own data) | scoped to caller (`.eq("receiver_id", user.id)` L22) | no | none | — | unread_count | 401,500 | — | **ALL** |

### Announcements (11)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/announcements/:id/acknowledge` | `announcements/[id]/acknowledge/route.ts:7` | cookie session (`getUser` L16) | n/a: any signed-in user (own data) | scoped to caller (`.eq("user_id", user.id)` L30) | no | none | — | ok | 400,401,404,500 | update announcement_recipients | **AG,ALL** |
| POST `/api/announcements/:id/dismiss` | `announcements/[id]/dismiss/route.ts:11` | cookie session (`getUser` L20) | n/a: any signed-in user (own data) | scoped to caller (`.eq("user_id", user.id)` L34) | no | none | — | ok | 400,401,404,500 | update announcement_recipients | **ALL** |
| POST `/api/announcements/:id/read` | `announcements/[id]/read/route.ts:6` | cookie session (`getUser` L15) | n/a: any signed-in user (own data) | scoped to caller (`.eq("user_id", user.id)` L30) | no | none | — | ok | 400,401,404,500 | update announcement_recipients | **ALL** |
| GET `/api/announcements/:id/stats` | `announcements/[id]/stats/route.ts:13` | cookie session (`getUser` L22) | server-checked (403 L73) | scoped to caller (ownership check L72) | yes | page/limit (offset) | — | announcement, targets, recipient_count, total, read_count, ack_count, recipients, pagination, poll | 400,401,403,404,500,503 | — |  |
| POST `/api/announcements/:id/vote` | `announcements/[id]/vote/route.ts:8` | cookie session (`getUser` L17) | server-checked (403 L73) ✔ | RLS: poll read and vote insert run as the user (L33-37, L55); 403 if voting closed (L73) ✔ | yes | none | b: option_id | ok, results | 400,401,403,404,409,500 | insert poll_votes |  |
| GET `/api/announcements/audience-preview` | `announcements/audience-preview/route.ts:17` | cookie session (`getUser` L23) | server-checked (403 L65) ✔ | org-only: rules and preview use caller org (L62-68); 403 for disallowed target (L65) ✔ | yes | none | — | — | 400,401,403,500,503 | — | **TL,MG** |
| GET `/api/announcements/options` | `announcements/options/route.ts:19` | cookie session (`getUser` L25) | server-checked (403 L48) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("team_leader_id", user.id)` L66) | yes | none | q: target_role | campaigns, users | 400,401,403,500,503 | — | **TL,MG** |
| GET `/api/announcements/pending` | `announcements/pending/route.ts:16` | cookie session (`getUser` L22) | n/a: any signed-in user (own data) | scoped to caller (`.eq("user_id", user.id)` L32) | yes | none | — | alerts, pending_poll_count, pendingPollCount, unread_count, unread | 401,500 | — | **ALL** |
| GET `/api/announcements/permissions` | `announcements/permissions/route.ts:10` | cookie session (`getUser` L16) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L4) ✔ | org-only: `fetchPermissionRulesForSender(admin, orgId, …)` (L37) ✔ | yes | none | — | can_send, rules | 401,500 | — | **TL,MG** |
| GET, POST `/api/announcements` | `announcements/route.ts:45` | cookie session (`getUser` L51,199) | server-checked (403 L293) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("user_id", user.id)` L67) | yes | page/limit (offset) | b: type, title, message, targeting, poll | announcements, counts, pagination, id, announcementId, recipient_count | 201,400,401,403,500,503 | insert announcements; insert announcement_targets; audit (L385) | **TL,MG (broadcast)** |
| GET `/api/announcements/sent` | `announcements/sent/route.ts:39` | cookie session (`getUser` L45) | server-checked: role-derived filter, no 403 (`fetchUserRoleNames` L4) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("created_by", user.id)` L81) | yes | page/limit (offset) | — | announcements, pagination | 400,401,500,503 | — |  |

### Chat (7)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST `/api/chat/admin/client-contacts` | `chat/admin/client-contacts/route.ts:13` | cookie session (`getUser` L19) | server-checked (403 L41) | org-only (L66) | yes | none | — | ok, clientId, linked | 400,401,403,404,500,503 | upsert client_contacts |  |
| POST `/api/chat/admin/lead-contacts` | `chat/admin/lead-contacts/route.ts:13` | cookie session (`getUser` L19) | server-checked (403 L41) | org-only (L66) | yes | none | — | ok, leadId, linked | 400,401,403,404,500,503 | upsert lead_contacts |  |
| GET `/api/chat/campaigns` | `chat/campaigns/route.ts:23` | cookie session (`getUser` L29) | server-checked: role-derived filter, no 403 (`from("user_roles")` L52) | client-scoped for client_viewer (L4,5); others org-only | no | none | — | clients | 400,401,500 | — |  |
| GET, POST `/api/chat/conversations/:leadId/messages` | `chat/conversations/[leadId]/messages/route.ts:43` | cookie session (`getUser` L13) | server-checked (403 L37) | org-only (L36) | yes | none | b: body | messages, message | 400,401,403,404,500,503 | insert messages |  |
| GET `/api/chat/conversations` | `chat/conversations/route.ts:4` | none: 410 Gone stub | n/a (stub returns 410) ✔ | n/a ✔ · deprecated, `route.ts:4-11` | no | none | — | — | 410 | — |  |
| GET `/api/chat/thread` | `chat/thread/route.ts:26` | cookie session via `getChatAuth` (L35) | server-checked (403 L73) | org-only (L72) | yes | none | q: campaignId | thread, currentAgentName | 400,403,404,500 | insert chat_threads | **CL Support / ask question** |
| GET, POST `/api/chat/threads/:threadId/messages` | `chat/threads/[threadId]/messages/route.ts:13` | cookie session via `assertThreadAccess` (L17) | server-checked (`assertThreadAccess` L17) ✔ | client/thread-scoped: `assertThreadAccess` (L17, L57; lib `chat/thread-access.ts:72`) ✔ | yes | none | b: body | messages, message, whatsappChannel | 400,500,502,503 | insert messages; update chat_threads | **CL Support, MIS Client tab** |

### Cron (3)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET, POST `/api/cron/campaign-pacing` | `cron/campaign-pacing/route.ts:66` | CRON_SECRET Bearer/x-cron-secret (L15) | n/a (cron) | n/a (system job) | yes | page/limit (offset) | — | ok, today, campaigns, cycles_created, created, reminders_sent, reminded, failures | 401,500,503 | — |  |
| GET, POST `/api/cron/expire-devices` | `cron/expire-devices/route.ts:28` | CRON_SECRET Bearer/x-cron-secret (L8) | n/a (cron) | n/a (system job) | yes | none | — | ok, expired | 401,500,503 | — |  |
| GET, POST `/api/cron/simplified-sheet-sync` | `cron/simplified-sheet-sync/route.ts:82` | CRON_SECRET Bearer/x-cron-secret (L14) | n/a (cron) | n/a (system job) | yes | none | — | ok, synced, results | 401,500,503 | update simplified_ad_sources |  |

### Webhooks (1)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| POST, GET `/api/webhooks/msg91/whatsapp` | `webhooks/msg91/whatsapp/route.ts:12` | webhook secret (`WHATSAPP_MSG91_WEBHOOK_SECRET`) | n/a ✔ | n/a ✔ | yes | none | — | ok, skipped, threadId, messageId, hint | 400,401,500,503 | — |  |

### Other shared (3)

| Endpoint | File | Auth | Roles enforced | Scope | Svc role | Paging | Request (query · body) | Response keys | Errors | Side effects | Mobile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GET `/api/clients` | `clients/route.ts:7` | cookie session (`getUser` L13) | server-checked (403 L28) | org-only (L48) | yes | none | — | clients | 401,403,500,503 | — |  |
| GET `/api/dashboard/search` | `dashboard/search/route.ts:39` | cookie session (`getUser` L45) | server-checked (403 L55) | client-scoped for client_viewer (L9,52); others org-only | yes | none | q: q, category | results | 400,401,403,500,503 | — |  |
| GET `/api/search` | `search/route.ts:46` | cookie session (`getUser` L15) | server-checked: role-derived filter, no 403 (`from("user_roles")` L33) | org-only, narrowed to caller/assignment for some roles or filters (`.eq("agent_id", user!.id)` L88) | yes | none | q: q, category | results | 400,401,500,503 | — | **internal search** |

### Out of mobile scope: Sales (31)

| Endpoint | File | Auth | Roles enforced | Scope | Service role |
|---|---|---|---|---|---|
| GET, POST `/api/sales/accounts/:id/activities` | `sales/accounts/[id]/activities/route.ts:37` | cookie session (`getUser` L9) | server-checked (403 L21) _(auto)_ | org-only (L32) _(auto)_ | yes |
| GET `/api/sales/accounts/:id/deals` | `sales/accounts/[id]/deals/route.ts:21` | cookie session (`getUser` L9) | server-checked (403 L17) _(auto)_ | scoped to caller (`.eq("owner_id", user.id)` L38) _(auto)_ | yes |
| GET `/api/sales/accounts/:id/leads` | `sales/accounts/[id]/leads/route.ts:26` | cookie session (`getUser` L9) | server-checked (403 L21) _(auto)_ | org-only (L40) _(auto)_ | yes |
| GET, PATCH `/api/sales/accounts/:id` | `sales/accounts/[id]/route.ts:26` | cookie session (`getUser` L9) | server-checked (403 L21) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("owner_id", user.id)` L38) _(auto)_ | yes |
| GET, POST `/api/sales/accounts` | `sales/accounts/route.ts:39` | cookie session (`getUser` L12) | server-checked (403 L33) _(auto)_ | scoped to caller (`.eq("owner_id", user!.id)` L60) _(auto)_ | yes |
| PATCH, DELETE `/api/sales/activities/:id` | `sales/activities/[id]/route.ts:39` | cookie session (`getUser` L12) | server-checked (403 L33,68,125) _(auto)_ | NOT SCOPED ⚠️ (service-role, ID from URL, no org/owner filter found) _(auto)_ | yes |
| GET, POST `/api/sales/activities` | `sales/activities/route.ts:39` | cookie session (`getUser` L12) | server-checked (403 L33) _(auto)_ | scoped to caller (`.eq("owner_id", user!.id)` L62) _(auto)_ | yes |
| POST `/api/sales/campaigns/:id/leads/import` | `sales/campaigns/[id]/leads/import/route.ts:60` | cookie session (`getUser` L66) | server-checked (403 L98) _(auto)_ | team/campaign-scoped (`campaign_assignments` L135) _(auto)_ | yes |
| PATCH `/api/sales/campaigns/:id/leads` | `sales/campaigns/[id]/leads/route.ts:26` | cookie session (`getUser` L35) | server-checked (403 L55,383) _(auto)_ | org-only (caller `orgId` passed to data helper, L485,508) _(auto)_ | yes |
| GET `/api/sales/campaigns/:id` | `sales/campaigns/[id]/route.ts:28` | cookie session (`getUser` L37) | server-checked (403 L63) _(auto)_ | team/campaign-scoped (`assigned_team_leader_id` L81) _(auto)_ | yes |
| GET `/api/sales/campaigns` | `sales/campaigns/route.ts:9` | cookie session (`getUser` L15) | server-checked (403 L41) _(auto)_ | org-only (caller `orgId` passed to data helper, L73) _(auto)_ | yes |
| PATCH, DELETE `/api/sales/clients/:id` | `sales/clients/[id]/route.ts:76` | cookie session (`getUser` L13) | server-checked (403 L39) _(auto)_ | org-only (L150,190) _(auto)_ | yes |
| GET, POST `/api/sales/clients` | `sales/clients/route.ts:54` | cookie session (`getUser` L13) | server-checked (403 L48) _(auto)_ | client-scoped for client_viewer (L45); others org-only _(auto)_ | yes |
| PATCH, DELETE `/api/sales/contacts/:id` | `sales/contacts/[id]/route.ts:39` | cookie session (`getUser` L12) | server-checked (403 L33) _(auto)_ | scoped to caller (`.eq("owner_id", user!.id)` L100) _(auto)_ | yes |
| GET, POST `/api/sales/contacts` | `sales/contacts/route.ts:39` | cookie session (`getUser` L12) | server-checked (403 L33) _(auto)_ | scoped to caller (`.eq("owner_id", user!.id)` L60) _(auto)_ | yes |
| GET `/api/sales/dashboard` | `sales/dashboard/route.ts:103` | cookie session (`getUser` L69) | server-checked (403 L97) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_to", userId)` L148) _(auto)_ | yes |
| GET `/api/sales/deal-lead-options` | `sales/deal-lead-options/route.ts:42` | cookie session (`getUser` L13) | server-checked (403 L36) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("owner_id", user!.id)` L90) _(auto)_ | yes |
| GET `/api/sales/deal-owners` | `sales/deal-owners/route.ts:48` | cookie session (`getUser` L19) | server-checked (403 L42) _(auto)_ | org-only (L59,85) _(auto)_ | yes |
| PATCH, DELETE `/api/sales/deals/:id` | `sales/deals/[id]/route.ts:46` | cookie session (`getUser` L13) | server-checked (403 L34) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("owner_id", user!.id)` L146) _(auto)_ | yes |
| GET, POST `/api/sales/deals` | `sales/deals/route.ts:46` | cookie session (`getUser` L13) | server-checked (403 L34) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("owner_id", user!.id)` L68) _(auto)_ | yes |
| GET, POST `/api/sales/leads/:id/activities` | `sales/leads/[id]/activities/route.ts:49` | cookie session (`getUser` L13) | server-checked (403 L43) _(auto)_ | org-only (caller `orgId` passed to data helper, L46,56) _(auto)_ | yes |
| GET, POST `/api/sales/leads/:id/attachments` | `sales/leads/[id]/attachments/route.ts:52` | cookie session (`getUser` L16) | server-checked (403 L46) _(auto)_ | org-only (L80) _(auto)_ | yes |
| POST `/api/sales/leads/:id/convert` | `sales/leads/[id]/convert/route.ts:51` | cookie session (`getUser` L13) | server-checked (403 L45) _(auto)_ | team/campaign-scoped (`assigned_team_leader_id` L255) _(auto)_ | yes |
| GET `/api/sales/leads/:id/deals` | `sales/leads/[id]/deals/route.ts:49` | cookie session (`getUser` L13) | server-checked (403 L43) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("owner_id", user.id)` L86) _(auto)_ | yes |
| GET, PATCH `/api/sales/leads/:id` | `sales/leads/[id]/route.ts:65` | cookie session (`getUser` L29) | server-checked (403 L59) _(auto)_ | org-only (L286,297) _(auto)_ | yes |
| GET, POST `/api/sales/leads/:id/tickets` | `sales/leads/[id]/tickets/route.ts:49` | cookie session (`getUser` L13) | server-checked (403 L43) _(auto)_ | org-only (L77) _(auto)_ | yes |
| GET, POST `/api/sales/leads` | `sales/leads/route.ts:56` | cookie session (`getUser` L20) | server-checked (403 L50) _(auto)_ | org-only (L73,140) _(auto)_ | yes |
| GET `/api/sales/manager-dashboard` | `sales/manager-dashboard/route.ts:139` | cookie session (`getUser` L57) | server-checked (403 L74) _(auto)_ | org-only (L100,124) _(auto)_ | yes |
| GET `/api/sales/search` | `sales/search/route.ts:55` | cookie session (`getUser` L14) | server-checked (403 L46) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("owner_id", user!.id)` L150) _(auto)_ | yes |
| PATCH, DELETE `/api/sales/tasks/:id` | `sales/tasks/[id]/route.ts:50` | cookie session (`getUser` L12) | server-checked (403 L44,82,157) _(auto)_ | org-only (L71,106) _(auto)_ | yes |
| GET, POST `/api/sales/tasks` | `sales/tasks/route.ts:51` | cookie session (`getUser` L13) | server-checked (403 L45) _(auto)_ | org-only, narrowed to caller/assignment for some roles or filters (`.eq("assigned_to", user!.id)` L75) _(auto)_ | yes |

### Out of mobile scope: Marketing / SM agent / DC / EMM (31)

| Endpoint | File | Auth | Roles enforced | Scope | Service role |
|---|---|---|---|---|---|
| GET `/api/dc/campagins/dashboard` | `dc/campagins/dashboard/route.ts:76` | cookie session (`getUser` L79) | server-checked (403 L91) _(auto)_ | org-only (L17,99) _(auto)_ | yes |
| GET `/api/dc/campagins` | `dc/campagins/route.ts:57` | cookie session (`getUser` L60) | server-checked (403 L68) _(auto)_ | org-only (L14,32) _(auto)_ | yes |
| POST `/api/dc/campaigns/:id/files/presign` | `dc/campaigns/[id]/files/presign/route.ts:29` | cookie session (`getUser` L35) | server-checked (403 L43) _(auto)_ | org-only (L18,50) _(auto)_ | yes |
| POST `/api/dc/campaigns/:id/files/register` | `dc/campaigns/[id]/files/register/route.ts:23` | cookie session (`getUser` L29) | server-checked (403 L37) _(auto)_ | org-only (L12,44) _(auto)_ | yes |
| GET `/api/dc/campaigns/:id` | `dc/campaigns/[id]/route.ts:45` | cookie session (`getUser` L51) | server-checked (403 L59) _(auto)_ | org-only (L34,76) _(auto)_ | yes |
| POST `/api/dc/campaigns/create` | `dc/campaigns/create/route.ts:38` | cookie session (`getUser` L41) | server-checked (403 L53) _(auto)_ | team/campaign-scoped (`assigned_team_leader_id` L78) _(auto)_ | yes |
| GET `/api/dc/campaigns/dashboard` | `dc/campaigns/dashboard/route.ts:82` | cookie session (`getUser` L85) | server-checked (403 L97) _(auto)_ | org-only (L17,105) _(auto)_ | yes |
| GET `/api/dc/campaigns` | `dc/campaigns/route.ts:59` | cookie session (`getUser` L62) | server-checked (403 L70) _(auto)_ | org-only (L16,34) _(auto)_ | yes |
| GET `/api/dc/leads/:id/lho` | `dc/leads/[id]/lho/route.ts:15` | cookie session (`getUser` L29) | server-checked (403 L46) _(auto)_ | org-only (L63) _(auto)_ | yes |
| GET `/api/dc/leads/:id` | `dc/leads/[id]/route.ts:8` | cookie session (`getUser` L17) | server-checked (403 L34) _(auto)_ | org-only (L56) _(auto)_ | yes |
| GET, POST `/api/emm/campaigns/:id/assign` | `emm/campaigns/[id]/assign/route.ts:99` | cookie session (`getUser` L38) | server-checked (403 L60) _(auto)_ | team/campaign-scoped (`campaign_assignments` L17) _(auto)_ | yes |
| DELETE, PATCH `/api/marketing/ad-sources/:id` | `marketing/ad-sources/[id]/route.ts:6` | cookie session (`getUser` L16,45) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| GET, POST `/api/marketing/ad-sources` | `marketing/ad-sources/route.ts:16` | cookie session (`getUser` L22,50) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | org-only (caller `orgId` passed to data helper, L75) _(auto)_ | no |
| POST `/api/marketing/ad-sources/sync` | `marketing/ad-sources/sync/route.ts:15` | cookie session (`getUser` L21) | server-checked (403 L33) _(auto)_ | org-only (L55,90) _(auto)_ | yes |
| GET `/api/marketing/campaigns/:id/leads/export` | `marketing/campaigns/[id]/leads/export/route.ts:8` | cookie session (`getUser` L18) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| POST `/api/marketing/campaigns/:id/leads/import` | `marketing/campaigns/[id]/leads/import/route.ts:7` | cookie session (`getUser` L17) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | org-only (caller `orgId` passed to data helper, L38) _(auto)_ | no |
| GET, POST `/api/marketing/campaigns/:id/leads` | `marketing/campaigns/[id]/leads/route.ts:7` | cookie session (`getUser` L17,54) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | org-only (caller `orgId` passed to data helper, L92) _(auto)_ | no |
| GET `/api/marketing/campaigns/:id` | `marketing/campaigns/[id]/route.ts:6` | cookie session (`getUser` L16) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| GET, POST `/api/marketing/campaigns` | `marketing/campaigns/route.ts:10` | cookie session (`getUser` L16,93) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | org-only (caller `orgId` passed to data helper, L121) _(auto)_ | no |
| GET `/api/marketing/dashboard` | `marketing/dashboard/route.ts:7` | cookie session (`getUser` L13) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| GET `/api/marketing/leads/export` | `marketing/leads/export/route.ts:10` | cookie session (`getUser` L16) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| POST `/api/marketing/leads/import` | `marketing/leads/import/route.ts:7` | cookie session (`getUser` L13) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | org-only (caller `orgId` passed to data helper, L39) _(auto)_ | no |
| GET `/api/marketing/leads` | `marketing/leads/route.ts:9` | cookie session (`getUser` L15) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| POST `/api/marketing/meta-sources/:id/check` | `marketing/meta-sources/[id]/check/route.ts:9` | cookie session via `authorizeMarketing` (L15) | server-checked (`authorizeMarketing` L15) _(auto)_ | org-only (L22,42) _(auto)_ | no |
| DELETE, PATCH `/api/marketing/meta-sources/:id` | `marketing/meta-sources/[id]/route.ts:6` | cookie session via `authorizeMarketing` (L12) | server-checked (`authorizeMarketing` L12) _(auto)_ | org-only (L19,61) _(auto)_ | no |
| GET, POST `/api/marketing/meta-sources` | `marketing/meta-sources/route.ts:21` | cookie session via `authorizeMarketing` (L23) | server-checked (`authorizeMarketing` L23) _(auto)_ | org-only (L29,121) _(auto)_ | no |
| GET `/api/sm-agent/agents` | `sm-agent/agents/route.ts:9` | cookie session (`getUser` L15) | server-checked (403 L22) _(auto)_ | org-only (L53) _(auto)_ | yes |
| GET `/api/sm-agent/dashboard` | `sm-agent/dashboard/route.ts:117` | cookie session (`getUser` L123) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |
| POST `/api/sm-agent/leads/:id/order-number` | `sm-agent/leads/[id]/order-number/route.ts:30` | cookie session (`getUser` L40) | RLS: user-client read gates access (L46), then service-role write | NOT SCOPED ⚠️ (service-role, ID from URL, no org/owner filter found) | yes |
| GET, PATCH `/api/sm-agent/leads/:id` | `sm-agent/leads/[id]/route.ts:19` | cookie session (`getUser` L29,196) | server-checked (403 L206) _(auto)_ | NOT SCOPED ⚠️ (service-role, ID from URL, no org/owner filter found) _(auto)_ | yes |
| GET `/api/sm-agent/leads` | `sm-agent/leads/route.ts:8` | cookie session (`getUser` L14) | UI-ONLY CHECK ⚠️ (no role code; RLS policies are the only gate) _(auto)_ | RLS only (user client) _(auto)_ | no |

### Out of mobile scope: Lead Finder / orgs (8)

| Endpoint | File | Auth | Roles enforced | Scope | Service role |
|---|---|---|---|---|---|
| GET `/api/admin/lead-finder/leads/export` | `admin/lead-finder/leads/export/route.ts:61` | cookie session via `verifyLeadFinderAccess` (L63) | server-checked (`verifyLeadFinderAccess` L63) _(auto)_ | org-only (L105,130) _(auto)_ | yes |
| GET `/api/admin/lead-finder/leads` | `admin/lead-finder/leads/route.ts:14` | cookie session via `verifyLeadFinderAccess` (L16) | server-checked (`verifyLeadFinderAccess` L16) _(auto)_ | org-only (L35,51) _(auto)_ | yes |
| POST `/api/admin/lead-finder/runs/:id/import` | `admin/lead-finder/runs/[id]/import/route.ts:149` | cookie session via `verifyLeadFinderAccess` (L154) | server-checked (`verifyLeadFinderAccess` L154) _(auto)_ | org-only (L54,170) _(auto)_ | yes |
| GET `/api/admin/lead-finder/runs/:id` | `admin/lead-finder/runs/[id]/route.ts:33` | cookie session via `verifyLeadFinderAccess` (L38) | server-checked (`verifyLeadFinderAccess` L38) _(auto)_ | org-only (L52) _(auto)_ | yes |
| GET `/api/admin/lead-finder/runs` | `admin/lead-finder/runs/route.ts:10` | cookie session via `verifyLeadFinderAccess` (L12) | server-checked (`verifyLeadFinderAccess` L12) _(auto)_ | org-only (L28) _(auto)_ | yes |
| POST `/api/admin/lead-finder/start` | `admin/lead-finder/start/route.ts:12` | cookie session via `verifyLeadFinderAccess` (L14) | server-checked (`verifyLeadFinderAccess` L14) _(auto)_ | org-only (caller `orgId` passed to data helper, L57,76) _(auto)_ | yes |
| DELETE `/api/admin/lead-finder/templates/:id` | `admin/lead-finder/templates/[id]/route.ts:7` | cookie session via `verifyLeadFinderAccess` (L12) | server-checked (`verifyLeadFinderAccess` L12) _(auto)_ | org-only (L26) _(auto)_ | yes |
| GET, POST `/api/admin/lead-finder/templates` | `admin/lead-finder/templates/route.ts:8` | cookie session via `verifyLeadFinderAccess` (L10) | server-checked (`verifyLeadFinderAccess` L10) _(auto)_ | org-only (L22) _(auto)_ | yes |
