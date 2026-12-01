# 07 — Security findings (live web app)

For: dev team. Source: web repo at commit `f2ae95c`, read-only review (session 3 of Part A). These issues affect the
**live web CRM today**, not only the future mobile app. Nothing has been fixed. Detail per route: `02-api.md`.

- **Severity.** Critical = a client or any signed-in user can read other clients' data, money, or recordings, or can
  delete accounts. High = a large access or integrity gap for internal roles, or a bypass of a security control.
  Medium = a narrower leak or a policy/integrity issue.
- **Hand-verified = yes.** The full handler and every helper it calls were read for this file. For RLS items, "yes"
  means the repo migration was read. The **live** policy still has to be confirmed (A8 compares the live schema).
- **Reproduce only on STAGING** with test accounts. Never on production.
- **Tests.** The repo has **no test runner** (`package.json` scripts: dev/build/start/lint/typecheck). Each "Test to add"
  assumes one is added first (for example an API test suite that runs against staging with seeded test users).
- **Confirm with Ops** = it may be deliberate business configuration. Confirm before changing.

## Critical

| ID | Route + file:line | Who can exploit it | What leaks or changes | Hand-verified? | Smallest safe fix | How to reproduce on STAGING | Test to add |
|---|---|---|---|---|---|---|---|
| S-01 | RLS policies `leads_select_command_roles` and `campaigns_select_command_roles`: `supabase/migrations/20260721130000_rls_initplan_leads_campaigns.sql:16-24` (campaigns) and `:65-75` (leads) | Any **client_viewer**, using their own session plus the public anon key, directly against Supabase REST. No app API is involved | Both policies grant `client_viewer` SELECT on **every lead and every campaign in the org**. Postgres ORs permissive policies, so the narrower `*_client_viewer_client_scope` policies (`:41-49`, `:78-89`) do not restrict anything. That exposes all clients' prospects and all campaign columns, including `cpl`, `revenue`, `booked`. Every API route that queries as the user inherits this | yes (repo SQL). **Live: NOT YET CHECKED.** The Supabase connector available in this session is linked to a different project than the web app's `NEXT_PUBLIC_SUPABASE_URL`, so nothing was run. See "S-01 live check" below | Remove `OR is_org_command_role(…, 'client_viewer')` from both policies and keep only the client-scope policies. Consider a column-level restriction or a view without money columns for client_viewer | Sign in as a client_viewer of test client A. Take the access token from the session, then call `GET <SUPABASE_URL>/rest/v1/leads?select=id,campaign_id&campaign_id=eq.<campaign of test client B>` with headers `apikey: <anon key>` and `Authorization: Bearer <token>`. Rows come back = vulnerable. Repeat on `/rest/v1/campaigns?select=id,cpl,revenue` | RLS test: as client_viewer of A, selecting leads or campaigns of client B returns 0 rows, and selecting `cpl` returns nothing or an error |
| S-02 (**Fixed**, see below) | `GET /api/command/leads/:id`: `src/app/api/command/leads/[id]/route.ts:27-42` | Any client_viewer | Opens **any lead of their client by ID, including leads that are not Delivered**. `select("*")` (L29) returns every column: QA comments, `qa_name`, `creator_display_name` (agent name), notes, rectification fields, prospect contact data. The client-scope helper (`src/lib/command/client-viewer-scope.ts:156-174`) filters by client only, and the RLS client policy (`…rls_initplan_leads_campaigns.sql:78-89`) has no delivery condition either. A failed scope returns 404 carrying the DB error text (L40) | yes | For client_viewer: add `.eq("delivery_status","delivered")` and replace `*` with a client-safe column allowlist (the existing `toClientSafeLead`, `src/lib/command/client-lead-status-cards.ts:208-217`, is a model). Return 403 without DB error text | As a client_viewer, take a lead ID from the client's own campaign whose delivery status is `pending` (look it up with an internal account), then call `GET /api/command/leads/<id>` with the client's cookie. 200 with `qa_comments` in the body = vulnerable | API test: client_viewer → non-delivered lead → 403. Delivered lead → body has none of `qa_comments`, `qa_name`, `creator_display_name`, `notes` |
| S-03 (**Fixed**, see below) | `GET /api/command/campaigns`: `src/app/api/command/campaigns/route.ts:122-130,239`; `GET /api/command/campaigns/:id`: `src/app/api/command/campaigns/[id]/route.ts:49-67,123` | Any client_viewer | List rows are spread with `...c` after selecting `cpl`, `revenue`, `total_campaign_spend`. Detail uses `select("*")` plus `campaign_metrics.total_campaign_spend`. **The client receives CPL, revenue, booked and spend** | yes | For client_viewer, select an explicit column list without `cpl`, `revenue`, `booked`, `total_campaign_spend` (or delete those keys before responding) | As a client_viewer, call `GET /api/command/campaigns` and `GET /api/command/campaigns/<own campaign id>`, then search the JSON for `cpl` / `revenue` | API test: no money keys in any client_viewer response from these routes |
| S-04 | `GET /api/qa/recordings/:campaignId`: `src/app/api/qa/recordings/[campaignId]/route.ts:57-100,124-128,155-173`; `GET /api/qa/recordings`: `src/app/api/qa/recordings/route.ts:7-44` | **Any signed-in user** in the org (agent, client_viewer, sales, …) | No role check. The list returns every campaign. The per-campaign call returns 1-hour signed URLs (L11) to **every voice recording** of that campaign, plus lead emails and agent names, all through the service role. The sibling `POST /api/qa/recordings/export-audit` does check roles (`export-audit/route.ts:33-41`) | yes | Add the same role check as `export-audit` (qa, qa_tl, admin, mis, and whoever Ops approves) before any data access, returning 403 | Sign in as a test agent (or client_viewer), call `GET /api/qa/recordings`, take any campaign ID, then call `GET /api/qa/recordings/<id>`. Signed URLs come back = vulnerable | API test: agent and client_viewer → 403 on both routes. QA → 200 |
| S-05 | `PATCH`/`DELETE /api/tl/users/:id`: `src/app/api/tl/users/[id]/route.ts:8-47,49-120,122-175`; same in `src/app/api/stl/users/[id]/route.ts` (L81-82, L155-159) | Any team_leader, senior_team_leader or operations_manager (`TL_ACCESS_ROLES`, `src/lib/auth/tl-access.ts:4`) | Can deactivate (`status=inactive`) or **permanently delete any user in the org**, admins and client logins included, through `auth.admin.deleteUser` (L159). The only checks are same org and not self. No team check, no target-role check, and **no audit log entry** | yes | Allow it only for targets in the caller's team (agent `reporting_manager_id = caller`, or under the STL). Refuse targets that hold admin, operations_manager or client roles. Make hard delete admin-only. Write `logAudit` on every change | Create test users "agent-x" and "admin-y". As a test TL with no relation to either, call `DELETE /api/tl/users/<admin-y id>`. `{"success":true}` = vulnerable | API test: TL → user outside own team → 403. TL → admin → 403. Audit row is written on allowed changes |
| S-06 | `GET /api/tl/revenue-report` (+ `/export`) and `/api/stl/revenue-report` (+ `/export`): `src/app/api/tl/revenue-report/route.ts:25-80`; `src/lib/revenue-report/query.ts:120-128,193-210,479-482,545-546` | **agent and client_viewer** (explicitly allowed), plus TL, STL, OM | `canAccessRevenueReport` admits agent and client_viewer. Data is scoped (agent → own campaigns, client → own client), but the response carries `cpl`, `revenue`, `booked` and monthly revenue. Only the admin page uses this report in the UI (`src/app/admin/revenue-report/page.tsx`). **Confirm with Ops** | yes | Remove `agent` and `client_viewer` from `canAccessRevenueReport` (L125-128). Per spec, restrict revenue to the Operations Head | As a test agent, call `GET /api/tl/revenue-report`. 200 with `cpl` / `revenue` = vulnerable. Repeat as a client_viewer | API test: agent and client_viewer → 403 on all four routes |

**Fix status (branch `fix/r3-sec-s02-s03`).**

- **S-02 — Fixed in this PR (rev 2).** `GET /api/command/leads/:id` for `client_viewer` uses the **same delivery gate as the list**: `allLeadsView` via `getLeadStatusCardsClientName` → non-delivered in-scope leads allowed (allowlisted); otherwise `delivery_status = 'delivered'`. Scoped by `organization_id`, joins `campaigns!inner`, returns only `toClientSafeLead`, answers `404 { error: "Not found" }` with no DB error text. Internal command roles keep the full row.
- **S-18 — Fixed in this PR.** `GET /api/command/leads/:id/history` previously returned full `lead_history` rows (QA/status/agent edits, `reason`, `changed_by`, `ip_address`, `metadata`) to any in-scope `client_viewer`. Now filtered through `toClientSafeLeadHistory` (client_disposition events only; no actor/IP/QA). OOS → 404.
- **S-03 — Fixed in this PR.** `GET /api/command/campaigns` (enrich and cursor paths) and `GET /api/command/campaigns/:id` strip `cpl`, `revenue`, `booked` and `campaign_metrics.total_campaign_spend` for `client_viewer` via `stripClientMoneyFields` (`src/lib/command/client-safe-campaign.ts`). Not changed: `PATCH`/`POST` campaign responses, and the `campaign_metrics/history` routes. Tests: `tests/api/client-safe-campaign.test.ts`, `tests/api/s02-s03-client-hardening.test.ts`.

### S-01 live check (schema only, no row selects)

**Status: CONFIRMED on live (2026-11-15).** Project ref matches the web app
(`NEXT_PUBLIC_SUPABASE_URL` → `gkrtwobcvitgggumpwqj`). Catalog queries on `pg_policies` /
`pg_proc` (no row selects) show:

- `campaigns_select_command_roles` and `leads_select_command_roles` are **PERMISSIVE**
  `SELECT` policies whose `qual` includes `is_org_command_role(…, 'client_viewer')`.
- `is_org_command_role` exists and returns true when the user holds that role name.
- Narrower `*_client_viewer_client_scope` policies also exist, but Postgres ORs permissive
  policies, so they do not limit the org-wide grant.

**Fix PR:** migration `supabase/migrations/20261115130000_s01_remove_client_viewer_command_roles.sql`
(branch `fix/s-01-rls-client-viewer`). **Not applied to live yet.**
Rollback: `…_s01_remove_client_viewer_command_roles.rollback.sql` (restores live text with
`client_viewer`). Checklist: `docs/backend/s-01-verification-checklist.md`.
**No separate staging Supabase project exists today** (only live `gkrtwobcvitgggumpwqj`) —
treat apply as a controlled live change with rollback ready, or stand up staging first.
Test: `tests/api/s-01-rls.test.ts` (needs `TEST_USER_CLIENT_VIEWER_A/B_*`).
Do not edit policies by hand in the dashboard.

_Prior note (2026-11-14): an earlier session’s connector pointed at a different project, so
nothing was run then._

To finish: connect the CRM's Supabase project to the session (or a team member runs the queries below in the Supabase
SQL editor of **staging first**, then production). All three are catalog-only (`pg_policies`, `pg_proc`) and read no
table rows.

```sql
-- 1. Every policy on leads and campaigns
select tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename in ('leads', 'campaigns')
order by tablename, policyname;
```

```sql
-- 2. Definition of the role helper (not in any repo migration) and the org helper
select p.proname, pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('is_org_command_role', 'get_my_organization_id');
```

```sql
-- 3. Every policy, on any table, that mentions client_viewer
select schemaname, tablename, policyname, permissive, cmd, qual, with_check
from pg_policies
where qual ilike '%client_viewer%' or with_check ilike '%client_viewer%'
order by tablename, policyname;
```

How to read the result:
- **Confirmed on live** if query 1 shows `leads_select_command_roles` / `campaigns_select_command_roles` as
  `PERMISSIVE`, `cmd = SELECT`, with `'client_viewer'` inside `qual`, and query 2 shows that
  `is_org_command_role(uid, 'client_viewer')` is true for client_viewer users.
- **Not on live** if those policies are missing, have no `client_viewer` term, or are `RESTRICTIVE`.

Repo text of the policies (`supabase/migrations/20260721130000_rls_initplan_leads_campaigns.sql:17-26` and `:66-75`):

```sql
CREATE POLICY "campaigns_select_command_roles" ON public.campaigns FOR SELECT
  USING (organization_id = (SELECT get_my_organization_id())
    AND (is_org_command_role((SELECT auth.uid()), 'internal_operator')
      OR is_org_command_role((SELECT auth.uid()), 'internal_admin')
      OR is_org_command_role((SELECT auth.uid()), 'client_viewer')));
-- leads_select_command_roles: identical USING clause on public.leads
```

**Smallest safe policy fix** (draft. Apply only after the live text matches the repo, as a new migration, on staging first).
It removes only the `client_viewer` term. Internal command roles keep org-wide reads. Clients keep the existing
`*_client_viewer_client_scope` policies (own client only), so the client UI keeps working:

```sql
DROP POLICY IF EXISTS "campaigns_select_command_roles" ON public.campaigns;
CREATE POLICY "campaigns_select_command_roles" ON public.campaigns FOR SELECT
  USING (organization_id = (SELECT get_my_organization_id())
    AND (is_org_command_role((SELECT auth.uid()), 'internal_operator')
      OR is_org_command_role((SELECT auth.uid()), 'internal_admin')));

DROP POLICY IF EXISTS "leads_select_command_roles" ON public.leads;
CREATE POLICY "leads_select_command_roles" ON public.leads FOR SELECT
  USING (organization_id = (SELECT get_my_organization_id())
    AND (is_org_command_role((SELECT auth.uid()), 'internal_operator')
      OR is_org_command_role((SELECT auth.uid()), 'internal_admin')));
```

Known follow-ups that this fix does **not** cover (separate PRs):
- `leads_select_client_viewer_client_scope` (`…:78-89`) still lets a client read its own **non-delivered** leads
  through REST. Adding `AND leads.delivery_status = 'delivered'` closes that, but it conflicts with the "all leads view"
  some clients get (S-08). **Confirm with Ops** first.
- Clients can still read `cpl` / `revenue` / `booked` of their **own** campaigns through REST, because RLS is per row,
  not per column. All app users share the `authenticated` DB role, so a column `REVOKE` would also hit internal users.
  The safe path is a client-facing view or RPC without money columns.
- Run query 3 after the fix to check that no other table still grants `client_viewer` org-wide reads.

## High

| ID | Route + file:line | Who can exploit it | What leaks or changes | Hand-verified? | Smallest safe fix | How to reproduce on STAGING | Test to add |
|---|---|---|---|---|---|---|---|
| S-07 | All `/api/*`: `src/middleware.ts:315-322` (matcher excludes `api` except `/api/agent/*`). MFA and device gates run for pages only (`:197-239`). `requireApprovedDevice` (`src/lib/devices/require-approved.ts:15`) is **never called**. The only API route that checks the MFA level is enrolment (`src/app/api/auth/mfa/totp/complete/route.ts`) | Anyone holding a valid password session: a user who signed in with the password but **skipped the MFA step**, or a browser that is **not an approved device** | MFA and the device whitelist are bypassed for every data API. Only page navigation is gated | yes | One shared server guard (session + required MFA level when the org enforces MFA + approved device), called at the top of every handler or added to the matcher with JSON 401/403 responses. Keep web pages unchanged | On staging, with MFA enforced for a test user: sign in with the password, stop at the MFA challenge page, then call `GET /api/notifications` (or `/api/tl/campaigns`) from the same browser. 200 = vulnerable. Repeat from an unapproved device | API test: aal1 session → 401/403 on a protected route. Unapproved device → 403 |
| S-08 | `GET /api/command/leads`: `src/app/api/command/leads/route.ts:223-224,228-250,306,321-322,351-360,459-460,497,655-661` | Any client_viewer | Rows are `select("*")` (QA comments, `qa_name`, `creator_display_name` agent name, notes), plus `assigned_user` (agent name/email/code, read as the user, so it depends on `users` RLS), plus last history action. `format=csv` downloads the same. For clients set up for the "all leads view" (`getLeadStatusCardsClientName`, L321-322), **non-delivered leads are returned too** (L460), trimmed to client-safe fields (L661). The all-leads view: **Confirm with Ops** | yes | For every client_viewer response, apply the client-safe allowlist (not only in all-leads view) and drop `assigned_user` and history labels. Keep `delivery_status = delivered` unless Ops confirms the exception | As a normal client_viewer, call `GET /api/command/leads?limit=5` and `…&format=csv`. Fields `qa_comments`, `creator_display_name` or `assigned_user` present = vulnerable | API test: client_viewer list and CSV contain only allowlisted keys and only delivered leads |
| S-09 | `PATCH /api/tl/campaigns/:id/leads`: `src/app/api/tl/campaigns/[id]/leads/route.ts` (also used by QA and MIS screens) | qa, mis, mis_tl, admin, email_marketing_manager (service-role path). Through RLS: TL/admin for any org lead; agents for their own leads | Service-role path: campaign by ID **without org filter**; QA can change prospect fields; delivery had **no** QA/recording/CQ checks. **Also:** delivering while campaign is `paused`/`completed`/`cancelled`, or after `total_allocation` is met, still accepted → client pause does not stop leads | yes | **Partial (draft PR fix/mis-deliver-gate):** `assertMayDeliverLead` (`src/lib/campaign/deliver-gate.ts`) — 409 `CAMPAIGN_NOT_DELIVERABLE` / `ALLOCATION_FULL` via `countCampaignLeads` + `resolveCampaignPendingAllocation`. **Still open:** org-scoped campaign/lead update; QA/MIS field allowlists; qualified-before-delivered (B6) | As MIS, deliver on a `paused` campaign or when delivered count = `total_allocation` → must 409. As QA, PATCH prospect phone → still vulnerable until allowlist | `tests/api/mis-deliver-gate.test.ts` (status + allocation). Remaining: QA field → 403; unqualified → 409; other-org → 404 |
| S-10 | `PATCH /api/qatl/campaigns/:id/leads`: `src/app/api/qatl/campaigns/[id]/leads/route.ts` | qa_tl, admin (service role) | Same pattern as S-09 (no org filter). **QA TL can set `delivery_status`** (spec: MIS delivers — **Confirm with Ops**). Same pause/allocation gap as S-09 | yes | **Partial (same draft PR):** same `assertMayDeliverLead` gate on deliver. **Still open:** org scope; remove QA TL delivery unless Ops confirms; B6 qualify checks | As QA TL, deliver on `paused` / allocation-full campaign → 409. Role-should-403 only after Ops decision | Same unit tests as S-09; live: QA TL deliver → 403 once decided |
| S-17 | `POST /api/command/campaigns` + `PATCH /api/command/campaigns/:id`: create/PATCH previously accepted `cpl`/`revenue`/metrics spend for any role. UI hid CPL/revenue for `client_viewer` but **API still accepted them**. | Any `client_viewer` | Client could set **own** `cpl`, `revenue`, `booked`, `total_campaign_spend`, other money/metrics, and `pacing_*` via crafted JSON | yes | **Fix (this PR / #76):** allowlist keeps UI fields incl. `total_allocation`, `status`, and `sponsor_name` alone (metrics row); silent-drop `cpl`/`revenue`/`booked`/spend/other money metrics/`pacing_*`. Lead-import remains command-only. Shubham: clients set/change allocation and status. | As client_viewer, `POST/PATCH` with `{ "cpl": 99, "revenue": 9999, "total_campaign_spend": 1 }` — must not persist; `{ "total_allocation": 500, "status": "paused", "sponsor_name": "X" }` — must persist | `tests/api/s17-client-viewer-campaign-write.test.ts` |

## Medium

| ID | Route + file:line | Who can exploit it | What leaks or changes | Hand-verified? | Smallest safe fix | How to reproduce on STAGING | Test to add |
|---|---|---|---|---|---|---|---|
| S-18 | `GET /api/command/leads/:id/history`: `src/app/api/command/leads/[id]/history/route.ts` (pre-fix allowed client_viewer after scope only) | Any in-scope `client_viewer` | Full `lead_history` rows: `reason`, `old_value`/`new_value` (QA/status), `changed_by`, `ip_address`, `metadata` — QA comments / internal notes / actor reach the client via `LeadAuditPanel` | yes (code) | `toClientSafeLeadHistory` — disposition events only; strip actor/IP/QA; OOS → 404 | As client_viewer `GET …/leads/<id>/history` and search for `qa_` / `changed_by` / `ip_address` | `tests/api/s18-client-lead-history.test.ts` |
| S-11 | `POST /api/tl/campaigns/:id/files/presign`: `src/app/api/tl/campaigns/[id]/files/presign/route.ts:13-60`; same in `stl/…/presign` | Any signed-in user who can see the campaign under RLS (see S-01: client_viewers see all) | Creates signed **upload** URLs into the `campaign-files` bucket (which also holds recordings and documents) with no role check. Registering the file (`files/register`) has no role check in code either (roles are read only for the audit label, `files/register/route.ts:72-76`). Only the RLS insert policy `campaign_files_insert_tl_admin_sales` (`supabase/migrations/20260225140000_campaign_files_and_storage.sql:27`) stops other roles, so their uploads stay unlisted. Risk: unreviewed files and storage abuse | yes | Add a TL/STL/OM/admin role check (403) to both `presign` and `register` before any storage or DB call | As a test agent, `POST /api/tl/campaigns/<c>/files/presign` with `{"files":[{"fileName":"x.txt","mimeType":"text/plain","fileSize":1}]}`. A signed URL comes back = vulnerable | API test: agent and client_viewer → 403 |
| S-12 | Internal campaign endpoints: `src/app/api/tl/campaigns/route.ts:80`; `qa/dashboard/route.ts:64`; `qa/campaigns/[id]/route.ts:133`; `qatl/campaigns/[id]/route.ts:83`; `mis/campaigns/[id]/route.ts:76`; `mistl/campaigns/[id]/route.ts:76`; STL copies | TL, STL, QA, QA TL, MIS, MIS TL | `cpl`, `revenue`, `booked` are returned to roles the mobile spec says must never see money (spec §3 / hard rule 1). On the web this may be intended: **Confirm with Ops** | yes (select lines) | If Ops agrees: drop money columns from these selects for non-Ops-Head roles | Call any listed route as a test TL or QA and search the JSON for `cpl` | API test: no money keys for TL/QA/MIS roles |
| S-13 | `GET /api/tl/agents`: `src/app/api/tl/agents/route.ts:9-54` | Any signed-in user | No role check. Lists every agent's name and email (user client, so `users` RLS decides what comes back) | yes | Add a TL/STL/OM/admin role check | As a test client_viewer, call `GET /api/tl/agents` | API test: client_viewer and agent → 403 |
| S-14 | Hard-coded per-email client campaign allowlist: `src/lib/command/client-viewer-scope.ts:7-11,27-31,112-120`; mirrored in SQL `supabase/migrations/20260728120000_client_viewer_email_campaign_override.sql:4-39` | n/a (configuration in source code) | Client access is granted by e-mail address in source code and in a DB function, outside the normal `users.client_id` model. Changing access needs a deploy, and the rule isn't visible in admin screens. **Confirm with Ops** | yes | Move it to a table (for example `client_viewer_campaign_grants(user_id, campaign_id)`) managed by admin, and read it in both code and RLS | — | Test that access comes only from the table |
| S-15 | Generated "capture timestamp" shown to specific client logins: `src/lib/command/client-viewer-scope.ts:33-90` (comment L33: "not real DB fields"); used in `src/components/command/CampaignDashboard.tsx:822` | n/a (data integrity) | For certain client logins and campaigns, the client dashboard shows a per-lead timestamp **computed from a hash of the lead ID** inside a fixed date window, not a stored value. **Confirm with Ops** | yes | Show a stored timestamp, or remove the column | As the configured test client, open the campaign dashboard and compare the column with the lead's stored `created_at` | Test that client-visible dates come only from DB fields |

## Not in this list
- The mobile-only gaps (no bearer auth, no push, missing endpoints) are in `02-api.md`, and will go into `05-gap-analysis.md`.
- Out-of-scope areas (Sales, Marketing, SM agent, DC, EMM, Lead Finder) were not reviewed by hand. `02-api.md` shows
  three auto-flagged NOT SCOPED routes there (`sales/campaigns/:id/leads`, `sales/activities/:id`, `sm-agent/leads/:id`) that need a look.

---

## Rules for this work

1. **Never test on production.** Use staging only, with one test account per role (see Step 0). Never use real client logins or real prospect data.
2. **One finding = one branch = one PR**, and each PR includes the test that proves the fix (for example `fix/s-02-client-lead-detail`).
3. **Don't break the web UI.** Before removing a field or a role from a response, check which screens use it (`grep` the route path under `src/app` and `src/components`). If a screen still needs a field that a role must no longer get, give that screen its own role-checked endpoint. Don't keep the field in the shared response.
4. **RLS changes ship as new migrations** in `supabase/migrations/`, applied to staging first, then to production after the PR is approved. Never edit policies by hand in the dashboard.
5. **Keep this within the dev team.** This file describes live weaknesses. Don't paste it or its reproduction steps into tickets, chats or AI tools outside the team's approved workspace until the fixes ship.
6. **Confirm with Ops** before changing anything marked as such (S-06, S-08, S-10, S-12, S-14, S-15).

## Step 0 (before any fix)

The repo has no test runner and no per-role test accounts, so the fixes can't be proven safe yet.

1. Add a test runner: **Vitest** (`devDependency`), a `test` script in `package.json`, and a `tests/api/` folder. Use route-level tests that call the handlers against **staging** Supabase (env `TEST_SUPABASE_URL`, `TEST_SUPABASE_ANON_KEY` in CI secrets, never in the repo), plus a small helper that signs in as a given test user and returns the session cookie or token.
2. Create **staging test accounts for every role**: admin, admin_support, operations_manager, senior_team_leader (stl), team_leader, agent, qa, qa_tl, mis, mis_tl, client_viewer of test client A, client_viewer of test client B, and one internal_operator. Seed two test clients and two campaigns each, with leads in `pending`, `qualified` and `delivered` states. Record the test logins in the team's password manager, not in the repo.
3. Add one smoke test that passes before any fix (each role can open its own dashboard API), so later failures point at the fix rather than the setup.

## Suggested order

1. **S-01** (RLS `client_viewer` org-wide read): run the live check, then the policy fix. It's the biggest exposure, and it bypasses the API completely.
2. **S-02** client lead detail → **S-03** client money → **S-04** recordings role check → **S-05** user delete/deactivate scope → **S-06** revenue report roles (after the Ops answer).
3. **Schema baseline from live:** `supabase db dump --schema-only` from staging and production. Commit it as a baseline migration so the repo matches the live DB (tables and columns used by code but missing from the migrations are listed in `01-database.md` §0.1–0.2).
4. **S-07:** one shared `requireApi()` helper (session + MFA level when enforced + approved device via `requireApprovedDevice` + role list). Call it at the top of every `/api/*` handler, or extend the middleware matcher to `/api/*` with JSON 401/403 responses. Roll out area by area.
5. **High:** S-08, S-09, S-10, **S-17**.
6. **Medium:** S-11 to S-15.

## Prompt for each fix

The dev opens **one new AI chat per finding** in the web repo and pastes this, with the ID filled in:

```
Fix security finding <S-xx> from docs/backend/07-security-findings.md in this repo.
Rules: work only on branch fix/<s-xx>-<short-name>. Never run anything against production;
use staging and the test accounts from Step 0 only. Don't change unrelated files.

1. Confirm the problem first: open every file:line cited for <S-xx> and show me the exact code
   that causes it. If the code no longer matches the finding, or the staging reproduction
   doesn't reproduce, STOP and tell me. Don't fix anything.
2. Propose the smallest safe fix: list the files you will change, any migration you will add,
   and every web screen that uses the affected response (search src/app and src/components).
   If a screen needs a field that will be removed for some role, propose a separate
   role-checked endpoint for it. Then wait for my "go".
3. After "go", implement the fix with tests (Vitest, tests/api/) covering at least:
   - allowed role → success (200) with the expected data
   - wrong role → 403
   - right role, wrong scope (other client / other team / other campaign) → 403 or 404
   - no forbidden fields in the response (money, QA fields, agent names, as the finding says)
4. Run the tests, typecheck and lint. Show the results.
5. Update docs/backend/02-api.md (the affected route rows) and mark <S-xx> as fixed in
   07-security-findings.md with the PR link.
Never run against production.
```

