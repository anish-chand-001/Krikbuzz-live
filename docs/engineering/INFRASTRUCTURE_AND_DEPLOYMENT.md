# Infrastructure, deployment and operational runbook

This document is the authoritative specification for runtime hosting requirements, startup order, health probes, graceful shutdown, backups and operational incident recovery.

## 1. Runtime requirements (`CONFIRMED` / `PROPOSED`)

- **Required processes**:
  1. **Next.js Web / API runtime** (stateless HTTP/SSR).
  2. **Persistent Realtime runtime** (long-lived Node.js process supporting WebSocket upgrades on `/ws`).
  3. **Simulator & Worker runtime** (long-lived Node.js process running demo ticks, outbox publisher and `work_items`).
  4. **PostgreSQL 15+** (authoritative database).
  5. **Redis 7+** (`PROPOSED` / optional for single-instance; required when scaling > 1 web or realtime replica for Pub/Sub hints, rate limits and revoked-JWT cache).
- Web, realtime and worker runtimes may deploy on one host/VM or separate containers initially, provided they share PostgreSQL and server secrets (`DATABASE_URL`, `JWT_SIGNING_KEYS`, `AI_*`). Serverless web hosting (e.g. Vercel) can serve HTTP routes only if persistent realtime and worker processes run on dedicated container/VM hosting.

## 2. Environments, TLS and startup order

- Isolate `development`, `test` and `production` PostgreSQL databases, Redis namespaces and AI API keys.
- Production ingress MUST enforce HTTPS (`TLS 1.2+`) and WSS (`wss://`), forward `X-Request-Id` correlation IDs, and support WebSocket `Upgrade` timeouts `>= 60s` (above the `25s` WS heartbeat).
- **Startup order (`PROPOSED`)**:
  1. Start **PostgreSQL** (and **Redis** if multi-instance Pub/Sub/rate-limiting is enabled); verify connectivity.
  2. Start **Web** (`Next.js`), **Realtime** (`/ws`), and **Worker** (simulator + outbox/AI jobs) runtimes.
  3. Verify `GET /api/health` returns `200 {"status":"ok"}` and `GET /api/ready` returns `200`.
  4. Admin inspects simulator state via `POST /api/matches/demo/simulate` `{"action":"status"}` before issuing `start` or `resume`.

## 3. Probes, graceful shutdown and backups (`PROPOSED`)

- **Web liveness**: `GET /api/health` (`200 {"status":"ok"}`).
- **Web readiness**: `GET /api/ready` (`200` when PostgreSQL + critical deps healthy; `503` otherwise).
- **Realtime readiness**: `/readyz` checks PostgreSQL pool & Pub/Sub state (`pubsub` vs `degraded_polling`).
- **Graceful shutdown**:
  - **Worker**: Stop claiming new ticks/jobs, finish active TX within `5s`, release `simulator_states` / `work_items` leases.
  - **Realtime**: Stop accepting new upgrades, finish active replay batches (`<= 3s`), close sockets with `1001 Going Away` so clients reconnect with jittered backoff.
- **Backups (`OPEN` RPO/RTO)**: Back up PostgreSQL continuously (WAL archiving + daily snapshots); Redis is ephemeral and requires no backup. Hosting vendor, RPO/RTO and capacity budgets remain `OPEN` (`DEC-05`, `DEC-10`).

## 4. Operational runbook

### Simulator stalled or unexpected pause

1. Call `POST /api/matches/demo/simulate` `{"action":"status"}` and check `krikbuzz_simulator_tick_age_seconds`.
2. Query `simulator_states` (`desired_status`, `lease_owner`, `ownership_generation`, `lease_expires_at`, `last_tick_at`).
3. If `desired_status = 'paused'`, review `audit_records` to verify why an admin paused it before calling `resume`.
4. If `desired_status = 'active'` and `lease_expires_at < now()`, check worker logs by `operationId` for PostgreSQL/lock errors and restart the worker; lease takeover increments `ownership_generation` automatically without duplicating deliveries.

### Missing live balls / replay divergence

1. Compare client `lastAppliedSeq` against `MatchSnapshot.last_seq` and `MatchSnapshot.oldest_retained_seq` for `matchId`.
2. **Ball missing in DB**: Inspect worker `delivery_committed` / `tick_failed` logs; check `desired_status`.
3. **Ball in DB but missing on WS**: Check `outbox_events` (`status = 'pending'` or `'dead_letter'`) and `krikbuzz_ws_gaps_detected_total`. If Redis is down, verify realtime entered `degraded_polling` mode (`2000 ms` PostgreSQL tail reconciliation).
4. **Score discrepancy**: Pause simulator (`{"action":"pause"}`), replay `deliveries` for the active `cycleId` in `seq` order, compare derived totals against `MatchSnapshot.state_json`, and escalate before modifying committed records.

### AI or moderation outage

- **Moderation (`503 MODERATION_UNAVAILABLE`)**: Expected fail-closed behaviour when moderation provider times out or errors. Core scoring and ball WS continue normally; verify provider credentials/status and monitor `krikbuzz_moderation_decisions_total{outcome="unavailable"}`.
- **Commentary / Summary**: Balls broadcast without delay; inspect `work_items` (`status = 'dead_letter'`) and retry after provider recovery.
- **Ask the Match**: Deterministic scorecard answers continue if enabled; general LLM answers return `503 AI_UNAVAILABLE`.

### Process restart and database recovery

- **Realtime restart**: Clients auto-reconnect via `/ws?matchId=demo&since=<lastAppliedSeq>` with jittered backoff and replay missed balls from PostgreSQL.
- **Database restore**: Pause writes, restore PostgreSQL backup, verify `MatchSnapshot.last_seq` equals `MAX(deliveries.seq)` per match, increment `stream_epoch` ONLY if retained sequence history was truncated non-contiguously, then resume worker/web/realtime.
