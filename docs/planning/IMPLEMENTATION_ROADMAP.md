# Implementation roadmap

Implementation does NOT begin until Phase 0 owner approvals are signed.

## Phase 0 — Decisions & sign-off

- Review and approve `PROPOSED` / `RECOMMENDED` decisions `DEC-01` through `DEC-12` in [open decisions](OPEN_DECISIONS_AND_RISKS.md) (cycle identity, canonical F-02 delivery/extras, Argon2id/JWT security spec, V1 T20 ruleset, additive REST envelopes, moderation `503` fail-closed policy, hosting & AI provider).
- Sign off the requirements traceability matrix and Phase 0 acceptance fixtures.

## Phase 1 — Foundation, Auth & Schema

- Initialize unified Next.js + TypeScript repository structure (`web`, `realtime`, `worker` entry points, shared `domain/*` modules).
- Implement PostgreSQL migrations for [database design](../database/DATABASE_DESIGN.md) and seed `"demo"` teams/players/match.
- Implement Argon2id + `HS256` JWT + `UserSession` + RBAC (`AUTH-001..003`) and `GET /api/health`, `GET /api/ready`, `GET /api/matches` (`MATCH-001`).
- **Gate**: Pass `TC-AUTH-01..04`, `TC-ROLE-01..02`, `TC-API-01..02`, `TC-SEC-01..03`.

## Phase 2 — Pure Cricket Engine & Demo Simulator

- Implement pure `domain/cricket-engine` (`F-02` canonical delivery & `F-05` T20 ruleset), transactional `DeliveryService` (`T1`), and lease-fenced simulator (`T5`, `<= 3s` tick).
- Implement `GET /api/matches/:id/balls`, `GET /api/matches/:id`, `GET /api/matches/:id/scorecard`, `POST /api/matches/:id/simulate`.
- **Gate**: Pass `TC-SCORE-01..05` (including all 11 F-02 examples and `FIX-ENG-01..07`), `TC-SEQ-01..02`, `TC-SIM-01`, `TC-API-03`.

## Phase 3 — Realtime Replay & Live Handoff

- Implement persistent `/ws` runtime with 12-step replay/live handoff (`REPLAYING` → `LIVE`), outbox publisher, optional Redis Pub/Sub hints and `2000 ms` PostgreSQL tail reconciliation.
- **Gate**: Pass `TC-RT-01..04`, `TC-REDIS-01`, `TC-SEC-04..05`, `TC-LOAD-01..02` (`p99 <= 1000 ms`).

## Phase 4 — Predictions, Leaderboard & Moderated Chat

- Implement serialized prediction submission (`T2`), over-completion settlement (`T3`), cycle-scoped leaderboard (`RANK-001`), and rate-limited fail-closed moderated chat (`T4`).
- **Gate**: Pass `TC-PRED-01..02`, `TC-CHAT-01`, `TC-API-04`, `TC-SEC-07..08`, `TC-SEC-10`, `TC-LOAD-03`.

## Phase 5 — AI Commentary, Ask the Match & Operational Release

- Implement asynchronous `WorkItem(commentary)` and grounded `POST /api/matches/:id/ask` behind provider-independent adapters.
- Verify AI evaluation suite, observability metrics/alerts, runbook drills and complete frontend integration.
- **Gate**: Pass `TC-AI-01`, `EVAL-AI-01..10`, full regression & security suite (`TC-SEC-01..10`).
