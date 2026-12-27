# Krikbuzz Live — Redis Architecture Audit (Phase 0)

**Date:** 2026-12-27  
**Target workspace:** `/media/anish/DEV/Krikbuzz-live`  
**Local PostgreSQL:** `127.0.0.1:5433/krikbuzz_live_dev` (`krikbuzz-live-local-pg`)  
**Upstash REST endpoint detected in `.env.local`:** `https://true-bengal-263668.upstash.io` (HTTPS reachable; returned `401 WRONGPASS` because `UPSTASH_REDIS_REST_TOKEN` in `.env.local` contains `3` whitespace characters and `1` non-base64url character — likely a mistyped/masked token; **`.env.local` was NOT modified**).

## 1. Existing Architecture Findings

| Subsystem | Current Implementation | Bottleneck / Gap | Redis Role |
| --- | --- | --- | --- |
| **Rate Limiting** (`src/lib/rate-limiter.ts`) | `rate-limiter-flexible` using `ioredis` TCP (`REDIS_URL`) or single-instance `RateLimiterMemory`. **Empty `REDIS_URL` in `.env`/`.env.local`.** Also fails **open** on Redis error for all routes (including auth/AI/demo_control). `POST /api/matches/[id]/predictions` has no rate limit yet. | Not distributed across Next.js instances; Upstash REST credentials (`UPSTASH_REDIS_REST_URL`/`TOKEN`) are ignored; fails open on security-sensitive routes. | Migrate to dual-backend Redis rate limiter (`@upstash/ratelimit` over REST, atomic Lua sliding-window over `ioredis` TCP, memory fallback when Redis unconfigured). **Per-route fail-closed policy** for auth, AI, and admin/demo mutations when Redis is configured but unavailable. |
| **Match Reads** (`src/server/services/match-service.ts`, `match-management-service.ts`) | Direct PostgreSQL queries on every `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/scorecard`, `GET /api/matches/:id/overs`. | Identical expensive multi-join reads repeated per concurrent fan. | Cache-aside with versioned keys scoped by `(matchId, cycleId)`, short TTL (`2s` live, `600s` completed), single-flight stampede protection, and post-commit invalidation. |
| **Leaderboards & Predictions** (`src/server/services/leaderboard-service.ts`, `prediction-service.ts`) | Heavy SQL aggregations (`GROUP BY` over `points_ledger`, `prediction_results`, `users`). | Repeated fan polls hit PG aggregations directly. | Bounded cache for global leaderboard (`m.is_demo = false AND m.source = 'provider'`), match leaderboard (cycle-scoped), and prediction summaries. Invalidate on settlement/submission/match completion. |
| **AI Execution Gate & Cost Protection** (`src/jobs/workers/ai-commentary.worker.ts`, `ai-analyst.worker.ts`, `src/ai/core/ai.executor.ts`) | `AiExecutor` has per-instance concurrency & circuit breaker only. `AiAnalystWorker.scanLiveMatchesForTriggers()` queries `matches WHERE match_status = 'live'` without checking `demo_sessions`. `AiCommentaryWorker` does not check a centralized Demo Mode gate before dispatching Gnani. | Risk of burning free Gnani credits when Demo Mode is OFF, on stale sessions, or via concurrent Next.js/worker instances. | Centralized **AI Execution Gate** (`src/server/ai/ai-execution-gate.ts`) distinguishing automated background demo work vs explicit user-triggered requests; distributed Redis concurrency semaphore (atomic Lua permit lease + TTL + compare-and-delete release). |
| **AI Context Cache** (`src/ai/shared/intelligence/cricket-intelligence.service.ts`) | In-process `Map` cache (`2.5s` TTL, 64 entries) verified against `(lastSeq, cycleId)`. | Per-instance only; cold misses hit PG on every serverless lambda. | Optional Redis L2 layer keyed by `(matchId, cycleId, lastSeq, contextVersion)` with strict invalidation on delivery/wicket/innings/cycle change. |
| **Realtime Fanout** (`src/realtime/publishers/outbox-dispatcher.ts`, `src/realtime/connections/room-hub.ts`) | Single-instance `RoomHub` fed by durable PostgreSQL `outbox_events` (`FOR UPDATE SKIP LOCKED`). | Multiple WS instances cannot broadcast to each other's connected rooms. | Dual-mode cross-instance fanout: Redis **Streams** (`XADD MAXLEN ~` + `XREAD`) for Upstash REST (compatible with stateless HTTP!) and native **`PUBLISH`/`SUBSCRIBE`** when TCP `REDIS_URL` is configured. PostgreSQL `outbox_events` remains **100% durable source of truth**. |
| **Fan Presence & Typing** | Not implemented yet. | No online viewer count or typing indicator. | TTL-based Redis sorted-set presence (`ZADD`/`ZREMRANGEBYSCORE`/`ZCARD`) keyed per `(matchId, cycleId)` using unique `connId` + heartbeat expiration; short-TTL typing indicator keys. |
| **Demo Session Management** (`src/server/demo/*`) | Authoritative `demo_sessions` + `matches.is_demo` + `match_cycles` + `pg_advisory_xact_lock` + `ownership_generation` fencing. | Status polling hits PG on every admin tick; no cache invalidation hooks across demo stop/restart. | Short-TTL disposable active-session cache invalidated post-commit on start/stop/restart/complete; **never** used for simulator authorization or fencing (PostgreSQL remains authoritative). |
| **Voice TTS Audio Cache** (`src/ai/agents/voice/audio-cache.ts`) | Bounded in-memory `Map` (`40MB` cap, `10min` TTL), strictly scoped to `(interactionId, userId)`. | Ephemeral audio should NOT be stored in Redis (avoids memory exhaustion & private audio exposure). | **Keep in-memory**; add Redis **rate limiting** (`ai_voice_user`, `ai_voice_ip`) and **concurrency semaphore** around Gnani STT/TTS only. |
| **Health & Readiness** (`src/app/api/health`, `/api/ready`) | `/api/health` is pure liveness (`200`); `/api/ready` checks PostgreSQL only. | No Redis status visibility. | Add non-fatal Redis diagnostic block to `/api/ready` (Redis outage degrades readiness status info without crashing PostgreSQL core scoring). |

## 2. Upstash REST vs TCP Command Compatibility

| Capability | Upstash REST (`@upstash/redis`) | TCP (`ioredis` via `REDIS_URL`) | Krikbuzz Choice |
| --- | :---: | :---: | --- |
| `GET`/`SET`/`DEL`/`MGET`/`EXPIRE` | ✅ Yes | ✅ Yes | REST primary, TCP supported |
| `EVAL` (atomic Lua scripts) | ✅ Yes | ✅ Yes | Used for locks, semaphores, rate limit |
| `@upstash/ratelimit` (sliding window) | ✅ Yes | ✅ (REST client) | `@upstash/ratelimit` for REST, Lua script for TCP |
| `ZADD` / `ZREMRANGEBYSCORE` / `ZCARD` | ✅ Yes | ✅ Yes | Used for TTL-based presence |
| `XADD` (`MAXLEN ~`) / `XREAD` / `XTRIM` | ✅ Yes | ✅ Yes | Cross-instance fanout over REST! |
| `PUBLISH` | ✅ Yes | ✅ Yes | Hybrid REST-publisher → TCP-subscriber |
| `SUBSCRIBE` / `PSUBSCRIBE` | ❌ **No** (HTTP stateless) | ✅ Yes | Only enabled when `REDIS_URL` TCP is set; REST uses bounded `XREAD` stream tailing |

## 3. Authoritative Source-of-Truth Boundary

- **Stays exclusively in PostgreSQL:** `matches`, `match_cycles`, `innings`, `deliveries`, `delivery_wickets`, `match_events`, `outbox_events`, `work_items`, `simulator_states` (fencing `ownership_generation`), `demo_sessions`, `predictions`, `prediction_results`, `points_ledger`, `chat_messages`, `ai_commentary`, `ai_match_analyses`, `ai_ask_conversations`, `ai_ask_messages`, `ai_voice_interactions`, `ai_usage_records`, `admin_audit_logs`.
- **Lives safely in Redis (with TTL & eviction safety):** disposable read caches, distributed rate-limit counters, short-lived AI concurrency permit leases, AI deterministic context L2 cache, transient realtime fanout stream/pubsub, fan presence sorted sets, typing indicators, disposable active-demo read cache, and short-lived cache-stampede locks.

## 4. Rollout Sequence

1. **Phase 1:** `src/server/redis/` foundation (`redis-config`, `redis-errors`, `redis-namespaces`, `redis-keys`, `redis-metrics`, `redis-client`, `redis-cache`, `redis-locks`, `redis-health`, `redis-rate-limit`, `redis-pubsub`, `redis-presence`).
2. **Phase 2:** Integrate distributed rate limiting into `src/lib/rate-limiter.ts` + add missing rate limit on predictions/leaderboards.
3. **Phase 3:** Cache-aside + stampede protection + invalidation on `match-service.ts`, `match-management-service.ts` (detail, scorecard, overs), and `delivery-service.ts` (post-commit invalidation).
4. **Phase 4:** Centralized AI Execution Gate (`src/server/ai/ai-execution-gate.ts`) + distributed concurrency semaphore + L2 intelligence context cache in `cricket-intelligence.service.ts` + wire into `AiCommentaryWorker` and `AiAnalystWorker` (strictly blocking automated demo Gnani calls when Demo Mode is OFF).
5. **Phase 5–6:** Realtime cross-instance fanout (Redis Streams + optional TCP Pub/Sub) and TTL-based presence/typing helpers integrated with `OutboxDispatcher` & `RoomHub`.
6. **Phase 7–8:** Leaderboard/prediction caching & invalidation + Demo Session active-status cache & post-commit invalidation.
7. **Phase 9–10:** Unit tests, local PG + Redis integration & failure tests, multi-instance simulation, benchmarks, and complete documentation suite under `docs/redis/`.
