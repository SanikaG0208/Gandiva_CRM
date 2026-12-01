# Backlog from `mobile-spec.md` (web gaps)

Items the mobile **spec** asks for that **web does not already expose** as a dedicated screen/API.
**Do not build these for v1.** Mobile v1 uses existing web routes (`docs/backend/15-mobile-v1-routes.md`).

| Spec section | What's missing on web | Web change needed |
|---|---|---|
| §8.1 Client Meetings tab / week list + outcome prompt | No `/api/…/meetings` list; appointments live on `leads.appointment` only | Optional dedicated meetings list API + outcome write (spec C3/C4) if Ops requires week UI parity beyond filtering `GET /api/command/leads` |
| §8.1 swipe approve/reject with reason codes | Web has **client_disposition** allowlist for gated client only — not binary approve/reject reason codes | Product decision pending (contract 11); expand disposition UX only after Ops sign-off |
| §9 Push catalogue (C1–Cn, I1, …) | Push delivery / deep links not fully on web | R2c / notification schema work — separate from v1 route Bearer |
| §8 Management Approvals tab | OM web Home is summary + campaigns + team-performance; no separate “Approvals” API | Clarify with Ops whether Approvals = existing campaign status / alerts, or new queue |
| Spec “needs_action” / review queues on Client Home | Web Command Center Home does **not** put review/meetings on Home (locked in contract 11) | Keep off Home; use Leads tab filters — no new Home fields |
| Hold-request endpoint | Removed from contract; clients pause via campaign status | None |
| Meeting-outcome write | Not on web | New write path + RLS if Ops requires |

When web gains a feature, move the row out of this backlog into `15-mobile-v1-routes.md`.
