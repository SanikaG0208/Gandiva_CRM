# S-01 verification checklist

Apply the forward migration on **staging first** (or a maintenance window on live if no
staging project exists). Do not merge/apply without signing this off.

## 0. Before apply (baseline)

- [ ] Catalog: `pg_policies` shows `client_viewer` inside `leads_select_command_roles` and
      `campaigns_select_command_roles` (current live state).
- [ ] Note one campaign ID owned by test client A and one by test client B.
- [ ] Have cookies/tokens for: `client_viewer` A, `client_viewer` B, `operations_manager`,
      `admin`, `team_leader` (and STL if used).

## 1. After apply — REST (anon key + user Bearer)

As **client_viewer A** (`Authorization: Bearer <access_token>`, `apikey: <anon>`):

- [ ] `GET /rest/v1/campaigns?select=id,client_id,cpl,revenue&client_id=eq.<B>` → **0 rows**
- [ ] `GET /rest/v1/leads?select=id,campaign_id&campaign_id=eq.<campaign of B>` → **0 rows**
- [ ] `GET /rest/v1/campaigns?select=id,client_id&client_id=eq.<A>` → only A’s campaigns
- [ ] `GET /rest/v1/leads?select=id&campaign_id=eq.<campaign of A>` → only A’s leads
      (client-scope policy; delivery filter is a separate finding)

As **client_viewer B**: mirror of the above (sees B, not A).

## 2. After apply — web portal (cookie session)

- [ ] Client A Command Center / campaigns list: only client A campaigns; no other clients.
- [ ] Client A can open an allowed campaign detail they used before the change.
- [ ] Client B same for B.
- [ ] No console/network 500s on `/api/command/campaigns` or `/api/command/leads` for those users.

## 3. Internal roles unchanged

For each of **operations_manager**, **admin**, **team_leader** (same flows they use today):

- [ ] Campaign list still returns the org/team set they saw **before** the migration
      (spot-check counts or known campaign IDs).
- [ ] Lead list / campaign detail for a known campaign still loads.
- [ ] No new 403s on TL/OM/admin dashboards that worked before.

Optional: `internal_operator` / `internal_admin` still org-wide SELECT on leads/campaigns via
`*_select_command_roles`.

## 4. Rollback

If any of §1–3 fail: run
`supabase/rollbacks/20261115130000_s01_remove_client_viewer_command_roles.rollback.sql (kept OUTSIDE supabase/migrations so it is never auto-applied)`
and re-check §0 / client portal.

## 5. Sign-off

| Role | Tester | REST OK | Web OK | Date |
|---|---|---|---|---|
| client_viewer A | | | | |
| client_viewer B | | | | |
| operations_manager | | | | |
| admin | | | | |
| team_leader | | | | |
