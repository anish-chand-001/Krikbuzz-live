# Krikbuzz Live — Redis Failure & Eviction Policy

## Outage Behavior Matrix

| Subsystem | Redis Unavailable / Timeout / Auth Failure | Correctness Impact |
| --- | --- | --- |
| **Disposable Read Caches** (match detail, scorecard, leaderboards, AI context, demo status) | Log sanitized warning, trigger `30s` auth backoff on `WRONGPASS`, fall back transparently to PostgreSQL. | Zero data loss; slightly higher PG read load. |
| **Security-Critical Rate Limits** (`login`, `signup`, `password_reset`, `demo_control`, `simulate`, `ai_test`, `ai_analyst`, `ai_ask`, `ai_voice_user`, `ai_voice_ip`) | **Fail-Closed (`isLimited: true`, `retryAfter: 5`)** when Redis is configured and failing. (When Redis is intentionally disabled/unset in single-instance dev, uses `RateLimiterMemory`.) | Prevents credential stuffing and Gnani spend spikes during Redis outage. |
| **Public Read / Non-Critical Rate Limits** (`api`, `chat`, `predictions`, `leaderboard`, `ai_analysis_read`) | **Fail-Open to single-instance `RateLimiterMemory`**. | Keeps fans able to browse matches safely. |
| **Realtime Cross-Instance Fanout** (`OutboxDispatcher` + `RedisRealtimeFanout`) | PostgreSQL `outbox_events` stays **100% durable** and retries with exponential backoff; `RoomHub` delivers directly to local sockets + periodic tail reconciliation fills any gap. | Zero lost authoritative ball events. |
| **Simulator Ownership & Demo Fencing** | **Not stored in Redis.** PostgreSQL `simulator_states.ownership_generation`, `demo_sessions`, and `pg_advisory_xact_lock` govern correctness exclusively. | Zero duplicate simulators or zombie writes. |
| **AI Execution Gate** | **Always reads PostgreSQL** `demo_sessions` & `matches.is_demo`. Never authorizes paid Gnani calls from a disposable Redis cache. | Zero unintended Gnani calls when Demo Mode is OFF. |
| **AI Concurrency Permits** | Optional `failClosedOnError`; crashed holders expire automatically via sorted-set `expiresAtMs` score. | Abandoned permits self-heal cleanly. |
| **Fan Presence & Typing** | Returns `null` / `[]` cleanly; UI degrades gracefully. | Zero impact on live score or chat. |

## Eviction Policy Recommendation

Use Upstash **`volatile-ttl`** (or `allkeys-lru` if strictly disposable). Because Krikbuzz stores **zero authoritative state** in Redis and attaches TTLs to every cache, presence, typing, lock, and rate-limit key, eviction can never corrupt scores, demo sessions, deliveries, or leaderboards.
