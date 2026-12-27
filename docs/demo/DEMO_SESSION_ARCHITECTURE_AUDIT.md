# Krikbuzz Live — Production-Safe Demo Session Management Audit

**Date:** 2026-12-26  
**Scope:** Phase 0 architecture audit before implementing permanent, production-safe Demo Session Management around the existing simulator, match lifecycle, AI agents, realtime outbox, and Match Centre.  
**Production Safety:** Read-only inspection of source code and isolated local PostgreSQL (`127.0.0.1:5433/krikbuzz_live_dev`). Zero production access.

---

## 1. Current Simulator Architecture

- **Control service:** `src/server/services/simulator-control-service.ts` (`controlMatchSimulationTransaction`) manages `simulator_states` (`idle | active | paused`), increments `ownership_generation`, locks `simulator_states -> matches`, writes `admin_audit_logs`, and enqueues `simulator_tick` work items.
- **Worker:** `src/jobs/workers/simulator-worker.ts` (`SimulatorWorker`) claims `simulator_tick` work items via `FOR UPDATE SKIP LOCKED`, verifies `desired_status = 'active'` and `ownership_generation`, generates proposed deliveries via pure `generateProposedDelivery()`, persists exclusively through authoritative `recordDeliveryTransaction()` (which re-checks `simulatorLease`), handles automatic 1st→2nd innings transition, completes matches with `match_results`, and schedules the next tick (`DEFAULT_SIMULATOR_INTERVAL_MS = 3000`).
- **Delivery service:** `src/server/services/delivery-service.ts` enforces canonical lock order (`simulator_states -> matches -> innings`), `CHECK` constraints, idempotency, `match_events`, `outbox_events`, `commentary_evaluate`, and `prediction_settle` work items.
- **Standalone worker runtime:** `src/jobs/workers/main.ts` hosts `SimulatorWorker`, `AiCommentaryWorker`, and `AiAnalystWorker` outside Next.js serverless routes.

## 2. Current Demo Match Lifecycle (Verified in Local DB)

| `public_id` | `source` | `match_status` | `current_cycle_id` | `last_event_sequence` | `simulator_states.desired_status` |
|---|---|---|---|---|---|
| `demo` | `simulator` | `completed` | cycle #1 (`completed`) | `260` | `idle` |
| `upcoming-t20` | `simulator` | `completed` | cycle #1 (`completed`) | `292` | `idle` |

**Critical Gap:** Both seeded demo matches have finished cycle #1. Calling the existing `/simulate { action: 'start' }` reuses the completed cycle instead of creating a new isolated cycle (`cycle_number + 1`) and fresh innings 1.

## 3. Existing Match, Cycle, Innings & Ownership Relationships

- `matches.id` (UUID PK), `matches.public_id` (unique text), `matches.source` (`simulator | provider`), `matches.current_cycle_id`, `matches.last_event_sequence` (monotonic, never resets).
- `match_cycles`: unique `(match_id, cycle_number)`, unique `(id, match_id)` supporting composite FKs across `innings`, `deliveries`, `match_events`, `prediction_rounds`, `points_ledger`, `match_leaderboard_entries`, `ai_commentary`, `ai_match_analyses`, `ai_ask_conversations`, and `ai_voice_interactions`.
- **Gap:** `matches` has no explicit `is_demo` boolean flag. Classification must NOT infer demo eligibility from `public_id = 'demo'`.

## 4. Existing AI Integration Points & Cycle Isolation

| Agent | Cycle/Session Scoping | Risk / Action |
|---|---|---|
| Commentary (`ai_commentary`) | Keyed to `(cycle_id, match_id, innings_id)` | Already cycle-isolated! Starting a new `match_cycles` row automatically separates commentary history. |
| Cricket Analyst (`ai_match_analyses`) | `getLatestAnalysis`/`listMatchAnalyses` filter by `cycleId` | Already cycle-isolated! Previous session analyses remain inspectable under the old cycle. |
| Ask the Match (`ai_ask_conversations`) | `ask.service.ts` detects `conversation.cycleId !== snapshot.match.cycleId` and starts a fresh thread | Already cycle-isolated! |
| Voice (`ai_voice_interactions`) | Composite FK `(cycle_id, match_id)` + delegates to `askTheMatch()` | Already cycle-isolated! |

## 5. Existing Predictions, Chat & Leaderboard Data Models

- `prediction_rounds`, `points_ledger`, `match_leaderboard_entries`: scoped per `(match_id, cycle_id)` — restarting with a new `cycle_id` automatically keeps prior session predictions & match leaderboards intact!
- **CRITICAL BUG FOUND (`src/server/services/leaderboard-service.ts`):** `getGlobalLeaderboard()` aggregates `points_ledger` across **ALL** matches without excluding demo/simulator matches! Fix: filter `matches.is_demo = false AND matches.source = 'provider'` in `getGlobalLeaderboard()` so demo predictions NEVER pollute real competition standings.
- `chat_messages`: match-scoped (`match_id`). Demo chat naturally stays on the demo match ID, completely separate from real match chat rooms.

## 6. Existing Realtime Events

- `match_event_type` enum currently includes `match.started`, `match.cycle.started`, `innings.started`, `delivery.recorded`, `over.completed`, `wicket.fallen`, `innings.completed`, `match.completed`, `prediction.settled`, `chat.posted`, `commentary.created`, `analyst.insight.{created,updated,stale}`.
- **Gap:** No `demo.session.*` events in enum, `messages.ts`, `outbox-dispatcher.ts`, or `useMatchStream.ts`.

## 7. Production Safety Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Simulator runs on a real match | Explicit `matches.is_demo = true` AND `matches.source = 'simulator'` enforced in both policy and worker |
| Two coordinators start duplicate demos | `pg_advisory_xact_lock` + PostgreSQL partial unique index `demo_sessions_one_active_slot_idx` |
| Old worker writes deliveries after Stop/Restart | Every `simulator_tick` payload carries `demoSessionId`, `cycleId`, `ownershipGeneration`; Stop/Restart bumps `ownership_generation` + updates `demo_sessions.status`; worker & `recordDeliveryTransaction` reject mismatches |
| Demo points leak into global leaderboard | Fix `getGlobalLeaderboard()` to exclude `is_demo = true` and `source = 'simulator'` matches |
| Restart deletes old deliveries/AI data | Restart creates a new `match_cycles` row (`max + 1`), fresh innings 1, and new `demo_sessions` row — zero `DELETE`/`TRUNCATE` |
| Fan accesses coordinator APIs | Server-side `requireAdminUser()`, CSRF check, Zod validation, `demo_control` rate limit on all `/api/admin/demo-session/**` routes |
| Worker crash leaves stale `running`/`starting`/`stopping` session | `recoverInterruptedDemoSessions()` reconciles orphaned sessions safely on worker startup |

## 8. Required Changes

### Database (Additive Migration `0008_demo_session_management.sql`)
- Add `is_demo boolean NOT NULL DEFAULT false` to `matches` + index `matches_source_demo_idx`.
- Set `is_demo = true` only on existing seeded `source = 'simulator' AND public_id = 'demo'` row.
- Add `demo.session.{created,started,stopping,stopped,completed,failed}` to `match_event_type`.
- Create `demo_sessions` table with explicit status CHECK, non-negative generation/session_number CHECKs, composite `(cycle_id, match_id)` FK, `ON DELETE RESTRICT`, partial unique index enforcing one active session per slot, deny-by-default RLS, and `REVOKE ALL FROM PUBLIC, anon, authenticated`.

### Backend (`src/server/demo/`)
- `demo-session.schemas.ts` — Zod schemas & typed DTOs.
- `demo-session.lifecycle.ts` — pure state machine & transition validator.
- `demo-session.policy.ts` — explicit `source === 'simulator' && isDemo === true` eligibility check.
- `demo-session.events.ts` — transactional outbox publisher for `demo.session.*`.
- `demo-session.repo.ts` — explicit-`tx` repository + advisory lock helper.
- `demo-session.service.ts` — `getCurrentDemoSession`, `getDemoSessionHistory`, `startDemoSession`, `stopDemoSession`, `restartDemoSession`, `recoverInterruptedDemoSessions`.

### Simulator, Leaderboard & Realtime
- `src/jobs/workers/simulator-worker.ts` — enforce `is_demo`, active `demo_sessions.status === 'running'`, `demoSessionId` match, mark session `completed` atomically on match completion, invoke startup recovery once.
- `src/server/services/leaderboard-service.ts` — exclude demo/simulator matches from `getGlobalLeaderboard()`.
- `src/realtime/{protocol/messages.ts,publishers/outbox-dispatcher.ts}` + `src/lib/realtime/useMatchStream.ts` — additive `demo.session.v1` event.

### API Routes
- `GET /api/admin/demo-session`
- `GET /api/admin/demo-session/history`
- `POST /api/admin/demo-session/start`
- `POST /api/admin/demo-session/stop`
- `POST /api/admin/demo-session/restart`

### Frontend (`src/components/demo/`)
- `DemoModeControl.tsx` mounted in top-right of `Navbar.tsx` (admin-only, completely hidden for fans/guests).
- Start Demo modal, Stop confirmation modal, Restart confirmation modal, live status dropdown (`DEMO LIVE`), and compact Session History view.

## 9. Test Strategy

1. Pure unit tests: state machine transitions, eligibility policy, ID/idempotency rules.
2. Local PostgreSQL integration tests (`127.0.0.1:5433/krikbuzz_live_dev`): migration `0008`, RLS, partial unique constraint, start/duplicate-start/stop/restart/history, concurrent requests, global leaderboard exclusion, real/completed match snapshot invariance.
3. Simulator integration tests: tick claims correct `demoSessionId`/`cycleId`, generates deliveries through authoritative scoring engine, stops cleanly after Stop, old worker fenced out after Restart.
4. AI integration check: new session cycle isolates Commentary/Analyst/Ask/Voice context from previous cycle.
5. Playwright E2E with 2 independent contexts (Admin/Coordinator + Fan + concurrent coordinators): UI visibility, direct fan API `403`, start/view/stop/restart/history, responsive mobile & desktop.
6. Regression gates: `pnpm type-check`, `pnpm test`, `pnpm build`.

## 10. Files Expected to Change

- `src/database/schema/{enums.ts,match.ts,demo.ts,index.ts}`
- `src/database/migrations/0008_demo_session_management.sql` + `meta/_journal.json`
- `src/server/demo/*.ts`
- `src/server/services/leaderboard-service.ts`
- `src/jobs/workers/simulator-worker.ts`
- `src/lib/rate-limiter.ts`
- `src/realtime/{protocol/messages.ts,publishers/outbox-dispatcher.ts}` + `src/lib/realtime/useMatchStream.ts`
- `src/app/api/admin/demo-session/**/*.ts`
- `src/components/demo/DemoModeControl.tsx` + `src/components/layout/Navbar.tsx`
- `src/server/demo/demo-session.test.ts`, `tests/integration/demo-session-local-e2e.ts`, `tests/e2e/demo-session.e2e.ts`
