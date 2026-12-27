# Demo Session Management — Security Review

## Threat Model & Mitigations

| Threat | Mitigation | Enforcement Layer |
| --- | --- | --- |
| Unauthenticated / Fan access to demo controls | `requireAdminUser(request)` reloads user status and `user_roles` from PostgreSQL on every request (returns `401` / `403`). UI returns `null` for non-admins. | Server API + UI |
| CSRF cross-origin lifecycle mutations | `verifyCsrfOrigin(request)` on all `POST /api/admin/demo-session/{start,stop,restart}` handlers. | Server API |
| Client spoofing `isAdmin`, `isDemo`, `role`, `sessionStatus` | All request schemas use Zod `.strict()`; eligibility and roles are resolved exclusively from PostgreSQL. | Schema + Policy + DB |
| Running simulator on a real/provider match or non-demo match | Explicit `matches.is_demo = true AND matches.source = 'simulator'` enforced in both `assertEligibleDemoMatch` and `SimulatorWorker`. Public ID `'demo'` alone is NEVER trusted. | Service + Worker |
| Duplicate concurrent Start / Restart / Stop races | Transaction-scoped `pg_advisory_xact_lock(hashtext('krikbuzz_demo_slot:' || slot))` + partial unique index `demo_sessions_one_active_slot_idx` + `UNIQUE(started_by, idempotency_key)`. | Service + PostgreSQL |
| Zombie worker writing into stopped or restarted session | Monotonic `ownership_generation` incremented on Start/Stop/Restart; worker verifies `status === 'running'`, `cycleId`, and `ownershipGeneration` inside `FOR UPDATE` locks before committing any delivery. | Worker + DB |
| Global leaderboard pollution by demo predictions | `getGlobalLeaderboard()` filters `WHERE m.is_demo = false AND m.source = 'provider'`. | SQL Query |
| Direct PostgREST/anon access to `demo_sessions` | `ALTER TABLE public.demo_sessions ENABLE ROW LEVEL SECURITY; REVOKE ALL FROM PUBLIC, anon, authenticated;`. | PostgreSQL RLS |
| Coordinator PII leakage in realtime events | `demo.session.*` outbox payloads include only `sessionId`, `shortRef`, `sessionNumber`, `demoSlot`, `matchId`, `cycleId`, `status`, `failureReason`, `seq`, `timestamp`. No emails or user IDs. | Outbox Publisher |
| Abuse / excessive lifecycle restarts | Per-admin `consume('demo_control', admin.userId)` (15 requests / 60s) returning `429` with `Retry-After`. | Rate Limiter |
| Auditability | Every `start`, `stop`, `restart_stop`, and `restart` writes an `admin_audit_logs` record inside the same DB transaction. | PostgreSQL |
| Cache poisoning on reads | All `/api/admin/demo-session*` responses return `Cache-Control: no-store, max-age=0`. | HTTP Headers |

## Known Limitations

- Rate limiting uses the existing PostgreSQL/memory-backed limiter configuration in `src/lib/rate-limiter.ts`.
- The legacy `POST /api/matches/:id/simulate` endpoint remains restricted to `admin` + `source = 'simulator'`; it does not govern `demo_sessions` rows. For coordinator demo flows, use `/api/admin/demo-session/*`.
- No secrets, API keys, or production connection strings are exposed in any demo API response, log line, or WebSocket payload.
