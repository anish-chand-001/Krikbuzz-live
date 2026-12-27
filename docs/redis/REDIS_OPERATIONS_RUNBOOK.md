# Krikbuzz Live — Redis Operations Runbook

## Health & Diagnostics

- **Readiness probe:** `GET /api/ready` returns `checks.redis` (`status: 'ok' | 'degraded' | 'disabled'`, `mode`, `namespace`, `host`, `latencyMs`, sanitized `error`). Redis degradation does **not** return `503` on `/api/ready` as long as PostgreSQL is healthy.
- **Liveness probe:** `GET /api/health` remains pure `{ "status": "ok" }`.
- **Presence check:** `GET /api/matches/:id/presence` returns `{ onlineViewers, typingCount, available }`.
- **In-process metrics:** `metrics.ts` tracks `redis.cache.{hit,miss,error,invalidated,stampede_saved}.*`, `redis.ratelimit.{allowed,rejected,error}.*`, `redis.realtime.{published,received,duplicate,error}`, `redis.ai.{permit_acquired,permit_rejected,permit_error}.*`, and `redis.cmd.*` timings.

## Emergency Kill Switch

Set `REDIS_ENABLED=false` in the affected environment and restart the service. All disposable caches fall back cleanly to PostgreSQL, rate limits fall back to `RateLimiterMemory`, and core scoring/outbox/demo fencing continue uninterrupted.

## Troubleshooting

- **`401 WRONGPASS invalid or missing auth token`:** Copy the exact REST token from Upstash Console → your database → **REST API** tab (ensure zero leading/trailing/internal spaces or quotes). The client automatically backs off for `30s` and falls back cleanly on read caches.
- **Sensitive routes returning `429` during Redis outage:** Expected `failClosed: true` protection on `login`, `signup`, `password_reset`, `demo_control`, `simulate`, and AI routes. Restore Redis connectivity or temporarily set `REDIS_ENABLED=false` (single-instance only) during emergency maintenance.
- **Stale cache after manual DB edit:** Do **not** run `FLUSHDB`. Delete only the targeted key inside the correct `{env}` namespace (e.g., `krikbuzz:production:cache:match:demo:detail`).
