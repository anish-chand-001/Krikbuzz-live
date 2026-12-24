# Backend Completion Audit (Phase 0)

**Date:** 2026-12-23
**Active `.env` DB host:** `aws-0-eu-central-1.pooler.supabase.com:6543` (**PRODUCTION** — zero dev/integration writes allowed!)
**AI Policy:** Strictly **OUT OF SCOPE** for this completion stage. Existing `ai_*` tables remain untouched for schema compatibility.

---

## 1. Existing Architecture (Verified On Disk)
- **Framework:** Next.js `14.2.20` App Router + TypeScript `5.5` + `pnpm`.
- **Database:** Supabase PostgreSQL `17.12` + Drizzle ORM `0.39.2` + `drizzle-kit 0.31.1` (`30` tables, `20` enums, `61` FKs, `28` unique, `40` CHECKs, `90` indexes; `0000_init_v3_foundation.sql` + `0001_lock_public_api_access.sql`).
- **Auth:** Custom HS256 JWT (`src/server/auth/jwt.ts`) + Argon2id (`src/server/services/auth-service.ts`) + `HttpOnly` cookie (`auth-token`).
- **Realtime & Workers:** Standalone `ws 8.23.4` server (`src/realtime/server/ws-server.ts`), 12-step `RoomHub`, `OutboxDispatcher` (`FOR UPDATE SKIP LOCKED`), and `SimulatorWorker` (`src/jobs/workers/simulator-worker.ts`).
- **Existing Tests:** `19` Vitest test files, `237` tests passing, `0` TS errors.

## 2. Existing API Routes (7)
| Route | Method | Auth | Status |
|---|---|---|---|
| `/api/health` | `GET` | Public | Implemented (liveness) |
| `/api/ready` | `GET` | Public | Implemented (DB probe) |
| `/api/auth/login` | `POST` | Public | Implemented |
| `/api/auth/signup` | `POST` | Public | Implemented |
| `/api/matches` | `GET` | Public | Implemented |
| `/api/matches/[id]/balls` | `GET` | Public | Implemented |
| `/api/matches/[id]/simulate` | `POST` | Admin | Implemented (missing `stop` & `intervalMs` config) |

## 3. Defects & Gaps Found
### A. Cricket Engine Defects (Phase 1)
1. `src/cricket/domain/PlayerStats.ts:154` — `calculateTeamStats` filtered `d.legal && !d.wicket`, dropping legal wicket deliveries from legal balls, overs, and run rate.
2. `src/cricket/domain/PlayerStats.ts:161` — `requiredRate` used `(target - runs + 1) / overs` (double-adding `+1` and dividing by overs *bowled* instead of overs *remaining*).
3. `src/cricket/domain/Target.ts:78` — `calculateChasingStatus` computed `isLoss: runsRequired < 0` (inverted — passing target means win, not loss).
4. Missing pure derived **scorecard** generator (batting card, bowling card with maidens/economy, fall of wickets, partnerships, over-by-over summaries) and pure **match lifecycle transition** validator & innings/result engine.

### B. Simulator Gaps (Phase 2)
- `simulator-worker.ts` lacked centralized configurable `3000ms` default interval (with min/max validation), `stop` action, per-match speed override, phase-aware probability distributions (powerplay / middle / death / format), drift tracking, and automatic **2nd innings transition + target calculation + match result (`win_by_runs` / `win_by_wickets` / `tie`)**.

### C. Missing Core Backend APIs & Services (Phases 3–9)
- **Auth:** `POST /api/auth/logout`, `GET /api/auth/me`, CSRF Origin check helper for cookie-authenticated mutations.
- **Match Management:** `POST /api/matches`, `GET /api/matches/[id]`, `PATCH /api/matches/[id]`, `POST /api/matches/[id]/toss`, `POST /api/matches/[id]/status`, `GET /api/matches/[id]/scorecard`, `GET /api/matches/[id]/innings`, `GET /api/matches/[id]/overs`, `GET /api/matches/[id]/timeline`, `POST /api/matches/[id]/deliveries` (admin manual scoring), `GET /api/teams`, `POST /api/teams`, `POST /api/players`.
- **Predictions (non-AI, free-to-play):** `POST /api/matches/[id]/predictions`, `GET /api/matches/[id]/predictions/me`, `GET /api/matches/[id]/predictions/stats`, `POST /api/matches/[id]/predictions/rounds` (admin), `POST /api/matches/[id]/predictions/settle` (admin/worker).
- **Points Ledger & Leaderboards:** `GET /api/matches/[id]/leaderboard`, `GET /api/leaderboard/global`, `GET /api/users/me/points`.
- **Chat & Rule-Based Moderation (zero AI):** `GET /api/matches/[id]/chat`, `POST /api/matches/[id]/chat`, `DELETE /api/matches/[id]/chat/[messageId]` (admin hide/remove), `POST /api/matches/[id]/chat/[messageId]/report`.
- **Realtime:** Room unsubscribe support, chat-room broadcasts (`chat`), match lifecycle broadcasts (`match_status`, `innings_started`, `match_completed`), `leaderboard_updated`, WebSocket Origin validation, and correlation/observability metrics.
- **Security & Observability:** Correlation IDs (`x-request-id`), security headers/CSRF helper, structured metrics snapshot endpoint/registry.

## 4. Database & Schema Assessment
- Preserve all **30** existing tables (`0000_init_v3_foundation.sql` + `0001_lock_public_api_access.sql`).
- **Zero schema migrations required** for core completion! Existing tables cover `users`, `user_roles`, `admin_audit_logs`, `teams`, `venues`, `players`, `matches`, `match_cycles`, `match_teams`, `match_squads`, `match_tosses`, `match_results`, `simulator_states`, `innings`, `deliveries`, `delivery_wickets`, `match_events`, `outbox_events`, `work_items`, `data_correction_logs`, `prediction_rounds`, `predictions`, `prediction_results`, `points_ledger`, `match_leaderboard_entries`, `chat_messages`, and `chat_moderation_records`.
- Note on `chat_messages`: `chat_messages_allowed_only` CHECK requires `moderation_status = 'allowed'`, so admin removal/hiding will record an audit entry in `admin_audit_logs` + `chat_moderation_records` and remove the row inside a transaction (or filter via moderation audit record). Actually, deleting a row referenced by `chat_moderation_records` sets `message_id = NULL` (`ON DELETE SET NULL`), preserving the immutable audit history while keeping `chat_messages` clean without requiring a schema migration!
- Note on `simulator_states`: We will keep per-match simulator settings (`intervalMs`, `seed`, `maxConsecutiveFailures`) safely inside `work_items.payload` & `admin_audit_logs` so zero unreviewed schema migrations are needed.

## 5. Exact Implementation Sequence
1. Phase 1: Fix `PlayerStats.ts` & `Target.ts`; add pure `matchLifecycle.ts` & `scorecard.ts` + tests.
2. Phase 2: Build centralized `simulator-config.ts`, phase/format-aware deterministic `delivery-generator.ts`, upgrade `simulator-control-service.ts` (`stop`, speed) & `simulator-worker.ts` (3000ms default, innings transition, result calculation, drift tracking).
3. Phase 3: Build `match-management-service.ts` + match/team/player/toss/status/scorecard/innings/overs/timeline/deliveries APIs.
4. Phase 4–5: Build `prediction-service.ts` (free-to-play, idempotent settlement, `points_ledger`), `leaderboard-service.ts` (match + global + rebuildable projection) + APIs.
5. Phase 6: Build deterministic `moderation-service.ts` (zero AI) + `chat-service.ts` + chat APIs + WebSocket chat broadcast & room unsubscribe.
6. Phase 7–9: Harden `auth` (`logout`, `me`, CSRF/Origin checks, `x-request-id`), `metrics.ts` observability registry, `/health` & `/ready` enhancements.
7. Phase 10–14: Full unit/integration/failure/perf-baseline tests, live dev E2E check status (explicitly guarded against prod), and complete docs (`API_REFERENCE.md`, `OPERATIONS.md`, `FAILURE_RECOVERY.md`, `BACKEND_ARCHITECTURE.md`, `COMPLETE_BACKEND_IMPLEMENTATION_REPORT.md`).
