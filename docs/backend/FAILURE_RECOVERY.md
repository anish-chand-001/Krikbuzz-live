# Krikbuzz Live — Failure & Recovery Procedures

## 1. Outbox Stuck / Dead-Letter Recovery
- `outbox_events` tracks `processing_status` (`pending`, `processing`, `published`, `dead_letter`), `attempt_count`, `max_attempts`, `lease_expires_at`, and `last_error`.
- **Expired leases** (`processing` with `lease_expires_at < now()`) are automatically reclaimed by the next `claimOutboxBatch` poll (`FOR UPDATE SKIP LOCKED`).
- **Dead-letter inspection:** `SELECT id, event_id, attempt_count, last_error FROM outbox_events WHERE processing_status = 'dead_letter';`
- After resolving the root cause (e.g. broker/runtime outage), reset specific reviewed rows back to `pending` with `available_at = now(), attempt_count = 0`. Consumers deduplicate safely by `(matchId, seq)`.

## 2. Simulator Worker Crash / Stale Owner
- `simulator_states` fences every delivery write via `ownership_generation` and `desired_status = 'active'`.
- If a simulator process crashes mid-tick, the `work_items` lease expires and another worker safely claims the tick with incremented `work_items.ownership_generation`.
- Idempotency key `sim:<matchId>:<cycleId>:<inningsNumber>:<deliveryOrder>` guarantees **zero duplicate deliveries** on retry.
- Admin emergency stop: `POST /api/matches/:id/simulate` with `{"action":"stop"}` increments `ownership_generation`, immediately rejecting any stale in-flight writer.

## 3. Realtime Process Restart / Dropped Notification
- Graceful shutdown sends WebSocket `1001 Going Away`, drains in-flight dispatch cycles, and closes PostgreSQL pools cleanly.
- Clients reconnect with exponential backoff + jitter using `since=lastAppliedSeq` and execute the 12-step register-before-HWM handoff from authoritative PostgreSQL `match_events`.
- Periodic per-room tail reconciler (`2000ms` default) catches any missed notification automatically.

## 4. Database Outage & Backups
- During PostgreSQL outages: `/api/ready` returns `503`, mutations fail closed (`503`), and no unpersisted events are published to WebSockets.
- **Restore verification:** Always restore into an **isolated empty PostgreSQL instance** (never overwrite production directly), confirm `MAX(match_events.sequence) === matches.last_event_sequence`, confirm `innings` totals match `SUM(deliveries.total_runs)`, and confirm `GET /api/ready` passes before cutover.
