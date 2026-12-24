# Phase 0 — Database & Repository Discovery Report

**Date:** 2026-12-23
**Mode:** Strictly Read-Only Audit (zero code, schema, migration, or config changes made)
**Target Architecture:** Krikbuzz Live — Complete Database & Cloud Architecture V3 (Hybrid Supabase PostgreSQL + Drizzle ORM + AWS EC2 + AWS S3)

---

## 1. Existing Repository Architecture & Stack

| Component | Actual Repository Evidence | Status |
|---|---|---|
| **Runtime & PM** | Node `v22.23.5`, pnpm `9.15.9` | Confirmed |
| **Framework** | `next@14.2.20`, `react@18.3.1`, `typescript@5.5` (strict mode, path aliases `@/*`, `@schema/*`) | Confirmed |
| **Database / ORM** | `pg@8.13.0`, `drizzle-orm@0.39.2`, `drizzle-kit@0.31.1` (note minor version skew) | Confirmed |
| **Validation / Auth / Logs** | `zod@3.23.8`, `argon2@0.31.0`, `jsonwebtoken@9.0.2`, `pino@9.3.0`, `rate-limiter-flexible@2.4.2` | Confirmed |
| **Redis client** | `ioredis@5.4.1` (**bug:** listed under `devDependencies` despite runtime import in `src/lib/rate-limiter.ts`) | Misconfigured |
| **WebSocket lib (`ws`)** | **Absent** from `package.json` (contradicts `PHASE_01_FOUNDATION_REPORT.md` claim of `ws 8.23.4`) | Missing |
| **Git repository** | `git status` exited `128` (`not a git repository`) | No VCS present |
| **`.gitignore`** | **Does not exist** in root while real `.env` file is present (high secret-leak risk once Git is initialized) | Critical gap |
| **Next.js App Router layout** | `src/layout.tsx`, `src/globals.css`, `src/error.tsx`, `src/loading.tsx`, `src/providers.tsx` sit in `src/` instead of `src/app/`; only `api/health` and `api/auth/login` exist under `src/app/api/` | Incomplete |
| **Empty scaffolded dirs** | `src/database/migrations/`, `src/database/repositories/`, `src/database/seeds/`, `src/server/*`, `src/realtime/*`, `src/jobs/*`, `src/ai/*`, `src/app/api/matches/`, `src/app/api/auth/signup/` | Empty |

### Implemented source files (`28` files total under `src/`)
- **API routes (`2`)**: `src/app/api/health/route.ts`, `src/app/api/auth/login/route.ts`
- **Database (`6`)**: `src/database/index.ts`, `src/database/schema/{index,match,delivery,prediction}.ts`, `src/database/schema.test.ts` (placeholder `expect(true).toBe(true)`)
- **Lib & Test setup (`4`)**: `src/lib/{env,logger,rate-limiter}.ts`, `src/test/setup.ts`
- **Cricket domain (`10`)**: `src/cricket/domain/{Delivery,FormatConfig,Innings,Match,Over,PlayerStats,Target,Wicket}.ts`, `src/cricket/engine/scoringEngine.ts`, `src/cricket/rules/T20Rules.ts`
- **Cricket tests (`6`)**: `src/cricket/__tests__/domain/{Delivery,Innings,Match,Over}.test.ts`, `engine/scoringEngine.test.ts`, `rules/T20Rules.test.ts`

---

## 2. Existing Database Tables, Relationships & Critical Defects

**Implemented Drizzle schema files (`src/database/schema/`):** `10` tables exported (`team`, `venue`, `player`, `match`, `innings`, `player_match_stats`, `delivery`, `outbox_event`, `user`, `prediction`, `prediction_leaderboard` — **11 tables total**).

### Critical defects preventing safe migration or correctness

| Table / File | Defect Found in Actual Code | Severity | Impact |
|---|---|---|---|
| `prediction` & `prediction_leaderboard` (`prediction.ts`) | `check('user_match_unique', sql\`EXISTS (SELECT 1 FROM user u WHERE u.id = ${table.userId})\`)` | **Blocker** | PostgreSQL forbids subqueries in `CHECK` constraints; `user` is a reserved keyword; duplicate constraint name across two tables. **Migration will fail on PostgreSQL.** |
| `delivery` (`delivery.ts`) | `ball_in_over BETWEEN 1 AND 6` | **Blocker** | Rejects illegal deliveries (wides/no-balls) before ball 1 (`legalBallInOver = 0`). |
| `delivery` (`delivery.ts`) | `no_extras_with_result`: `NOT (result IN ('wide','no_ball') AND wicket_type IS NOT NULL)` | **High** | Forbids legal cricket rules: stumping/run-out/hit-wicket on wides and run-out on no-balls. |
| `delivery` (`delivery.ts`) | `valid_wickets`: `wicket_type IS NULL OR result = 'wicket'` | **High** | Blocks recording completed runs/extras alongside a run-out. |
| `delivery` (`delivery.ts`) | Only a non-unique index on `(match_id, innings_id, sequence_number)`; **no `UNIQUE (match_id, sequence_number)`** and **no `idempotency_key` / `cycle_id`** | **Blocker** | Allows duplicate sequence numbers and duplicate delivery ingestion. |
| `delivery` (`delivery.ts`) | TypeScript property typo `legBys` (mapped to `leg_byes`); duplicates 5 scalar extra cols + `extras` JSON; missing `legal`, `total_runs`, `bowler_conceded_runs` | **High** | Split representation and drift risk with domain engine. |
| `outbox_event` (`delivery.ts`) | Missing `processing_status`, `attempt_count`, `available_at`, `locked_at`, `lease_expires_at`, `published_at`, `last_error`; `delivery_id` is `NOT NULL` (cannot hold cycle/chat/leaderboard events); no `UNIQUE` event reference | **Blocker** | Cannot act as a transactional outbox worker queue. **Zero application code writes to `outbox_event`.** |
| `match` (`match.ts`) | `id` is `uuid` (cannot hold fixed public string `"demo"` without separate `slug`/`public_id` or `text` PK); no `format`, `current_cycle_id`, or `last_event_sequence` columns | **Blocker** | Breaks PRD `"demo"` match contract, V3 match-global sequence allocator, and multi-format storage. |
| `match` (`match.ts`) | `match_status` enum (`upcoming`, `in_progress`, `on_hiatus`, `completed`, `abandoned`, `cancelled`) mismatches both `Match.ts` (`SCHEDULED`..`NO_RESULT`) and PRD (`scheduled`, `live`, `innings_break`, `completed`, `abandoned`, `interrupted`) | **High** | Three competing status vocabularies across code and docs. |
| `match` (`match.ts`) | `valid_decision`: `decision IN ('bat','field',NULL)` mismatches `TossDecision` (`'bat_first' | 'field_first'`) | **Medium** | SQL `IN (..., NULL)` anti-pattern and enum mismatch. |
| `innings` (`match.ts`) | `number IN (1, 2)` and `UNIQUE (match_id, team_id)` | **High** | Blocks Test matches (4 innings), Super Overs, and repeated demo cycles. |
| `innings` & `player_match_stats` (`match.ts`) | Uses `decimal` for `overs`/`run_rate`; `player_match_stats` has capital-`E` property `Extras` and `UNIQUE (match_id, player_id)` (breaks multi-innings Test stats) | **Medium** | Precision/modeling mismatch; should track authoritative `legal_balls` integer. |
| `user` (`prediction.ts`) | `role` CHECK allows `('viewer','batter','bowler','admin')` instead of `('fan','admin')` | **High** | Contradicts PRD and auth spec RBAC roles. |
| `prediction` (`prediction.ts`) | Betting-style fields (`stake`, `confidence`, `predicted_value` JSON, 10 `prediction_type` enum values) and unused `predictionStatusEnum` | **High** | Does not match PRD over-prediction contract (`prediction_rounds`, `innings`, `over`, `bucket: '0-5'|'6-10'|'11+'`, `prediction_results`, `points_ledger`). |
| Missing V3 / PRD tables | `user_roles`, `match_cycles`, `match_teams`, `match_squads`, `match_tosses`, `match_results`, `delivery_wickets`, `match_events`, `work_items`, `prediction_rounds`, `prediction_results`, `points_ledger`, `match_leaderboard_entries`, `global_leaderboard_entries`, `chat_messages`, `chat_moderation_records`, `ai_commentary`, `ai_ask_requests`, `ai_usage_records`, `admin_audit_logs`, `data_correction_logs` | **Missing** | Required by V3 architecture / PRD `P0`–`P1` workflows (note: only implement approved subset). |

---

## 3. Existing Migrations, Indexes, Transactions & DB Utilities

- **Migrations (`src/database/migrations/`):** **0 migrations generated.**
- **`drizzle.config.ts`:** Connects via `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` instead of `DIRECT_DATABASE_URL` / `DATABASE_URL`; uses `ssl: NODE_ENV === 'production' ? { rejectUnauthorized: false } : false`.
- **`package.json` DB scripts:** `"db:push": "drizzle-kit push pg"`, `"db:migrate": "drizzle-kit migrate pg"`, `"db:generate": "drizzle-kit generate pg"` — outdated `pg` subcommand syntax for `drizzle-kit@0.31.1` (must drop trailing `pg` once updated). `"db:seed": "tsx src/database/seed.ts"` points to a non-existent file.
- **`src/database/index.ts`:**
  - `pool` sets `max: 20, min: 2`, `ssl: rejectUnauthorized: false` in prod and `false` in dev (incompatible with verified TLS / Supabase remote connections in dev; too high `min`/`max` for serverless HTTP lambdas).
  - `withTransaction` types `tx` as `ReturnType<typeof drizzle>` without `<typeof schema>`, dropping typed `tx.query.*` access.
  - Missing `pool.on('error', ...)` handler and graceful `pool.end()` helper.
- **Event & outbox implementation:** Schema stub `outbox_event` exists only in `delivery.ts`. **No repository, service, transaction writer, sequence allocator, or outbox worker exists anywhere in `src/`.**
- **Existing API route mismatches:**
  - `GET /api/health` returns `{ status: 'healthy', checks: ... }` instead of PRD fixed `{ status: 'ok' }` (should split liveness vs `/api/ready`).
  - `POST /api/auth/login` returns `{ status: 'success', data: { user, token } }` instead of PRD fixed `{ token, user }`, uses password `min(8)` (vs `min(10)` in `AUTH_AND_SECURITY.md`), and sets `auth-token` cookie with `sameSite: 'strict'` alongside returning Bearer `token`.
- **Rate limiter bug (`src/lib/rate-limiter.ts`):**
  - Inside `catch (error)`, `if (error instanceof RateLimiterRes)` returns **`isLimited: false`**! In `rate-limiter-flexible`, exceeding quota throws `RateLimiterRes` — this bug lets rate-limited requests pass through!
  - Hard-requires Redis (`new Redis(env.REDIS_URL)`) with no PostgreSQL or optional single-instance fallback.

---

## 4. Environment Configuration Audit (Variable Names Only — No Secret Values Read)

- **`.env` variable names present:** `DATABASE_URL`, `DB_HOST`, `DB_NAME`, `DB_PASSWORD`, `DB_PORT`, `DB_USER`, `JWT_SECRET`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_WS_URL`, `NODE_ENV`, `OPENAI_API_KEY`, `REDIS_URL`.
- **`.env.example` gaps vs V3:**
  - Missing `DIRECT_DATABASE_URL` (for Drizzle migrations vs Supabase pooler `DATABASE_URL`).
  - Missing optional `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_S3_BACKUP_PREFIX`, `AWS_S3_ASSETS_PREFIX`, `REALTIME_*`, `AI_PROVIDER`, `LOG_LEVEL`, `LOG_FORMAT`, `CLOUDWATCH_LOG_GROUP`.
  - Redundant `DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME` alongside `DATABASE_URL`.
  - `src/lib/env.ts` unconditionally requires `OPENAI_API_KEY` and `REDIS_URL` (violates V3 optional-Redis & AI-isolation rules) and runs `envSchema.parse(process.env)` eagerly at import time.

---

## 5. Cricket Domain Engine Integration Points & Bugs Observed (Read-Only)

Note: The cricket domain engine **must NOT be rewritten**, and all 188 existing unit tests currently pass — however, these verified bugs affect database integration and scoring correctness and should be flagged for approval before Phase 3:

1. **Format ID casing:** `FormatConfig.ts` uses lowercase (`'t10'`, `'t20'`, `'odi'`, `'t50'`, `'test'`); V3 proposes uppercase (`T10`, `T20`, `ODI`, `T50`, `TEST`). Choose one canonical casing (or normalize at DB boundary) without creating a second format registry.
2. **Extras field naming:** `Delivery.ts` uses snake_case (`no_balls`, `leg_byes`, `penalty_runs`); older docs (`CRICKET_ENGINE_AND_SIMULATOR.md`, `API_SPECIFICATION.md`) used camelCase (`noBalls`, `legByes`, `penalty`). Reconcile to one contract across DB, engine, REST, and WS.
3. **Over indexing mismatch:** `scoringEngine.ts` uses 0-indexed `over` (`0..19`) and hardcodes `20`/`120` instead of `FormatConfig`; `T20Rules.ts` enforces 1-indexed `over` (`1..20`) and `position` (`1..6`, rejecting illegal extra balls beyond 6).
4. **Cricket law defects:**
   - `Wicket.ts`: `isValidWicketOnFreeHit` allows `bowled`, `caught_keeper`, `hit_wicket`, `obstructing_the_field` and omits `run_out` (inverted T20 law).
   - `PlayerStats.ts`: `calculateBowlingStats` charges `delivery.totalRuns` (includes byes/leg-byes/penalties) and credits all wickets (including `run_out`) to the bowler.
   - `Target.ts`: `determineWinner` swaps `'runs'` and `'wickets'` `resultType` labels.
   - `Delivery.ts` / `Innings.ts`: `calculateStrikeRotation` / `rotateStrike` ignore odd runs on wides/byes/leg-byes/no-balls and always swap striker on wicket (even if non-striker was run out).
5. **Misleading prior completion reports:** `PHASE_01_FOUNDATION_REPORT.md` claims `ws 8.23.4` and `135+ CHECK constraints`; `PHASE_02_COMPLETION_REPORT.md` claims `DeliveryValidator.ts`, `StrikeRotator.ts`, `StatsCalculator.ts`, WebSocket server, and Match Centre UI exist — **none of those exist in the repository.**

---

## 6. Baseline Validation Output (Executed Read-Only)

| Command | Result | Details |
|---|---|---|
| `pnpm type-check` (`tsc --noEmit`) | **PASS** (`EXIT_TYPECHECK=0`) | Zero TypeScript errors |
| `pnpm test` (`vitest run`) | **PASS** (`EXIT_TEST=0`) | `7` test files, `188` passed (`src/database/schema.test.ts` is 1 placeholder test; `187` cricket domain tests pass) |
| Live DB / migration test | **NOT RUN** | No migrations exist; `.env` DB target not verified/mutated in Phase 0 |

---

## 7. Recommended Minimal Implementation Changes (Input to Phase 1)

1. **Do NOT recreate `src/cricket/`**; preserve `FormatConfig.ts` and `Delivery.ts` with targeted, approved fixes for the scoring defects above.
2. **Do NOT deploy Redis, ElastiCache, ALB, Auto Scaling, RDS, Kafka, or EKS** in MVP. Keep Supabase PostgreSQL + Drizzle + 1 EC2 (Docker Compose) + S3 + CloudWatch.
3. **Do NOT create deferred V3 tables yet** (`countries`, `venues`, `competitions`, `competition_seasons`, `competition_stages`, `competition_teams`, `fixtures`, `points_table_entries`, `chat_user_restrictions`, `match_state_snapshots`, `work_attempts`, `idempotency_keys`) unless Phase 1 approval explicitly requests them.
4. **Fix blockers first**: `.gitignore`, `ioredis` dependency placement, `drizzle.config.ts` / `package.json` `drizzle-kit` 0.31 scripts, `src/database/index.ts` TLS & typed `tx`, `src/lib/env.ts` optional Redis/AI + `DIRECT_DATABASE_URL`, and `src/lib/rate-limiter.ts` `RateLimiterRes` bug.
5. **Reconcile schema atomically**: Replace broken `CHECK` subqueries in `prediction.ts`, add `match_cycles`, `match_events`, proper `outbox_events` queue fields, `work_items`, `matches.last_event_sequence`, `matches.public_id` (or `text` id for `"demo"`), `prediction_rounds`/`prediction_results`/`points_ledger`, `chat_messages`/`chat_moderation_records`, `ai_commentary`/`ai_ask_requests`/`ai_usage_records`, and `admin_audit_logs`/`data_correction_logs` — while keeping `delivery` free of broken `CHECK`s.
