# Demo Session Management — Implementation Summary

**Status:** Implemented and verified against isolated local PostgreSQL (`127.0.0.1:5433/krikbuzz_live_dev`). **Production migration/deployment NOT executed.**

## Architecture Overview

Built strictly around the existing authoritative cricket engine, `SimulatorWorker`, `match_cycles`, `work_items`, `match_events`/`outbox_events`, and RBAC (`requireAdminUser`):

- **Schema & Migration** ([0008_demo_session_management.sql](file:///media/anish/DEV5/Krikbuzz-live/src/database/migrations/0008_demo_session_management.sql)):
  - Added `matches.is_demo boolean NOT NULL DEFAULT false` + `matches_source_demo_idx`.
  - Explicitly classified only `source = 'simulator' AND public_id = 'demo'` as `is_demo = true`; `upcoming-t20` and real provider matches remain `is_demo = false`.
  - Added `demo_sessions` table ([demo.ts](file:///media/anish/DEV5/Krikbuzz-live/src/database/schema/demo.ts)) with composite FK `(cycle_id, match_id) -> match_cycles(id, match_id)`, `UNIQUE(demo_slot, session_number)`, `UNIQUE(started_by, idempotency_key)`, `CHECK` constraints (`status`, `session_number >= 1`, `ownership_generation >= 0`), and partial unique index `demo_sessions_one_active_slot_idx` enforcing **at most one active session per slot**.
  - Enabled RLS and revoked direct access from `PUBLIC, anon, authenticated`.
  - Extended `match_event_type` enum with `demo.session.{created,started,stopping,stopped,completed,failed}`.
- **Backend Lifecycle Module** (`src/server/demo/`):
  - [demo-session.schemas.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/demo/demo-session.schemas.ts): strict Zod schemas (`.strict()` rejects client-supplied `isAdmin`, `isDemo`, `role`, `sessionStatus`).
  - [demo-session.lifecycle.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/demo/demo-session.lifecycle.ts): pure state machine preventing terminal reactivation (`stopped`/`completed`/`failed` → `running`).
  - [demo-session.policy.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/demo/demo-session.policy.ts): strict eligibility policy requiring `source === 'simulator' && isDemo === true`.
  - [demo-session.events.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/demo/demo-session.events.ts): transactional `match_events` + `outbox_events` publisher inside caller `tx` (zero PII).
  - [demo-session.repo.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/demo/demo-session.repo.ts): `pg_advisory_xact_lock`, cycle/session numbering, history/view loaders.
  - [demo-session.service.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/demo/demo-session.service.ts): `getCurrentDemoSession`, `getDemoSessionHistory`, `startDemoSession`, `stopDemoSession`, `restartDemoSession`, and `recoverInterruptedDemoSessions`.
- **Simulator Worker & Fencing**:
  - [simulator-worker.ts](file:///media/anish/DEV5/Krikbuzz-live/src/jobs/workers/simulator-worker.ts) verifies `demoSessionId` against `matches.isDemo === true`, `demo_sessions.status === 'running'`, `cycleId`, and `ownershipGeneration` before every tick; propagates `demoSessionId` into subsequent `simulator_tick` payloads; transitions session to `completed` on `match.completed`.
  - [main.ts](file:///media/anish/DEV5/Krikbuzz-live/src/jobs/workers/main.ts) calls `recoverInterruptedDemoSessions()` once before starting the poll loop.
- **Feature & Leaderboard Isolation**:
  - Every Start/Restart creates a fresh `match_cycles` row (`cycle_number` monotonically increments) while preserving all previous cycles, deliveries, predictions, chat, commentary, analyst insights, Ask conversations, and Voice interactions intact.
  - [leaderboard-service.ts](file:///media/anish/DEV5/Krikbuzz-live/src/server/services/leaderboard-service.ts) excludes demo matches from global rankings via `INNER JOIN matches m ON m.id = pl.match_id WHERE m.is_demo = false AND m.source = 'provider'`.
- **Protected Admin APIs**:
  - `GET /api/admin/demo-session`
  - `GET /api/admin/demo-session/history`
  - `POST /api/admin/demo-session/start`
  - `POST /api/admin/demo-session/stop`
  - `POST /api/admin/demo-session/restart`
- **Realtime Integration**:
  - Added `demo.session.v1` to [messages.ts](file:///media/anish/DEV5/Krikbuzz-live/src/realtime/protocol/messages.ts), [outbox-dispatcher.ts](file:///media/anish/DEV5/Krikbuzz-live/src/realtime/publishers/outbox-dispatcher.ts), [useMatchStream.ts](file:///media/anish/DEV5/Krikbuzz-live/src/lib/realtime/useMatchStream.ts), and [MatchDetailClient.tsx](file:///media/anish/DEV5/Krikbuzz-live/src/components/match/MatchDetailClient.tsx) (dispatches `krikbuzz:demo-session-event`).
- **Frontend**:
  - [DemoModeControl.tsx](file:///media/anish/DEV5/Krikbuzz-live/src/components/demo/DemoModeControl.tsx) mounted in top-right of [Navbar.tsx](file:///media/anish/DEV5/Krikbuzz-live/src/components/layout/Navbar.tsx). Hidden for guests/fans; supports `Demo Mode` / `Start Demo Again` / `DEMO LIVE` / `Starting Demo...` / `Stopping Demo...`, Start modal, Stop & Restart confirmation dialogs, and Session History with `View` links.

## Files Created

- `src/database/schema/demo.ts`
- `src/database/migrations/0008_demo_session_management.sql`
- `src/server/demo/demo-session.schemas.ts`
- `src/server/demo/demo-session.lifecycle.ts`
- `src/server/demo/demo-session.policy.ts`
- `src/server/demo/demo-session.events.ts`
- `src/server/demo/demo-session.repo.ts`
- `src/server/demo/demo-session.service.ts`
- `src/server/demo/demo-session.test.ts`
- `src/app/api/admin/demo-session/route.ts`
- `src/app/api/admin/demo-session/history/route.ts`
- `src/app/api/admin/demo-session/start/route.ts`
- `src/app/api/admin/demo-session/stop/route.ts`
- `src/app/api/admin/demo-session/restart/route.ts`
- `src/components/demo/DemoModeControl.tsx`
- `tests/integration/demo-session-local-e2e.ts`
- `tests/e2e/demo-session.e2e.ts`

## Files Modified

- `src/database/schema/enums.ts`
- `src/database/schema/match.ts`
- `src/database/schema/index.ts`
- `src/database/migrations/meta/_journal.json`
- `src/lib/rate-limiter.ts` (`demo_control`)
- `src/server/services/leaderboard-service.ts`
- `src/jobs/workers/simulator-worker.ts`
- `src/jobs/workers/main.ts`
- `src/realtime/protocol/messages.ts`
- `src/realtime/publishers/outbox-dispatcher.ts`
- `src/lib/realtime/useMatchStream.ts`
- `src/components/layout/Navbar.tsx`
- `src/components/match/MatchDetailClient.tsx`
