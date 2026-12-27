# Demo Session Management — Deployment Guide

> **Production Safety Notice:** Migration `0008_demo_session_management.sql` has been applied and verified **only** on local PostgreSQL (`127.0.0.1:5433/krikbuzz_live_dev`). Do **NOT** execute against production Supabase without explicit owner approval and a verified backup.

## 1. Pre-Deployment Checklist

- [ ] Confirm production database backup / point-in-time recovery snapshot is available.
- [ ] Verify target `DATABASE_URL` explicitly before running any migration.
- [ ] Confirm `.env` / production environment variables include existing `JWT_SECRET`, `DATABASE_URL`, `NEXT_PUBLIC_WS_URL`, and Gnani secrets (no new required env vars were introduced).
- [ ] Review additive SQL in [0008_demo_session_management.sql](file:///media/anish/DEV5/Krikbuzz-live/src/database/migrations/0008_demo_session_management.sql).

## 2. Migration Order (Requires Owner Approval)

1. Apply `0008_demo_session_management.sql` using the repository's standard Drizzle migration runner (never `db:push`).
2. Verify post-migration state:
   - `SELECT public_id, source, is_demo FROM matches;` — confirm **only** the intended simulator demo match has `is_demo = true`; all real provider matches MUST remain `is_demo = false`.
   - Confirm `demo_sessions` exists with `rowsecurity = true` and `demo_sessions_one_active_slot_idx`.
   - Confirm `match_event_type` includes `demo.session.{created,started,stopping,stopped,completed,failed}`.

## 3. Service Rollout Order

1. Deploy **standalone realtime server** (recognizes `demo.session.v1` in `OutboxDispatcher`).
2. Deploy **standalone worker process** (`SimulatorWorker` with `demoSessionId` fencing + `recoverInterruptedDemoSessions()` startup hook + `AiCommentaryWorker` + `AiAnalystWorker`).
3. Deploy **Next.js web app** (adds `/api/admin/demo-session/**` routes and top-right admin-only `DemoModeControl`).

## 4. Verification After Deployment

1. Confirm unauthenticated `GET /api/admin/demo-session` returns `401`.
2. Confirm a non-admin fan receives `403` and sees no **Demo Mode** button.
3. Confirm an authorized admin sees **Demo Mode**, starts a session, sees `DEMO LIVE`, observes ticks + commentary + analyst + Ask/Voice working on the isolated cycle, stops cleanly, and restarts cleanly.
4. Confirm real matches and global leaderboard remain completely unchanged.

## 5. Rollback / Forward Recovery

- **Application rollback**: Previous Next.js/worker versions safely ignore `demo_sessions` and `matches.is_demo` (all changes are strictly additive with defaults).
- **Emergency stop**: Execute `POST /api/admin/demo-session/stop` as admin, or set `simulator_states.desired_status = 'idle'` and increment `ownership_generation` for the demo match UUID only. Never truncate `demo_sessions`, `match_cycles`, or `deliveries`.
