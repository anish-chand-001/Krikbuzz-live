# Task List: Krikbuzz Live — Database & Cloud Architecture V3

Plan document: [tasks/plan.md](plan.md)
Current gate: **Phases 0–5 locally implemented & verified (`14` files / `219` tests passed, `0` TS errors). Runtime `pnpm db:migrate` & live PG concurrency tests pending isolated dev DB URL.**

## Phase 0: Read-Only Discovery
- [x] **Task 0: Repository & baseline audit**
  - **Description:** Read-only inspection of `package.json`, `drizzle.config.ts`, `src/database/*`, `src/lib/*`, `src/app/api/*`, `src/cricket/*`, `.env.example`, `.env` keys (redacted), and baseline `pnpm type-check` / `pnpm test`.
  - **Acceptance criteria:**
    - [x] Complete file/schema/defect inventory recorded in `docs/database/PHASE_00_DATABASE_DISCOVERY.md`
    - [x] Baseline `type-check` (`0` errors) and `vitest` (`188/188` passed) recorded
    - [x] Zero code, schema, migration, or config files modified
  - **Verification:** `pnpm type-check` (exit 0), `pnpm test` (`7 passed, 188 passed`)

## Phase 1: Architecture Reconciliation (Complete)
- [x] **Task 1: Reconcile V3 architecture against repo & produce `PHASE_01_ARCHITECTURE_RECONCILIATION.md`**
  - **Description:** Mapped every V3 entity, sequence allocator, outbox design, snapshot deferral, existing defect, consumer scan, and non-secret `.env` classification into `docs/database/PHASE_01_ARCHITECTURE_RECONCILIATION.md`.
  - **Acceptance criteria:**
    - [x] Every proposed V3 table explicitly classified (`30` core tables approved, `16` deferred/unnecessary)
    - [x] Conflicts (`matches.id` + `public_id`, lowercase formats, snake_case extras, canonical `match_status`, `prediction`, snapshots, `auth`/`health` envelopes) reconciled
    - [x] Zero duplicate tables proposed; zero application code/schema/config files modified
  - **Verification:** Consumer scan (`28` files scanned; `0` breaking consumers), `.env` target classification (no secret values read), `PHASE_01_ARCHITECTURE_RECONCILIATION.md` written
  - **Dependencies:** Task 0
  - **Files likely touched:** `docs/database/PHASE_01_ARCHITECTURE_RECONCILIATION.md`
  - **Estimated scope:** Small (1 doc)

## Checkpoint 1: Phase 1 Sign-Off
- [x] Core Phase 1 decisions approved by owner.
- [x] Ready to begin Phase 2 (Tasks 2–9) upon confirmation.

## Phase 2: Tooling, Environment & DB Connection Foundation
- [x] **Task 2: Add `.gitignore` and fix `drizzle-kit` / `ioredis` config**
  - **Description:** Add root `.gitignore` ignoring `.env*` (except `.env.example`), `node_modules`, `.next`, `tsconfig.tsbuildinfo`; move `ioredis` to `dependencies` (or remove once optional); fix `drizzle-kit` 0.31 scripts in `package.json`; update `drizzle.config.ts` to use `DIRECT_DATABASE_URL` with fallback.
  - **Acceptance criteria:**
    - [ ] `.gitignore` covers `.env`, `.env.local`, `.env.*.local`
    - [ ] `package.json` DB scripts drop deprecated trailing `pg`
    - [ ] `drizzle.config.ts` reads `DIRECT_DATABASE_URL` / `DATABASE_URL` without hardcoded password fallback
  - **Verification:** `pnpm type-check`; inspect `drizzle-kit --help` / config load
  - **Dependencies:** Checkpoint 1
  - **Files likely touched:** `.gitignore`, `package.json`, `drizzle.config.ts`
  - **Estimated scope:** Small (3 files)

- [x] **Task 3: Refactor env validation, `.env.example`, and `ENVIRONMENT_SETUP.md`**
  - **Description:** Update `src/lib/env.ts` to make Redis/AI/AWS optional, add `DIRECT_DATABASE_URL`, `AWS_*`, `REALTIME_*`, `LOG_*`, avoid crashing static/test imports, redact secrets in errors, update `.env.example` placeholders, and write `docs/deployment/ENVIRONMENT_SETUP.md`.
  - **Acceptance criteria:**
    - [ ] Missing `DATABASE_URL` fails fast in DB contexts; missing `REDIS_URL`/`AI_*`/`AWS_*` allowed in single-instance dev
    - [ ] Unit tests verify missing required vars, invalid URLs, invalid numeric ranges, and non-leaking error messages
    - [ ] Zero real credentials or secret values written
  - **Verification:** `pnpm test src/lib/env.test.ts` and `pnpm type-check`
  - **Dependencies:** Task 2
  - **Files likely touched:** `src/lib/env.ts`, `src/lib/env.test.ts`, `.env.example`, `docs/deployment/ENVIRONMENT_SETUP.md`
  - **Estimated scope:** Medium (4 files)

- [x] **Task 4: Harden `src/database/index.ts` for Supabase & EC2 workers**
  - **Description:** Configure proper SSL/TLS handling, bounded pool sizing (configurable via env for serverless vs EC2 worker), typed `withTransaction` (`drizzle<typeof schema>`), `pool.on('error')` logging, and graceful shutdown helper.
  - **Acceptance criteria:**
    - [ ] `tx.query.*` has full schema type inference inside `withTransaction`
    - [ ] TLS enabled for remote Supabase URLs (no blind `rejectUnauthorized: false` in production)
    - [ ] Pool lifecycle helper closes cleanly on shutdown
  - **Verification:** `pnpm type-check` and `pnpm test src/database/index.test.ts`
  - **Dependencies:** Task 3
  - **Files likely touched:** `src/database/index.ts`, `src/database/index.test.ts`
  - **Estimated scope:** Small (2 files)

## Checkpoint 2: Foundation Check
- [ ] `pnpm type-check` passes
- [ ] All unit tests (including env + DB helper + existing 187 cricket tests) pass

## Phase 3: Reconciled Drizzle Schema & Initial Migration
- [x] **Task 5: Identity, audit, master, and match/cycle schemas**
  - **Description:** Update/create Drizzle schemas for `users`, `user_roles`, `admin_audit_logs`, `team`, `venue`, `player`, `matches` (with `last_event_sequence`, `format`, `current_cycle_id`, approved `"demo"` id strategy), `match_cycles`, `match_teams`, `match_squads`, `match_tosses`, `match_results`.
  - **Acceptance criteria:**
    - [ ] `UNIQUE (match_id, cycle_number)` enforced; `user_roles` supports `fan` / `admin`
    - [ ] `ON DELETE RESTRICT` on historical match parents; no circular `fixtures.match_id`
  - **Verification:** `pnpm type-check`
  - **Dependencies:** Checkpoint 2
  - **Files likely touched:** `src/database/schema/identity.ts`, `src/database/schema/match.ts`
  - **Estimated scope:** Medium (2 files)

- [x] **Task 6: Scoring schemas (`innings`, `deliveries`, `delivery_wickets`)**
  - **Description:** Fix `innings` (support > 2 innings for Test/cycles, integer `legal_balls`), `deliveries` (remove broken `ball_in_over 1..6`, `no_extras_with_result`, `valid_wickets`; add `cycle_id`, `idempotency_key`, `legal`, `total_runs`, `bowler_conceded_runs`, composite FKs, fix `legBys` typo), and add `delivery_wickets`.
  - **Acceptance criteria:**
    - [ ] Illegal delivery at ball 0 of over allowed; run-out on wide/no-ball allowed
    - [ ] `UNIQUE (innings_id, delivery_order)` and scoped idempotency unique key enforced
    - [ ] No duplicate `FormatConfig` enum created
  - **Verification:** `pnpm type-check`
  - **Dependencies:** Task 5
  - **Files likely touched:** `src/database/schema/delivery.ts`
  - **Estimated scope:** Small (1 file)

- [x] **Task 7: Canonical events, outbox, work items & correction logs**
  - **Description:** Add `match_events` (`UNIQUE (match_id, sequence)`), upgrade `outbox_events` (unique `event_id` ref, `processing_status`, `attempt_count`, `available_at`, `locked_at`, `lease_expires_at`, `published_at`, `last_error`), add shared `work_items`, and add `data_correction_logs`.
  - **Acceptance criteria:**
    - [ ] Zero duplicated canonical event payload inside `outbox_events`
    - [ ] Indexes support `(match_id, sequence)` replay, `(processing_status, available_at)` claiming, and `(status, available_at)` work claiming
  - **Verification:** `pnpm type-check`
  - **Dependencies:** Task 6
  - **Files likely touched:** `src/database/schema/events.ts`, `src/database/schema/index.ts`
  - **Estimated scope:** Small (2 files)

- [x] **Task 8: Predictions, points ledger, leaderboards, chat & AI record schemas**
  - **Description:** Replace broken `EXISTS (...)` `CHECK` constraints in `prediction.ts` with `prediction_rounds`, `predictions` (`UNIQUE (prediction_round_id, user_id)`), `prediction_results`, `points_ledger` (scoped idempotency), `match_leaderboard_entries`, plus `chat_messages`, `chat_moderation_records`, `ai_commentary`, `ai_ask_requests`, `ai_usage_records`.
  - **Acceptance criteria:**
    - [ ] Zero SQL subqueries in `CHECK` constraints; zero duplicate constraint names
    - [ ] `points_ledger` uses `ON DELETE RESTRICT` and unique `idempotency_key`
  - **Verification:** `pnpm type-check`
  - **Dependencies:** Task 5
  - **Files likely touched:** `src/database/schema/prediction.ts`, `src/database/schema/community.ts`, `src/database/schema/index.ts`
  - **Estimated scope:** Medium (3 files)

- [x] **Task 9: Generate & review Drizzle migration + schema tests + demo seed**
  - **Description:** Run `pnpm db:generate`, manually inspect generated SQL for destructive ops, valid `CHECK`s, composite FKs, and indexes; replace placeholder `src/database/schema.test.ts` with real constraint/metadata tests; create idempotent `src/database/seeds/demo.ts` (and wire `package.json` `db:seed`).
  - **Acceptance criteria:**
    - [ ] Generated SQL has zero `DROP`/`TRUNCATE`, zero subquery `CHECK`s, and passes review
    - [ ] Schema tests verify tables, unique keys, FKs, and check definitions
    - [ ] Seed script creates `"demo"` teams/players/match/cycle 1 idempotently
  - **Verification:** `pnpm db:generate`, `pnpm test src/database/schema.test.ts`, and (only if isolated dev DB approved) `pnpm db:migrate`
  - **Dependencies:** Tasks 5–8
  - **Files likely touched:** `src/database/migrations/*`, `src/database/schema.test.ts`, `src/database/seeds/demo.ts`, `package.json`
  - **Estimated scope:** Medium (4+ files)

## Checkpoint 3: Schema & Migration Gate
- [ ] All schema tests and `pnpm type-check` pass; generated SQL reviewed and approved before applying to any DB.

## Phase 4: Transactional Scoring, Outbox, Jobs, Replay & Fixes
- [x] **Task 10: Transactional delivery service & sequence allocator**
  - **Description:** Apply approved targeted cricket-engine bug fixes (if approved in Checkpoint 1) and implement `src/server/services/delivery-service.ts` performing lock → idempotency check → `UPDATE matches SET last_event_sequence = last_event_sequence + 1 ... RETURNING` → insert `deliveries`/`delivery_wickets` → update `innings` → insert `match_events` → insert `outbox_events` atomically in one transaction.
  - **Acceptance criteria:**
    - [ ] Concurrent deliveries never collide on `sequence` or lose updates
    - [ ] Rollback on error leaves `last_event_sequence`, `innings`, `match_events`, and `outbox_events` unchanged
    - [ ] Duplicate `idempotency_key` returns existing result safely
  - **Verification:** `pnpm test src/server/services/delivery-service.test.ts` + full cricket test suite
  - **Dependencies:** Checkpoint 3
  - **Files likely touched:** `src/server/services/delivery-service.ts`, `src/database/repositories/delivery.repo.ts`, `src/server/services/delivery-service.test.ts` (+ approved engine fixes)
  - **Estimated scope:** Medium (3–5 files)

- [x] **Task 11: Outbox claim/retry worker & `work_items` persistence**
  - **Description:** Implement repository/service functions using `FOR UPDATE SKIP LOCKED` in short claim transactions (no network I/O held inside TX), lease expiry recovery, exponential backoff + jitter, bounded retries, dead-letter marking, and idempotent completion.
  - **Acceptance criteria:**
    - [ ] Two concurrent workers never claim the same pending record
    - [ ] Expired leases are safely reclaimed; stale workers cannot overwrite completed records
  - **Verification:** `pnpm test src/database/repositories/outbox.repo.test.ts`
  - **Dependencies:** Task 10
  - **Files likely touched:** `src/database/repositories/outbox.repo.ts`, `src/database/repositories/work-item.repo.ts`, `src/database/repositories/outbox.repo.test.ts`
  - **Estimated scope:** Medium (3 files)

- [x] **Task 12: Bounded event replay query service**
  - **Description:** Implement cursor-validated, paginated, match-scoped replay query (`sequence > since ORDER BY sequence ASC LIMIT <= maxPageSize`) reading from `match_events` / `deliveries` without relying on Redis.
  - **Acceptance criteria:**
    - [ ] Handles empty history, `since=0`, `since=lastSeq`, behind-tail, negative, non-integer, future cursor, and pagination cleanly
  - **Verification:** `pnpm test src/database/repositories/replay.repo.test.ts`
  - **Dependencies:** Task 10
  - **Files likely touched:** `src/database/repositories/replay.repo.ts`, `src/database/repositories/replay.repo.test.ts`
  - **Estimated scope:** Small (2 files)

- [x] **Task 13: Fix `rate-limiter.ts` bug & align `health`/`login` API contracts (as approved)**
  - **Description:** Fix `RateLimiterRes` returning `isLimited: false` in `src/lib/rate-limiter.ts`, make Redis optional (with PG/in-memory single-instance fallback), and update `health` / `login` envelopes if approved in Checkpoint 1.
  - **Acceptance criteria:**
    - [ ] Exceeding rate limit returns `isLimited: true` with positive `retryAfter`
    - [ ] Works without Redis in single-instance dev mode
  - **Verification:** `pnpm test src/lib/rate-limiter.test.ts`
  - **Dependencies:** Task 3
  - **Files likely touched:** `src/lib/rate-limiter.ts`, `src/lib/rate-limiter.test.ts` (+ `health`/`login` routes if approved)
  - **Estimated scope:** Small (2–4 files)

## Checkpoint 4: Transactional & Service Gate
- [ ] All DB, transaction, outbox, replay, rate-limiter, and cricket regression tests pass.

## Phase 5: AWS Documentation & Final Audit
- [x] **Task 14: Write database & AWS deployment reference documentation**
  - **Description:** Produce implementation-accurate docs with Mermaid diagrams without duplicating existing docs: `DATABASE_SCHEMA_REFERENCE.md`, `DATABASE_RELATIONSHIPS.md`, `DATABASE_TRANSACTION_FLOWS.md`, `MIGRATION_GUIDE.md`, `DATABASE_TESTING_REPORT.md`, `AWS_INFRASTRUCTURE_GUIDE.md`, `BACKUP_AND_RECOVERY.md`.
  - **Acceptance criteria:**
    - [ ] Every table/constraint/transaction matches implemented code verbatim
    - [ ] S3 security, IAM roles, Supabase backup vs S3 export, and 100k-fan unmeasured disclaimer documented
  - **Verification:** Verify relative Markdown links across updated docs
  - **Dependencies:** Checkpoint 4
  - **Files likely touched:** `docs/database/*`, `docs/deployment/*`
  - **Estimated scope:** Large (docs-only, split into 2 passes if needed)

- [x] **Task 15: Final verification & `FINAL_DATABASE_IMPLEMENTATION_AUDIT.md`**
  - **Description:** Execute `pnpm type-check`, `pnpm lint`, `pnpm test`, and report exact pass/fail output in `docs/database/FINAL_DATABASE_IMPLEMENTATION_AUDIT.md` covering A–K requirements.
  - **Acceptance criteria:**
    - [ ] Exact commands and actual pass/fail counts recorded
    - [ ] Remaining work honestly categorized (implemented / partial / deferred / blocked)
    - [ ] Zero fabricated test/load/100k-fan claims
  - **Verification:** Actual command outputs saved and summarized
  - **Dependencies:** Task 14
  - **Files likely touched:** `docs/database/FINAL_DATABASE_IMPLEMENTATION_AUDIT.md`
  - **Estimated scope:** Small (1 doc)

## Checkpoint 5: Complete
- [x] Definition of Done verified with real command evidence.

## Phase 9: Core Vertical Slice APIs & Realtime Infrastructure
- [x] Shared JWT/RBAC helper (`src/server/auth/jwt.ts`) & `POST /api/auth/signup` (`src/server/services/auth-service.ts`, `src/app/api/auth/signup/route.ts`)
- [x] `GET /api/matches` (`src/server/services/match-service.ts`, `src/app/api/matches/route.ts`)
- [x] `POST /api/matches/:id/simulate` (`src/server/services/simulator-control-service.ts`, `src/app/api/matches/[id]/simulate/route.ts`)
- [x] WebSocket server (`ws` 8.23.4), 12-step `RoomHub`, `OutboxDispatcher`, and deterministic `SimulatorWorker`
- [x] Unit & local `ws` tests (`19/19` files, `237/237` tests passed, `0` TS errors)
- [x] Phase 9 report (`docs/deployment/PHASE_09_CORE_VERTICAL_SLICE.md`)
- [ ] Run `0001_lock_public_api_access.sql` & `tests/integration/phase9-vertical-slice.ts` against the isolated **dev** DB (`eu-north-1`) once dev `.env` is active (never against prod)

## Phase 10: Frontend Foundation
- [x] Root layout, metadata, fonts (`Bebas Neue` + `Source Sans 3`), `globals.css`, `loading.tsx`, `error.tsx`, `not-found.tsx`
- [x] Design-system tokens (`#DC2626`, `1200px` max width) & removed missing `tailwindcss-animate` plugin in `tailwind.config.ts`
- [x] Reusable UI components (`Navbar`, `Footer`, `Badge`, `Button`, `EmptyState`, `ErrorState`, `MatchCardSkeletonGrid`, `MatchCard`)
- [x] Homepage `/` (`MatchCentreClient`) connected strictly to `GET /api/matches` (zero mock data, status/format filters, loading/empty/error states)
- [x] Auth pages `/login` & `/signup` (`AuthForm`) connected to `POST /api/auth/login` & `POST /api/auth/signup` relying on `HttpOnly` cookie (no `localStorage` JWT)
- [x] Match details foundation `/matches/[id]` (`MatchDetailClient`) connected to `GET /api/matches` + `GET /api/matches/:id/balls` (future modules marked Planned)
- [x] Verified `pnpm type-check` (`0` errors), `pnpm test` (`19/19`, `237/237`), `pnpm build` (exit `0`, 11 routes), and live HTTP checks on all routes
- [ ] Remaining future work: live WebSocket hookup in `/matches/[id]`, authenticated `/api/auth/me` header state + logout button, full scorecard/predictions/leaderboard/chat UI, and cleanup of empty accidental dirs `src/{error.tsx,globals.css,layout.tsx,loading.tsx,providers.tsx}`

## Phase 11: Complete Non-AI Backend Platform
- [x] Phase 0 backend audit (`docs/backend/BACKEND_COMPLETION_AUDIT.md`)
- [x] Fixed `PlayerStats.ts` & `Target.ts` bugs; added pure `matchLifecycle.ts` + tests
- [x] 3-second configurable deterministic simulator (`config.ts`, `delivery-generator.ts`, `stop`/`configure`, innings transitions, `match_results`, drift metrics)
- [x] Complete match management, scorecard, innings, overs, timeline, manual delivery, teams & players APIs
- [x] Free-to-play prediction system, atomic settlement, `points_ledger`, match & global leaderboards
- [x] Chat + deterministic rule-based moderation (zero AI) + admin delete + user report + WS broadcasts
- [x] `/api/auth/logout`, `/api/auth/me`, CSRF helper, metrics registry, and full backend docs (`API_REFERENCE.md`, `BACKEND_ARCHITECTURE.md`, `OPERATIONS.md`, `FAILURE_RECOVERY.md`, `COMPLETE_BACKEND_IMPLEMENTATION_REPORT.md`)
- [x] Verified `pnpm type-check` (`0` errors), `pnpm test` (`23/23`, `250/250`), `pnpm build` (exit `0`, 28 API routes + 4 UI pages)
- [ ] Run live end-to-end DB suite & 3-second interval drift measurement against isolated **dev** Supabase (`eu-north-1`, `ALLOW_DEV_DB_TESTS=true`) once dev `.env` is active (never against prod)

## Phase 12: Dark/Light/System Theme System & Responsive Frontend
- [x] Semantic Light & Dark CSS variables in `src/app/globals.css` + `kb.*` tokens in `tailwind.config.ts`
- [x] `ThemeProvider` (`light`/`dark`/`system`, `localStorage`, zero WS reconnect) + synchronous `THEME_INIT_SCRIPT` in `src/app/layout.tsx`
- [x] Accessible `ThemeToggle` visible on both desktop and mobile in `Navbar.tsx`
- [x] Updated `Badge`, `States`, `Footer`, `loading`, `MatchCard`, `MatchCentreClient`, `MatchDetailClient` (scrollable tabs & tables + mobile Send `aria-label`), `AdminConsoleClient`, and `AuthForm`
- [x] Fixed `tests/e2e/krikbuzz-live.e2e.ts` tab selector (`Chat (N)`) & verified `4/4` Playwright E2E tests (`30.6s`, 30/30 zero-overflow viewport×route checks)
- [x] Visually inspected all 8 settled screenshots in `docs/frontend/screenshots/`
- [x] Verified `pnpm type-check` (`0` errors), `pnpm test` (`23/23`, `250/250`), and `pnpm build` (exit `0`)
- [x] Created `docs/frontend/RESPONSIVE_THEME_IMPLEMENTATION_REPORT.md`

## Phase 13: Gnani Evon API Integration & AI Lab
- [x] Added `GNANI_*` env validation (`src/lib/env.ts`, `.env.example`) accepting empty fallback & treating placeholders as unconfigured
- [x] Built centralized server-only provider (`src/ai/gnani/{types,account-manager,client}.ts`) with bounded retry, timeout, strict Zod parsing, secret stripping, and future-ready failover slot
- [x] Added `ai_test` rate limiter (`10/min` per admin) & admin-only `POST /api/ai/test`
- [x] Built responsive `/admin/ai-lab` UI + link from `/admin`
- [x] Verified mocked unit tests (`18/18` Gnani+env; full suite `24/24`, `263/263`), `pnpm type-check` (`0` errors), and `pnpm build` (exit `0`)
- [x] Verified live Gnani Evon (`evon-v3.5`) API smoke test (`HTTP 200`, `3899 ms`, `693` tokens) & raised default `max_tokens` to `1200`
- [x] Verified live Chromium `/admin/ai-lab` E2E (`HTTP 200`, `4238 ms`, `929` tokens, `1176` chars, `0 px` overflow at `1366` & `375`) + inspected screenshots
- [x] Created `docs/ai/GNANI_API_INTEGRATION_REPORT.md`

## Phase 14: AI Foundation & Batched Commentary Agent
- [x] Wrote mandatory repository discovery report and implementation plan.
- [x] Added shared AI provider interface, Gnani adapter, bounded execution layer, versioned commentary prompts, and strict Zod output schema.
- [x] Added authoritative persisted match context builder and output grounding checks for unsupported names, boundaries, sixes, and wickets.
- [x] Added async `AiCommentaryWorker` using existing `work_items` leases, retries/dead-letter handling, idempotent delivery persistence, usage records, and graceful shutdown.
- [x] Added `commentary.created` outbox persistence and match-room WebSocket event `commentary.v1`; retained existing score ball events.
- [x] Added additive migrations `0003`–`0005` for batch ranges, usage latency/retry metadata, and lifecycle cursor; applied to the confirmed local `krikbuzz_live_dev` DB.
- [x] Added four-delivery batching, early priority triggers, per-innings cursor/idempotency, lifecycle completion triggers, history API, and paginated reconnect recovery.
- [x] Verified deterministic local DB E2E for normal batches, wicket priority, retries, dedupe, usage, and two authenticated fan subscribers.
- [x] Verified one live Gnani batch from persisted local deliveries through commentary persistence and two WebSocket subscribers.
- [x] Verified full suite (`30/30` files, `289/289` tests), `pnpm type-check`, and successful `pnpm build`.
- [x] Confirmed production CSP permits `wss:` only and local `ws://` sources remain development-only.
- [x] Local Match Centre browser E2E passed at 375px and 1366px; no production browser test was run.

## Phase 15: AI Cricket Analyst & Multilingual Ask the Match
- [x] Audit report written (`docs/ai/AI_ANALYST_AND_ASK_MATCH_AUDIT.md`)
- [x] Shared Cricket Intelligence Service + pure analytics + fuzzy/Devanagari entity resolver (`src/ai/shared/intelligence/*`)
- [x] Language/script detection, Romanized Hindi/Hinglish normalization, prompt-injection guard, usage tracker (`src/ai/shared/language/*`, `src/ai/shared/reliability/*`)
- [x] Additive Drizzle schema & migration `0006_ai_analyst_and_ask_match.sql` with RLS + revokes (applied to local `krikbuzz_live_dev` only)
- [x] AI Cricket Analyst agent + API (`GET/POST /api/matches/[id]/analysis`) + `AiAnalystPanel.tsx`
- [x] Multilingual Ask the Match agent + APIs (`POST /ask`, `GET /ask/conversations`, `GET /ask/conversations/[conversationId]`) + `AskMatchPanel.tsx`
- [x] Rate limits (`ai_analyst`, `ai_ask`) added in `src/lib/rate-limiter.ts`
- [x] Unit & multilingual acceptance tests passing (`34/34` files, `343/343` tests, `0` Vitest type errors)
- [x] Local PostgreSQL integration test passed (migration `0006`, RLS, Analyst dedupe, 6 Ask turns, strict cross-user `404` isolation)
- [x] Controlled real Gnani Evon (`evon-v3.5`) smoke test executed (`analyst_live`, `ask_en`, `ask_deva` passed; `ask_roman`/`ask_mixed` factually accurate with Devanagari output caught by script guardrail)
- [x] Final report written (`docs/ai/AI_ANALYST_AND_ASK_MATCH_IMPLEMENTATION.md`)
- [ ] Re-run `pnpm type-check`, `pnpm build`, and Playwright browser E2E after unrelated concurrent edit in `src/components/match/MatchCentreClient.tsx:137` is fixed
