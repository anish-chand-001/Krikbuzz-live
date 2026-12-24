# Data integrity and transactions

This document defines the exact database transaction boundaries, locking order, partial-failure handling and outbox/worker retry mechanisms (`PROPOSED` / `RECOMMENDED` pending Phase 0 approval).

---

## 1. Concurrency protocol and lock ordering

Under PostgreSQL default `READ COMMITTED` isolation, concurrent reads see stale state before an update commits. Therefore, **all writers mutating match progression or over-start eligibility acquire an explicit row-level exclusive lock** on `match_snapshots` (`SELECT ... FROM match_snapshots WHERE match_id = $1 FOR UPDATE`) before evaluating business rules or allocating `seq`.

### Canonical lock acquisition order (deadlock prevention)

When a transaction touches multiple tables, acquire locks strictly in this order:

1. `simulator_states` (if verifying simulator ownership)
2. `match_snapshots` (`FOR UPDATE`)
3. `match_cycles` / `innings`
4. `deliveries` / `predictions`
5. `outbox_events` / `work_items`

External HTTP/AI calls (LLM generation, moderation API) and Redis network calls MUST NEVER run inside a database transaction.

---

## 2. Transaction boundaries

### T1. Persisting a delivery & updating scoreboard state

1. Begin PostgreSQL transaction.
2. If producer is simulator: `SELECT ownership_generation, desired_status FROM simulator_states WHERE match_id = $1 FOR UPDATE`; abort (`409 STALE_OWNERSHIP`) if `ownership_generation` or `desired_status !== 'active'` fails.
3. Lock `match_snapshots WHERE match_id = $1 FOR UPDATE`.
4. Check `deliveries` for existing `(match_id, producer_key)`. If present with matching payload, commit/return idempotent existing result; if payload differs, rollback (`409 PRODUCER_CONFLICT`).
5. Run pure cricket engine validation against locked `state_json`. On validation error, rollback cleanly.
6. Allocate `next_seq = match_snapshots.last_seq + 1`.
7. `INSERT INTO deliveries (...) VALUES (...)`.
8. Update `innings` / `match_cycles` status if innings or cycle transitioned (`innings_break`, `completed`), and `UPDATE match_snapshots SET last_seq = next_seq, state_json = next_state, updated_at = now()`.
9. **Transactional outbox & work enqueue** (in the SAME transaction):
   - `INSERT INTO outbox_events (match_id, event_type='ball', aggregate_seq=next_seq, payload=...)`.
   - `INSERT INTO work_items (kind='commentary', source_id=delivery.id, version=1)` (`ON CONFLICT DO NOTHING`).
   - If over completed (`legal_ball_in_over === 6`): `INSERT INTO work_items (kind='prediction_settle', source_id=innings_id || ':' || over, version=1)`.
   - If innings ended early with partial/unstarted overs: `INSERT INTO work_items (kind='prediction_cancel', source_id=innings_id, version=1)`.
   - If innings completed (Good-to-have): `INSERT INTO work_items (kind='innings_summary', source_id=innings_id, version=1)`.
10. Commit transaction. Notify outbox publisher / Redis Pub/Sub **only after commit returns**.

### T2. Submitting a prediction (over-boundary race)

1. Begin PostgreSQL transaction.
2. Lock `match_snapshots WHERE match_id = $1 FOR UPDATE` (same lock as T1!).
3. Re-read `active_cycle_id` and `innings` status from locked state. Verify target `innings` belongs to `active_cycle_id`, is `'scheduled'` or `'live'`, and `SELECT 1 FROM deliveries WHERE innings_id = $1 AND over = $2 LIMIT 1` returns zero rows.
4. `INSERT INTO predictions (user_id, match_id, cycle_id, innings_id, over, bucket, status='pending')` relying on `UNIQUE (user_id, innings_id, over)`.
5. On over already started → rollback & return `409 OVER_CLOSED`. On duplicate key → rollback & return `409 DUPLICATE_PREDICTION`.
6. Commit transaction.

### T3. Settling predictions & updating leaderboard points

1. Worker claims `work_items` row (`kind = 'prediction_settle'`) using `FOR UPDATE SKIP LOCKED`, incrementing `ownership_generation` and setting `lease_until`.
2. In a single transaction:
   - Compute `actual_runs = COALESCE(SUM(total_runs), 0)` from committed `deliveries WHERE innings_id = $1 AND over = $2`.
   - Verify over actually completed `6` legal balls (`MAX(legal_ball_in_over) = 6`), else cancel if innings ended early.
   - Determine `actual_bucket` (`0-5`, `6-10`, `11+`).
   - `UPDATE predictions SET status='settled', actual_runs=$r, actual_bucket=$b, points=CASE ... END, settled_at=now() WHERE innings_id=$1 AND over=$2 AND status='pending'`.
   - `INSERT INTO outbox_events (match_id, event_type='leaderboard_updated', ...)`.
   - Mark `work_items.status = 'completed'` checking `ownership_generation = $claimedGen`.
3. Commit. Leaderboard reads derive `SUM(points)` directly from `status = 'settled'` rows, eliminating double-increment drift.

### T4. Creating chat messages (post-moderation)

1. **Outside transaction**: Check rate limit (`5/10s/userId`), call moderation provider synchronously.
   - If rejected → return `422 MODERATION_REJECTED` (optionally log `ModerationResult` `rejected` without storing abusive text).
   - If unavailable/timeout → return `503 MODERATION_UNAVAILABLE`.
2. **Inside transaction (only when `allowed`)**:
   - Verify `matches.id` exists.
   - `INSERT INTO chat_messages (match_id, user_id, text, moderation_status='accepted')`.
   - `INSERT INTO moderation_results (message_id, user_id, match_id, outcome='allowed', policy_version)`.
   - `INSERT INTO outbox_events (match_id, event_type='chat', payload=...)`.
3. Commit, then trigger outbox publish.

### T5. Simulator lease acquisition

1. Begin transaction.
2. `SELECT * FROM simulator_states WHERE match_id = $1 FOR UPDATE`.
3. Acquire lease only if `desired_status = 'active'` AND (`lease_owner IS NULL` OR `lease_expires_at < now()` OR `lease_owner = $workerId`).
4. Update `lease_owner = $workerId`, `ownership_generation = ownership_generation + 1`, `lease_expires_at = now() + interval '15 seconds'`, `updated_at = now()`.
5. Commit. Worker renews lease every `5s` and validates `ownership_generation` inside every T1 commit.

---

## 3. Partial failures, outbox lifecycle and retry behaviour

### Transactional outbox lifecycle (`outbox_events`)

1. Every state-changing commit (T1, T3, T4) appends an `outbox_events` row (`status = 'pending'`).
2. After commit, the publisher process immediately tries publishing `{ matchId, eventType, aggregateSeq, payload }` to Redis Pub/Sub (or local realtime IPC) and marks `status = 'published', published_at = now()`.
3. **Partial failure — DB commits, publish fails (Redis down or process crash)**:
   - The delivery/chat/leaderboard update is safely persisted in PostgreSQL.
   - Outbox poller sweeps `WHERE status = 'pending' AND next_attempt_at <= now()` every `500 ms`, retrying with exponential backoff (`500ms, 1s, 2s, 4s, max 30s` + jitter) up to `20` attempts before moving to `dead_letter` (alerting operators).
   - Meanwhile, realtime rooms periodically reconcile `MatchSnapshot.last_seq` every `2000 ms`, ensuring clients receive missed balls even if Redis is completely down.
4. **Partial failure — publish succeeds, outbox `UPDATE` crashes**:
   - Outbox row stays `pending` and republishes once on retry. Realtime and client duplicate suppression (`seq <= lastAppliedSeq` / `message.id`) safely ignore the duplicate.

### Background `WorkItem` retry policy (`PROPOSED`)

- **Transient AI / network error**: Release lease, set `status = 'pending'`, increment `attempts`, set `next_attempt_at = now() + min(60s, 2^attempts * 1s + jitter)`.
- **Max attempts**: `5` attempts for `commentary` and `innings_summary`; `10` attempts for deterministic `prediction_settle` / `prediction_cancel`.
- **Exhausted budget**: Transition to `status = 'dead_letter'`, emit alert metric, keep core match state intact.
- **Stale lease protection**: Completing a `WorkItem` checks `WHERE id = $1 AND ownership_generation = $claimedGen`. If a slow worker's lease expired and another worker finished it, the stale worker's update affects `0` rows and aborts without overwriting results.
