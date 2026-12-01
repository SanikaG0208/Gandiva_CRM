# 15 — Mobile v1 → existing web API routes

**Direction (Shyam):** v1 mobile calls the **same** web API routes the web screens use. No new `/api/mobile/client/*` for v1. Park PRs #78–#85.

**Auth (#66):** `Authorization: Bearer <supabase_access_token>` **or** cookies via `requireApi` (`src/lib/api/require-api.ts`).

| Mode | MFA + device | Session verification |
|---|---|---|
| **Cookie (web)** | **Off** by default (same as main). Opt-in only with `API_ENFORCE_WEB_MFA_DEVICE=true`. | `getUser()` first (same as main), then optional `getClaims` for `app_roles` / AAL. |
| **Bearer (mobile)** | **On** for data routes when org enforces. | Local `getClaims` / JWKS when asymmetric; falls back to `getUser(token)`. |
| **Login-flow** (always off) | `GET/PATCH /api/profile`, `GET /api/mobile/session`, `POST /api/devices/register`, `GET /api/devices/status`, `/api/auth/mfa/*` — use `REQUIRE_API_LOGIN_FLOW`. | — |

**Why:** AuthContext calls `GET /api/profile` right after password sign-in, before MFA/device, and treats **any** 403 as “inactive” → sign-out. Cookie must not return `MFA_REQUIRED` there.

**Bearer token lifetime:** Mobile access tokens verified via local JWKS stay valid until JWT expiry (≤ 1 h) even after server-side session revocation. `requireApi` still blocks **inactive** users via `users.status` on every request.

**Device (data routes):** `X-Device-Token` (Bearer) or `gandiv_device` cookie (web).

**Visibility:** identical to web for that role (same route = same checks / scope).

**Spec:** follow `docs/mobile-spec.md` where web already supports it. Gaps → `docs/backlog-from-spec.md` (do not build now).

---

## Role names (`roles` table → normalized key → web routes)

Source of truth for gating: `ROLE_ROUTE_ACCESS` + `ROLE_DEFAULT_REDIRECT` in `src/lib/auth/config.ts`. Middleware / login redirects call `normalizeRoleName` / `normalizeRoleNames` / `getDefaultRedirectPath` / `canAccessPath` from that file.

### Normalization (copy exactly on mobile)

From `src/lib/auth/config.ts` **L84–L91**:

```ts
export function normalizeRoleName(roleName: string | null | undefined) {
  return roleName?.toLowerCase().replace(/\s+/g, "_") ?? "";
}

export function normalizeRoleNames(roleNames: Array<string | null | undefined>) {
  return Array.from(
    new Set(roleNames.map((roleName) => normalizeRoleName(roleName)).filter(Boolean))
  );
}
```

Rules:

1. `null` / `undefined` → `""` (dropped by `normalizeRoleNames`).
2. **Lowercase** the whole string (`toLowerCase()`).
3. Replace **one or more whitespace** runs with a single `_` (`/\s+/g` → `_`).
4. No other transforms (underscores already in the DB name stay; punctuation stays).
5. Deduplicate after normalize.

Examples: `"Operations Manager"` → `operations_manager`; `"Team Leader"` → `team_leader`; `"MIS_TL"` → `mis_tl`; `"Agent"` → `agent`.

### All 22 `public.roles.name` values (live DB)

| `roles.name` (exact) | Normalized key | Default redirect (`ROLE_DEFAULT_REDIRECT`) | Role-gated UI prefixes (`ROLE_ROUTE_ACCESS`) |
|---|---|---|---|
| `admin` | `admin` | `/admin/dashboard` | `/admin`; also listed on `/om`, `/tl`, `/stl`, `/sales`, `/qa`, `/mis`, `/mistl`, `/qatl`, `/emm`, `/marketing`, `/sm-agent` |
| `admin_support` | `admin_support` | `/admin-support/users` | `/admin-support` |
| `Agent` | `agent` | `/agent/dashboard` | `/agent` |
| `client_viewer` | `client_viewer` | `/dashboard/campaigns` | Command Center under `/dashboard/*` (see note) |
| `DC` | `dc` | `/dc/dashboard` | `/dc` |
| `Email Marketing` | `email_marketing` | *(none → falls through to `/agent/dashboard`)* | *(none dedicated)* |
| `Email Marketing Manager` | `email_marketing_manager` | `/emm/dashboard` | `/emm` |
| `HR` | `hr` | *(none → `/agent/dashboard`)* | *(none dedicated)* |
| `internal_admin` | `internal_admin` | `/dashboard/campaigns` | Command Center `/dashboard/*` |
| `internal_operator` | `internal_operator` | `/dashboard/campaigns` | Command Center `/dashboard/*` |
| `MIS` | `mis` | `/mis/dashboard` | `/mis` |
| `MIS_TL` | `mis_tl` | `/mistl/dashboard` | `/mistl` |
| `Operations Manager` | `operations_manager` | `/om/dashboard` | `/om`; also `/tl`, `/stl` |
| `QA` | `qa` | `/qa/dashboard` | `/qa` |
| `QA_TL` | `qa_tl` | `/qatl/dashboard` | `/qatl` |
| `Sales` | `sales` | `/sales` | `/sales` |
| `Sales Manager` | `sales_manager` | `/sales/dashboard` | `/sales` |
| `sm_admin` | `sm_admin` | *(none → `/agent/dashboard`)* | *(none dedicated)* |
| `sm_agent` | `sm_agent` | `/sm-agent/dashboard` | `/sm-agent` |
| `sm_marketing` | `sm_marketing` | `/marketing/dashboard` | `/marketing` |
| `stl` | `stl` | `/stl/dashboard` | `/stl` |
| `Team Leader` | `team_leader` | `/tl/dashboard` | `/tl` |

**Notes for mobile:**

- Compare roles **only after** `normalizeRoleName` (never match on display casing/spaces).
- **`/dashboard` and `/dashboard/*`:** `canAccessPath` (`config.ts` L141–L147) allows **any authenticated role** into Command UI paths; Command *data* APIs still enforce `client_viewer` / `hasCommandRole` / scope inside handlers.
- **Aliases in `ROLE_ROUTE_ACCESS` that are not DB `roles.name` values:** `tl` (same home as `team_leader`), `senior_team_leader` (same home as `stl`). Normalize still applies if those strings ever appear in JWT/`user_roles`.
- Roles with no `ROLE_DEFAULT_REDIRECT` entry use `getDefaultRedirectPath` fallback: **`/agent/dashboard`** (`config.ts` L131).
- `COMMAND_CENTER_ROLES` (`config.ts` L52–L56): `client_viewer`, `internal_operator`, `internal_admin`.

---

## Auth bootstrap (all experiences)

| Step | Method + path | Notes |
|---|---|---|
| Profile / roles | `GET /api/profile` | Login-flow (no MFA/device). Shape: `{ profile: { … roles, organization_id, client_id, client_features, … } }` — `src/app/api/profile/route.ts` |
| `client_features` | on `profile` only | **client_viewer only** (else `null`). `{ disposition_enabled, all_leads_view, can_post_feed, can_update_campaign }` from `resolveClientFeatures` — same gates as web (`getLeadStatusCardsClientName`, `hasCampaignFeedRole`, create/PATCH roles). See `src/lib/command/client-features.ts`. Web UI ignores the field. |
| Session probe | `GET /api/mobile/session` | Login-flow; `{ ok, auth_mode, roles, user, is_active }` — `src/app/api/mobile/session/route.ts` |
| Email MFA | `POST /api/auth/mfa/email` (send/verify as web) | Not behind requireApi MFA; Bearer verify writes `mfa_verified_sessions` — `src/app/api/auth/mfa/email/route.ts` |
| Device register / status | `POST /api/devices/register`, `GET /api/devices/status` | Login-flow auth (`getDeviceApiUser`); Bearer register returns one-time `deviceToken` |
| Sign out | `POST /api/auth/signout` | Clears MFA cookie + `mfa_verified_sessions` row |
| Data APIs | e.g. `GET /api/command/campaigns` | Bearer: MFA + device enforced when org requires |

---

## Client (`client_viewer`) — Command Center

Web homes: `/dashboard/campaigns` (primary), campaign detail, leads drawer, feed tab. Pages under `src/app/dashboard/*`; components under `src/components/command/*`.

### Home

| | |
|---|---|
| **Screen** | Client Home (campaign list + KPIs / disposition cards) |
| **Web** | `/dashboard/campaigns` → `src/app/dashboard/campaigns/page.tsx` |
| **API** | `GET /api/command/campaigns?enrich=1&page=&limit=&q=&status=&date_from=&date_to=` |
| **Handler** | `src/app/api/command/campaigns/route.ts` (~59+) |
| **Roles** | `hasCommandRole` **or** `client_viewer` (`:64–68`) |
| **Scope** | client_viewer → `buildClientViewerCampaignScope` / list scope |
| **Response** | `{ campaigns, total, summary, lead_disposition_counts, total_leads, unclassified_leads, truncated, limit, pagination }` (`:283–293`). Enriched row fields include `achieved`, `pending_allocation`, `list_stats`, `created_by_name` (`:238–256`). 4castplus gate adds disposition counts via `getLeadStatusCardsClientName` (`:259–278`). |
| **Optional insights** | `GET /api/command/overview?campaign_id=` → `{ campaigns, selectedCampaignId, kpis, metrics, funnel, bar, channelSplit, … }` — `overview/route.ts:157–161`; client_viewer leads filtered `delivery_status=delivered` (`:110–112`). |

### Campaigns list

Same as Home (`GET /api/command/campaigns?enrich=1…`).

### Campaign detail

| | |
|---|---|
| **Web** | `/dashboard/campaigns/[id]` + `CampaignDashboard.tsx` |
| **API** | `GET /api/command/campaigns/:id` |
| **Handler** | `src/app/api/command/campaigns/[id]/route.ts:35+` |
| **Response** | `{ campaign }` with nested `clients`, `campaign_files` (+ `download_url`), `campaign_metrics`, allocation enrichment (`:117–120`). |
| **Also used** | `GET /api/command/campaigns/:id/analytics?…` — `CampaignDashboard.tsx:589`; `GET /api/command/campaigns/:id/history?limit=180` — `:719`. |
| **Status write** | `PATCH /api/command/campaigns/:id` body per web form — same role/scope as web (`CampaignDashboard.tsx:632`). |

### Leads

| | |
|---|---|
| **Web** | Campaign leads table / `/dashboard/leads` |
| **API** | `GET /api/command/leads?campaign_id=&page=&limit=&q=&delivery_status=&status=&…` |
| **Handler** | `src/app/api/command/leads/route.ts:274+` |
| **Client rules** | Default **delivered-only** unless `allLeadsView` (4castplus / `getLeadStatusCardsClientName`) — `:318–322`, `:460`. |
| **Response** | `{ leads, total, limit, offset?, page?, totalPages?, nextCursor, hasMore, all_leads_view? }` (`:659–670`). When `all_leads_view`, leads pass `toClientSafeLead` (QA fields stripped). |

### Lead detail

| | |
|---|---|
| **Web** | `LeadAuditPanel` / `ClientLeadDrawer` |
| **API** | `GET /api/command/leads/:id` → `{ lead }` — `leads/[id]/route.ts:12–42` |
| **History** | `GET /api/command/leads/:id/history` — `LeadAuditPanel.tsx:107` |
| **Note** | After S-02/S-18 (#74): detail uses same allLeadsView gate as list; history allowlisted for client_viewer. |

### Disposition

| | |
|---|---|
| **Web** | `ClientLeadDrawer` |
| **API** | `PATCH /api/command/leads/:id/client-disposition` body `{ client_disposition: string \| null }` |
| **Handler** | `leads/[id]/client-disposition/route.ts:17+` |
| **Gate** | `client_viewer` + disposition-cards client only; values `FOURCASTPLUS_CLIENT_DISPOSITION_VALUES` |
| **Response** | `{ client_disposition }` (`:75`) |
| **Options** | No separate options route — use allowlist in `src/lib/fourcastplus.ts` (same as web). |

### Feed / Ask

| | |
|---|---|
| **Web** | `CampaignFeedTab` / `FeedComposer` |
| **List** | `GET /api/command/campaigns/:id/feed?limit=&cursor=&search=&post_type=` → `{ posts, nextCursor, hasMore }` — `feed/route.ts:53–57` |
| **Create (Ask)** | `POST /api/command/campaigns/:id/feed` body `{ content, post_type?, attachments?, mentions? }` — `:64+` |
| **Auth hub** | `authorizeCampaignFeed(campaignId, request)` — `campaign-feed-auth.ts` (Bearer via `requireApi`) |
| **Also** | members, activity, replies, reactions, unread, attachments/presign — same `/api/command/campaigns/:id/feed/…` tree as web |

### Meetings

| | |
|---|---|
| **Spec** | Meetings tab / week list (`mobile-spec` §8.1) |
| **Web today** | No dedicated `/api/command/meetings`. Meetings surface as lead **`appointment`** (and 4castplus disposition “Meeting Held” etc. on Home cards). |
| **v1 call** | `GET /api/command/leads?…` and filter client-side on `appointment` / disposition — **or** backlog a dedicated meetings list if Ops requires week UI parity. |
| **Backlog** | See `docs/backlog-from-spec.md` §Meetings |

### Status (campaign pause/resume)

| | |
|---|---|
| **API** | `PATCH /api/command/campaigns/:id` (same as campaign detail write) |
| **Web** | `CampaignDashboard.tsx:632` |

---

## Management (`operations_manager` / `admin`)

### OM Home

| | |
|---|---|
| **Web** | `/om/dashboard` — `src/app/om/dashboard/page.tsx` |
| **Summary** | `GET /api/tl/dashboard/summary?start_date=&end_date=&tz=` — page `:249–254`; type `DashboardSummaryResponse` in `tl/dashboard/summary/route.ts:35+` |
| **Team / charts** | `GET /api/tl/team-performance?start_date=&end_date=&tz=` — `:262–267` |
| **Roles** | TL access helpers (`hasTLAccess` / org-wide for OM) inside those handlers |

### OM Campaigns

| | |
|---|---|
| **List** | `GET /api/tl/campaigns?page=&limit=&sort=active_first&q=&status=&type=&skip_filter_options=1` — page `:278–291` |
| **Detail drawer** | `GET /api/tl/campaigns/:id/om-detail?…` — page `:131` |

### Admin Home

| | |
|---|---|
| **Web** | `/admin/dashboard` |
| **API** | `GET /api/admin/dashboard` — `src/app/api/admin/dashboard/route.ts:69+` (admin role only) |

---

## Route coverage for #66 Bearer (first wave)

**client_viewer:** `/api/profile`, `/api/command/overview`, `/api/command/campaigns`, `/api/command/campaigns/[id]` (+ analytics, history, files), `/api/command/leads`, `/api/command/leads/[id]` (+ history, client-disposition), entire `/api/command/campaigns/[id]/feed/**` via `authorizeCampaignFeed`.

**admin / OM:** `/api/admin/dashboard`, `/api/tl/dashboard/summary`, `/api/tl/campaigns`, `/api/tl/campaigns/[id]/om-detail`, `/api/tl/team-performance`.

**Already on #66:** `/api/mobile/session`, MFA email, devices register, signout.

---

## Preview testing

See `docs/backend/12-mobile-preview.md` (copied to mobile repo) — `x-vercel-protection-bypass` **dev only**, plus Bearer + optional `X-Device-Token`.

---

## Mobile list performance (`view=mobile`)

Hot GET routes emit **`Server-Timing`** (`auth`, `db_*`, `enrich_*`, `history`, `total`) + `Timing-Allow-Origin: *`.

| Param | Effect |
|---|---|
| `view=mobile` | Lean field set; limit default **20** max **50**; leads prefer **cursor** (no exact count); campaigns `enrich=1` skips lead/alert aggs + disposition unless asked |
| Leads privacy | List **never** includes email/phone. `client_viewer`: client-safe ∩ mobile columns, **no** `status` / `lead_disposition` (`toMobileClientLeadListRow`) |
| Campaigns privacy | Always `client_code`; `client_name` only for `admin` / `sales` / `sales_manager` (`client-display.ts`) |
| `include=history` | Leads: attach last-action history (off by default on mobile) |
| `include=assigned_user` | Leads: attach agent row (off by default on mobile) |
| `include=stats` | Campaigns enrich: lead/alert list_stats aggregations |
| `include=disposition` | Campaigns enrich: 4castplus disposition summary |

Proposed indexes (not applied): `docs/backend/sql/leads-mobile-list-indexes-proposed.sql`.

Function region: `vercel.json` → `"regions": ["bom1"]` (Mumbai, next to Supabase).
