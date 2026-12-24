# Implementation Plan: Krikbuzz Live — Database & Cloud Architecture V3 Foundation

Source specs: User-supplied **Complete Database & Cloud Architecture V3** + **Master Implementation Prompt**, reconciled against [PHASE_00_DATABASE_DISCOVERY.md](../docs/database/PHASE_00_DATABASE_DISCOVERY.md).

## Overview
Build a reliable, concurrency-safe, non-destructive PostgreSQL (Supabase) + Drizzle ORM database foundation inside the existing Next.js 14 / TypeScript repository, supporting match-global monotonic event sequencing, transactional outbox publishing, background work items, replay queries, validated environment config, and staged AWS EC2/S3/CloudWatch deployment readiness — without rewriting the existing cricket domain engine or introducing premature infrastructure (Redis, RDS, ALB, EKS, Kafka).

## Architecture Decisions (Pending Approval — Phase 1 Gate)
- **Supabase PostgreSQL + Drizzle ORM (`CONFIRMED`)**: Primary authoritative store; `DIRECT_DATABASE_URL` for Drizzle Kit migrations, pooled `DATABASE_URL` (with verified TLS) for runtimes.
- **Match-global sequence allocator (`PROPOSED`)**: Store `last_event_sequence` directly on `matches`, incremented atomically inside the delivery transaction (`UPDATE matches SET last_event_sequence = last_event_sequence + 1 WHERE id = $1 RETURNING last_event_sequence`) — never reset across innings or `match_cycles`. Avoid a separate `match_streams` table.
- **MVP vs Deferred V3 tables (`PROPOSED`)**:
  - **Implement now (core MVP + P0/P1)**: `users`, `user_roles`, `admin_audit_logs`, `teams`, `players`, `matches`, `match_cycles`, `match_teams`, `match_squads`, `match_tosses`, `match_results`, `innings`, `deliveries`, `delivery_wickets`, `match_events`, `outbox_events` (referencing `event_id` without duplicate payload), `work_items`, `prediction_rounds`, `predictions`, `prediction_results`, `points_ledger`, `match_leaderboard_entries`, `chat_messages`, `chat_moderation_records`, `ai_commentary`, `ai_ask_requests`, `ai_usage_records`, `data_correction_logs`.
  - **Defer until justified**: `countries`, `venues` (reuse existing `venue` table without expanding), `team_players`, `competitions`, `competition_seasons`, `competition_stages`, `competition_teams`, `fixtures`, `points_table_entries`, `user_sessions` (decide after confirming cookie vs stateless JWT revocation), `chat_user_restrictions`, `match_state_snapshots`, `work_attempts`, `idempotency_keys`, `global_leaderboard_entries`.
- **Canonical naming reconciliation (`OPEN — needs decision`)**:
  1. `matches.id`: Keep `uuid` PK + `public_id TEXT UNIQUE` (supports `"demo"` without breaking existing UUID foreign keys) vs switch `id` to `TEXT`.
  2. `FormatConfig` casing: Keep existing lowercase (`'t10'|'t20'|'odi'|'t50'|'test'`) vs uppercase (`'T10'|...`).
  3. `Extras` JSON / column naming: Existing `Delivery.ts` uses snake_case (`no_balls`, `leg_byes`, `penalty_runs`); older docs used camelCase.
  4. `match_status` vocabulary: Reconcile `match.ts` (`upcoming`, `in_progress`, ...), `Match.ts` (`SCHEDULED`, ...), and PRD (`scheduled`, `live`, `innings_break`, ...).
  5. Snapshot deferral: Paginated replay from `match_events` for MVP; defer `match_state_snapshots` unless replay exceeds bounded window.
  6. `user_roles` vs `users.role` column, and `login` response envelope (`{ token, user }` vs `{ status: 'success', data }`).

## Task List (tracked in `tasks/todo.md`)

### Phase 0: Discovery (Complete — Read-Only)
- [x] Task 0: Full repository discovery, baseline type-check/tests, and `docs/database/PHASE_00_DATABASE_DISCOVERY.md`

### Phase 1: Architecture Reconciliation (Complete)
- [x] Task 1: Resolve open schema/API/domain decisions & write `docs/database/PHASE_01_ARCHITECTURE_RECONCILIATION.md`

### Checkpoint 1: Phase 1 Sign-Off
- [x] Owner approved Decisions 1–7 (`matches.id` UUID + `public_id`, `UNKNOWN` remote DB safety, core MVP table scope, lowercase formats + snake_case extras, targeted cricket-engine bug fixes, `/api/health` + `/api/ready` + `/api/auth/login` + `fan`/`admin`, generate-only migration SQL until isolated DB confirmed).
- [ ] Confirm starting Phase 2 implementation (and note whether to keep `user_sessions` deferred and `match_status` enum as proposed in `PHASE_01_ARCHITECTURE_RECONCILIATION.md` §4).

### Phase 2: Tooling, Environment & DB Connection Foundation
- [ ] Task 2: Add `.gitignore`, fix `ioredis` dependency placement, `drizzle-kit` 0.31 scripts, and `drizzle.config.ts`
- [ ] Task 3: Refactor `src/lib/env.ts`, `.env.example`, and create `docs/deployment/ENVIRONMENT_SETUP.md`
- [ ] Task 4: Harden `src/database/index.ts` (Supabase TLS, runtime pool sizing, typed `withTransaction`, graceful shutdown)

### Checkpoint 2: Foundation Check
- [x] `pnpm type-check`, env unit tests (`5/5`), DB SSL tests (`3/3`), schema metadata tests (`6/6`), and existing cricket tests pass; `.env` ignored by `.gitignore`.

### Phase 3: Reconciled Drizzle Schema & Initial Migration
- [x] Task 5: Identity, audit, master, match/cycle & `simulator_states` schemas implemented (`identity.ts`, `match.ts`, `enums.ts`)
- [x] Task 6: Scoring schemas implemented (`innings`, `deliveries`, `delivery_wickets` in `delivery.ts`)
- [x] Task 7: Canonical events, outbox, work items & correction logs implemented (`events.ts`)
- [x] Task 8: Predictions, points ledger, leaderboard, chat & AI record schemas implemented (`prediction.ts`, `community.ts`)
- [x] Task 9: Initial SQL migration `0000_init_v3_foundation.sql` generated & statically reviewed (NOT executed — remote DB `UNKNOWN`), `schema.test.ts` & `seeds/demo.ts` created

### Checkpoint 3: Schema & Migration Gate
- [x] Generated SQL reviewed cleanly: `30` tables, `20` enums, zero destructive ops, zero subquery `CHECK`s, composite FKs & indexes present. Runtime `pnpm db:migrate` pending isolated dev DB URL.

### Phase 4: Transactional Scoring, Outbox, Jobs & Replay Services
- [x] Task 10: Targeted cricket-engine bug fixes (`Wicket.ts`, `PlayerStats.ts`, `Target.ts`, `scoringEngine.ts`, `T20Rules.ts` + regression tests) & atomic `delivery-service.ts` implemented
- [x] Task 11: Outbox claim/retry (`outbox.repo.ts`) & fenced `work_items` (`work-item.repo.ts`) implemented
- [x] Task 12: Bounded replay query (`replay.repo.ts`) & `GET /api/matches/:id/balls` implemented
- [x] Task 13: `rate-limiter.ts` (`RateLimiterRes` bug fixed + optional Redis) & `health`/`ready`/`login` contracts aligned

### Checkpoint 4: Concurrency, Outbox & Replay Gate
- [x] `pnpm type-check` (`0` errors) and `pnpm test` (`14` files, `219` passed) pass. Live PostgreSQL concurrency tests pending isolated dev DB.

### Phase 5: AWS Readiness Documentation & Final Audit
- [x] Task 14: Created `ENVIRONMENT_SETUP.md`, `MIGRATION_GUIDE.md`, `AWS_INFRASTRUCTURE_GUIDE.md`, `BACKUP_AND_RECOVERY.md`
- [x] Task 15: Created `docs/database/FINAL_DATABASE_IMPLEMENTATION_AUDIT.md` with exact executed results

### Checkpoint 5: Complete
- [x] Local implementation & verification complete; runtime DB execution & load tests explicitly marked pending.

### Phase 9: Core Vertical Slice APIs & Realtime Infrastructure (Complete locally)
- [x] Task 16: Implemented `POST /api/auth/signup` + shared `src/server/auth/jwt.ts`
- [x] Task 17: Implemented `GET /api/matches` (N+1-free batched queries, lowercase formats)
- [x] Task 18: Implemented `POST /api/matches/:id/simulate` (admin-only, fenced, audit-logged)
- [x] Task 19: Installed `ws`, implemented `room-hub.ts` (12-step replay/live handoff), `ws-server.ts`, `outbox-dispatcher.ts`, `simulator-worker.ts`
- [x] Task 20: Verified `pnpm type-check` (`0` errors) and `pnpm test` (`19/19` files, `237/237` tests); wrote `docs/deployment/PHASE_09_CORE_VERTICAL_SLICE.md` (live dev DB E2E deferred until dev `.env` is active — prod untouched)

### Phase 10: Frontend Foundation (Complete)
- [x] Task 21: Removed missing `tailwindcss-animate` plugin from `tailwind.config.ts`; aligned tokens to `design-system/krikbuzz-live/MASTER.md` (`#DC2626`, `Bebas Neue` + `Source Sans 3`, `1200px` max width)
- [x] Task 22: Implemented `layout.tsx`, `globals.css`, `loading.tsx`, `error.tsx`, `not-found.tsx`, `Navbar`, `Footer`, `Badge`, `States`, `src/types/api.ts`, `src/lib/utils/cn.ts`
- [x] Task 23: Implemented `/` (`MatchCentreClient`, `MatchCard`) wired strictly to `GET /api/matches` with status/format filters, loading/empty/error states (zero mock data)
- [x] Task 24: Implemented `/login` and `/signup` (`AuthForm`) wired strictly to `POST /api/auth/login` & `POST /api/auth/signup` using `HttpOnly` cookies (never stores JWT in `localStorage`)
- [x] Task 25: Implemented `/matches/[id]` (`MatchDetailClient`) wired strictly to `GET /api/matches` & `GET /api/matches/:id/balls` with honest "Planned" labels for unbuilt modules
- [x] Task 26: Verified `pnpm type-check` (`0` errors), `pnpm test` (`19/19` files, `237/237`), `pnpm build` (exit `0`, 11 routes), and live HTTP checks across `/`, `/login`, `/signup`, `/matches/demo`, `/api/health`, `/api/ready`, `/api/matches`

### Phase 11: Complete Non-AI Backend Platform (Complete locally)
- [x] Task 27: Phase 0 audit (`docs/backend/BACKEND_COMPLETION_AUDIT.md`) + fixed `PlayerStats.ts` & `Target.ts` bugs + pure `matchLifecycle.ts` (state machine, results, reconciled scorecard)
- [x] Task 28: Centralized `3000ms` simulator (`config.ts`, `delivery-generator.ts`, `stop`/`configure`, innings transitions, `match_results`, drift tracking)
- [x] Task 29: Match management, teams, players, toss, status, scorecard, innings, overs, timeline & manual deliveries APIs
- [x] Task 30: Free-to-play predictions, atomic idempotent settlement, `points_ledger`, match & global leaderboards
- [x] Task 31: Chat, deterministic rule-based moderation (zero AI), admin delete, user report, WS chat/lifecycle/leaderboard broadcasts + `unsubscribe`
- [x] Task 32: `/api/auth/logout`, `/api/auth/me`, CSRF Origin check, `x-request-id`, observability `metrics.ts`, `API_REFERENCE.md`, `BACKEND_ARCHITECTURE.md`, `OPERATIONS.md`, `FAILURE_RECOVERY.md`, `COMPLETE_BACKEND_IMPLEMENTATION_REPORT.md`
- [x] Verified `pnpm type-check` (`0` errors), `pnpm test` (`23/23` files, `250/250`), `pnpm build` (exit `0`, 28 API routes + 4 UI pages)

### Phase 12: Dark/Light/System Theme System & Responsive Frontend (Complete)
- [x] Task 33: Implemented `ThemeProvider`, `ThemeToggle`, FOUC-prevention `THEME_INIT_SCRIPT`, and semantic Light/Dark CSS tokens (`tailwind.config.ts`, `globals.css`, `layout.tsx`)
- [x] Task 34: Updated all shared UI components, navbar (desktop + mobile persistent toggle), dashboard, match centre, scorecard/chat/predictions/leaderboard, admin console, and auth forms to semantic theme tokens and full responsiveness
- [x] Task 35: Verified `pnpm type-check` (`0` errors), `pnpm test` (`23/23`, `250/250`), Playwright E2E (`4/4` passed including 30/30 viewport×route overflow checks + 2-fan WS chat sync), visually inspected 8 settled screenshots, verified `pnpm build` (exit `0`, 28 API routes + 5 UI routes), and published `docs/frontend/RESPONSIVE_THEME_IMPLEMENTATION_REPORT.md`

### Phase 13: Gnani Evon API Integration & AI Lab (Complete)
- [x] Task 36: Added Gnani env validation (`src/lib/env.ts`, `.env.example`), `ai_test` rate limit (`src/lib/rate-limiter.ts`), centralized server-only provider & account manager (`src/ai/gnani/{types,account-manager,client}.ts`) with safe placeholder detection and zero-secret logging
- [x] Task 37: Implemented admin-only `POST /api/ai/test` (`src/app/api/ai/test/route.ts`) and responsive dark/light `/admin/ai-lab` (`AiLabClient.tsx`, `page.tsx`, link from `AdminConsoleClient.tsx`)
- [x] Task 38: Verified mocked tests (`12/12` Gnani + `6/6` env; full suite `24/24`, `263/263`), live Gnani smoke test (`HTTP 200`, `3899 ms`), live Chromium AI Lab E2E (`HTTP 200`, `4238 ms`, `929` tokens, `1176` chars), `pnpm type-check` (`0` errors), `pnpm build` (exit `0`, 29 API routes + 6 UI routes), and wrote `docs/ai/GNANI_API_INTEGRATION_REPORT.md`

### Phase 14: AI Foundation & Batched Commentary Agent (Complete locally)
- [x] Audited and documented reused Gnani, delivery/outbox/work-item, schema, worker, and realtime modules in `docs/ai/AI_FOUNDATION_AND_COMMENTARY_AGENT_REPORT.md`.
- [x] Added provider abstraction/executor, Gnani adapter, versioned commentary prompt, strict structured output schema, grounding checks, persisted match context builder, and asynchronous fenced worker.
- [x] Connected commentary metadata persistence to existing `ai_commentary` / `ai_usage_records`, plus `commentary.created` outbox event and room-scoped `commentary.v1` WebSocket broadcast.
- [x] Added persistent four-delivery batching with priority flushes, cursor and range idempotency, lifecycle trigger scans, usage/retry accounting, and paginated Match Centre history/reconnect recovery.
- [x] Added additive migrations `0003`–`0005`; applied them to the confirmed local `krikbuzz_live_dev` database only.
- [x] Verified deterministic local database E2E: batch threshold, wicket flush, retries, duplicate delivery, persisted usage, and identical events to two authenticated fans.
- [x] Verified one real Gnani batch through persistence and two fan subscribers (range 70–73; 2236 ms; 1321 input / 102 output tokens).
- [x] Verified `pnpm type-check`, full suite (`30/30` files, `289/289` tests), and `pnpm build`.
- [x] Confirmed the production CSP still allows `wss:` without a local `ws://` source; localhost `ws://` remains in the development CSP branch.
- [x] Local browser E2E passed at mobile and desktop viewport widths; no production browser acceptance was run.

### Phase 15: AI Cricket Analyst & Multilingual Ask the Match (Implemented & locally verified; build/E2E blocked by unrelated concurrent edit)
- [x] Phase 0 audit written to `docs/ai/AI_ANALYST_AND_ASK_MATCH_AUDIT.md`.
- [x] Built shared Cricket Intelligence Service (`src/ai/shared/intelligence/`), language/script detector & normalizer (`src/ai/shared/language/`), and prompt-guard/usage tracker (`src/ai/shared/reliability/`).
- [x] Added additive migration `0006_ai_analyst_and_ask_match.sql` (`ai_match_analyses`, `ai_ask_conversations`, `ai_ask_messages` with RLS & privilege revokes) and applied to local `krikbuzz_live_dev`.
- [x] Implemented AI Cricket Analyst agent + `GET/POST /api/matches/[id]/analysis` + `AiAnalystPanel.tsx`.
- [x] Implemented Multilingual Ask the Match agent (EN / Devanagari / Romanized Hindi / Hinglish / noisy inputs / follow-up pronouns) + `POST /api/matches/[id]/ask` & conversation endpoints + `AskMatchPanel.tsx`.
- [x] Verified full Vitest suite (`34/34` files, `343/343` tests, `0` Vitest type errors), local PostgreSQL integration + cross-user isolation, and controlled real Gnani Evon (`evon-v3.5`) verification (`analyst_live`, `ask_en`, `ask_deva` passed; `evon-v3.5` Devanagari preference on Romanized/mixed caught by script guardrail).
- [ ] Run `pnpm type-check`, `pnpm build`, and Playwright browser E2E once the unrelated concurrent edit at `src/components/match/MatchCentreClient.tsx:137` is resolved.
- [x] Wrote final report `docs/ai/AI_ANALYST_AND_ASK_MATCH_IMPLEMENTATION.md`.

## Risks and Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| Existing `.env` committed when Git is initialized | High | Add `.gitignore` covering `.env*` (except `.env.example`) first in Task 2. |
| Broken `CHECK (EXISTS (...))` in `prediction.ts` breaks migration | High | Replace in Task 8 before generating initial migration SQL. |
| Cricket engine bugs (`isValidWicketOnFreeHit`, `calculateBowlingStats`, `determineWinner`) corrupt persisted stats | High | Document in Phase 1; apply minimal approved fixes with regression tests before Task 10. |
| Supabase pooler (`6543`, transaction mode) incompatibility with Drizzle migrations or `FOR UPDATE` | High | Use `DIRECT_DATABASE_URL` (`5432`/session pooler) for migrations and test prepared-statement/lock behavior on target connection mode. |
| `src/lib/rate-limiter.ts` failing open on `RateLimiterRes` | High | Fix in Task 13 with unit test covering limit exceeded (`429`). |
| Drizzle `0.39.2` vs `drizzle-kit` `0.31.1` skew | Medium | Verify `drizzle-kit generate` output cleanly in Task 9; align versions only if approved. |
| Single EC2 instance is a SPOF; 100k concurrent fans unmeasured | Medium | Explicitly document as MVP limitation; defer ALB/ASG/Redis until Stage 2 load testing. |

## Open Questions (Need Owner Sign-Off Before Phase 2)
1. **`matches.id` strategy**: Add `public_id TEXT UNIQUE` alongside existing `uuid` PK (`RECOMMENDED`) or migrate PK to `TEXT`?
2. **Existing `src/database/migrations/` is empty** — confirm whether an external Supabase DB already has tables pushed via `db:push`, or if we are starting clean.
3. **Cricket engine bug fixes**: Approve minimal fixes to `Wicket.ts`, `PlayerStats.ts`, `Target.ts`, `scoringEngine.ts` (over indexing & `FormatConfig` usage), and `T20Rules.ts` (`position` vs `legalBallInOver`)?
4. **Canonical naming**: Keep `FormatConfig` lowercase (`'t20'`) and `Delivery.Extras` snake_case (`no_balls`, `leg_byes`, `penalty_runs`), or switch to uppercase/camelCase?
5. **Auth & Health contract**: Align `POST /api/auth/login` to `{ token, user }`, `GET /api/health` to `{ status: 'ok' }` (moving dependency checks to `/api/ready`), and `user_roles` (`fan` / `admin`)?
6. **Table scope**: Approve implementing core MVP+P0/P1 tables now and deferring `countries`, `competitions`, `fixtures`, `points_table_entries`, `chat_user_restrictions`, `match_state_snapshots`, `work_attempts`, `idempotency_keys`, and `global_leaderboard_entries`?
7. **Target database for migration testing**: Provide confirmation of whether an isolated local/dev Supabase DB is available (and never run against prod).
