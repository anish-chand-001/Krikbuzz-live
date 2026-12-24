# Logging and observability

This document specifies structured logging, correlation IDs, bounded-cardinality metrics, health/readiness endpoints and alert thresholds (`PROPOSED` pending operations sign-off).

---

## 1. Structured logging and correlation IDs

Every log line across the web, realtime and worker runtimes MUST be single-line JSON containing:

- `timestamp`: ISO 8601 UTC string
- `level`: `"debug" | "info" | "warn" | "error"`
- `service`: `"web" | "realtime" | "worker"`
- `component`: module name (`"delivery"`, `"simulator"`, `"ws_hub"`, `"prediction"`, `"chat"`, `"ai_adapter"`, `"auth"`)
- `event`: stable snake_case event name (e.g. `"delivery_committed"`, `"tick_failed"`, `"ws_replay_completed"`, `"moderation_unavailable"`)
- `operationId`: UUID correlation ID propagated from HTTP request header `X-Request-Id` (generated if absent) or worker tick/job ID through DB, outbox and AI calls
- `outcome`: `"success" | "rejected" | "conflict" | "timeout" | "unavailable" | "error"`
- Optional safe context: `matchId`, `cycleNumber`, `seq`, `workItemId`, `durationMs`

**Redaction rule (`CONFIRMED`)**: NEVER log `password`, `passwordHash`, `Authorization` headers, raw JWTs, API keys, or raw `chat.text` / PII emails.

```json
{
  "timestamp": "2026-12-22T00:10:02.140Z",
  "level": "warn",
  "service": "worker",
  "component": "simulator",
  "event": "tick_failed",
  "operationId": "op-9f3a",
  "matchId": "demo",
  "seq": 105,
  "outcome": "storage_unavailable",
  "durationMs": 120
}
```

---

## 2. Metrics specification (`PROPOSED`)

**Cardinality rule**: NEVER use unbounded identifiers (`matchId`, `cycleId`, `userId`, `seq`, `ip`) as metric labels. Use only low-cardinality enums below.

| Metric name                             | Type      | Labels (bounded)                                               | Purpose                                         | Recommended alert threshold                    |
| --------------------------------------- | --------- | -------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------- |
| `krikbuzz_http_request_duration_ms`     | Histogram | `route`, `method`, `status_family` (`2xx,4xx,5xx`)             | API latency & error rate                        | `5xx` rate `> 1%` for `2m` or `p95 > 500 ms`   |
| `krikbuzz_delivery_commit_duration_ms`  | Histogram | `source` (`simulator,provider`), `outcome`                     | DB scoring TX latency                           | `p95 > 250 ms` for `2m`                        |
| `krikbuzz_ws_delivery_lag_ms`           | Histogram | `mode` (`pubsub,reconcile`)                                    | Commit `occurredAt` to WS outbound send latency | `p99 > 1000 ms` for `1m` (mandatory `<1s` SLA) |
| `krikbuzz_ws_connections_active`        | Gauge     | `state` (`replaying,live`)                                     | Active WebSocket connections                    | `> 80%` of instance cap (`1600`)               |
| `krikbuzz_ws_disconnects_total`         | Counter   | `reason` (`normal,slow_consumer,invalid_cursor,expired,error`) | Disconnect & backpressure tracking              | `slow_consumer` spike `> 20/min`               |
| `krikbuzz_ws_gaps_detected_total`       | Counter   | `source` (`pubsub_gap,reconcile`)                              | Missed Pub/Sub hints recovered from DB          | `> 5/min` (signals Redis degradation)          |
| `krikbuzz_simulator_tick_age_seconds`   | Gauge     | `desired_status` (`active,paused,idle`)                        | Seconds since last committed tick               | `> 5s` while `desired_status="active"`         |
| `krikbuzz_outbox_pending_count`         | Gauge     | `event_type`                                                   | Unpublished outbox backlog                      | `> 50` or oldest pending `> 5s`                |
| `krikbuzz_work_items_dead_letter_total` | Counter   | `kind`                                                         | Exhausted background jobs                       | `> 0` in `5m` (for `prediction_settle`)        |
| `krikbuzz_ai_request_duration_ms`       | Histogram | `task` (`ask,commentary,moderation,summary`), `outcome`        | AI provider latency & failures                  | `timeout/unavailable > 10%` over `2m`          |
| `krikbuzz_moderation_decisions_total`   | Counter   | `outcome` (`allowed,rejected,unavailable`)                     | Moderation health & abuse rate                  | `unavailable > 0` for `1m`                     |
| `krikbuzz_auth_failures_total`          | Counter   | `reason` (`invalid_credentials,rate_limited,unauthorized`)     | Credential stuffing / token abuse               | `rate_limited > 25/min`                        |

---

## 3. Health, readiness and recovery indicators

| Endpoint / indicator                             | Runtime  | Behaviour                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health` (`CONFIRMED`)                  | Web      | Pure HTTP liveness check; returns `200 {"status":"ok"}` whenever Next.js server can serve requests (never fails just because AI or Redis is down).                                                                                                                                                          |
| `GET /api/ready` (`PROPOSED`)                    | Web      | Executes `SELECT 1` on PostgreSQL, optional Redis `PING`, and checks `simulator_states.last_tick_at` when `desired_status='active'`. Returns `200 {"status":"ready",...}` or `503` if PostgreSQL is unreachable.                                                                                            |
| **Realtime `/healthz` & `/readyz`** (`PROPOSED`) | Realtime | Local process health check verifying HTTP upgrade listener + PostgreSQL pool + Pub/Sub subscriber status (`degraded_polling` vs `pubsub`).                                                                                                                                                                  |
| **Worker heartbeat & recovery** (`PROPOSED`)     | Worker   | Renews `simulator_states.lease_expires_at` every `5s`. Recovery from outage is confirmed when: (1) `/api/ready` returns `200`, (2) `krikbuzz_outbox_pending_count` drains to `0`, (3) `krikbuzz_simulator_tick_age_seconds <= 3s` (if active), and (4) `krikbuzz_ws_gaps_detected_total` stabilizes at `0`. |
