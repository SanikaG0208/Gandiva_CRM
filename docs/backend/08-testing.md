# 08 — API test harness (Step 0)

For: security fixes and mobile API work. Staging only. Never run against production
with real client logins or real prospect data.

## Runner

- **Vitest** (`npm test` / `npm run test:watch`)
- Config: `vitest.config.ts`
- Suites: `tests/api/**/*.test.ts`
- Path alias `@/*` mirrors the app

Offline unit tests always run. Staging/integration tests use `describe.runIf(hasTestEnv())`
and skip when credentials are missing.

## Env vars (CI secrets or local `.env.test` — never commit)

| Variable | Purpose |
|---|---|
| `TEST_SUPABASE_URL` | Staging Supabase URL (fallback: `NEXT_PUBLIC_SUPABASE_URL`) |
| `TEST_SUPABASE_ANON_KEY` | Staging anon key |
| `TEST_API_BASE_URL` | App origin under test (default `http://localhost:3000`) |
| `TEST_USER_<ROLE>_EMAIL` | Staging test login |
| `TEST_USER_<ROLE>_PASSWORD` | Staging test password |

Role keys used by helpers (uppercase in env):

`admin`, `admin_support`, `operations_manager`, `senior_team_leader`, `team_leader`,
`agent`, `qa`, `qa_tl`, `mis`, `mis_tl`, `client_viewer_a`, `client_viewer_b`,
`internal_operator`

Example:

```bash
TEST_USER_AGENT_EMAIL=agent.test@example.com
TEST_USER_AGENT_PASSWORD=…
TEST_USER_CLIENT_VIEWER_A_EMAIL=client-a.test@example.com
TEST_USER_CLIENT_VIEWER_A_PASSWORD=…
```

## Staging seed checklist (Ops / password manager)

Create on **staging** (not production):

1. Two test clients (A, B), two campaigns each.
2. Leads in `pending`, `qualified`, and `delivered` on each.
3. One active user per role above; `client_viewer_a` → client A, `client_viewer_b` → client B.
4. Record emails/passwords in the team password manager only.

## Helpers

- `tests/api/helpers/env.ts` — env gates
- `tests/api/helpers/auth.ts` — `signInAsRole`, `apiFetch` (Bearer or cookie)

Cookie auth mirrors `@supabase/ssr` (`sb-<project-ref>-auth-token`). Bearer auth is for
Part B `requireApi` once that lands.

## Smoke

`tests/api/smoke.test.ts` — each configured role can `GET /api/profile` with a cookie session.
Pass before landing security or mobile API PRs so failures point at the change, not setup.
