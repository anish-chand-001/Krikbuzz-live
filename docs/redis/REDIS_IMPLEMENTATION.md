# Krikbuzz Live — Redis Implementation Summary

**Date:** 2026-12-27  
**Workspace:** `/media/anish/DEV/Krikbuzz-live`  
**Status:** Implemented, unit-tested (`40/40` files, `388/388` tests), verified against live local `redis:7-alpine` + local PostgreSQL `127.0.0.1:5433/krikbuzz_live_dev`. **Upstash REST endpoint reachable (`401 WRONGPASS` — token in `.env.local` needs replacement by owner). Zero production changes or deployments executed.**

## Packages Added

- `@upstash/redis@1.41.1` (HTTP REST SDK compatible with Next.js serverless, Edge, and Node.js workers)
- `@upstash/ratelimit@2.2.4` (atomic Lua sliding-window rate limiter over Upstash REST)
- Existing `ioredis@5.4.1` retained for optional TCP `REDIS_URL` deployments (native `PUBLISH`/`SUBSCRIBE`)

## Architecture Modules (`src/server/redis/`)

- [redis-errors.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-errors.ts): sanitized error classes (`RedisUnavailableError`, `RedisSerializationError`), `isRedisAuthError`, `sanitizeRedisErrorMessage` (redacts `Bearer`, credentials in URLs, and long tokens).
- [redis-namespaces.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-namespaces.ts): server-derived environment isolation (`krikbuzz:development`, `krikbuzz:production`, `krikbuzz:test`).
- [redis-keys.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-keys.ts): centralized typed key builder with strict segment sanitization.
- [redis-metrics.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-metrics.ts): low-cardinality counters & timings delegated into [metrics.ts](file:///media/anish/DEV/Krikbuzz-live/src/lib/observability/metrics.ts).
- [redis-config.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-config.ts): resolves `upstash-rest` vs `tcp` vs `disabled`; `getRedisPublicSummary()` never leaks secrets.
- [redis-client.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-client.ts): unified `RedisBackend` interface over `@upstash/redis` (REST) and `ioredis` (TCP), command timeouts, automatic lazy TCP connect coalescing, and `markRedisAuthBackoff(30_000)`.
- [redis-cache.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-cache.ts): versioned JSON envelope (`256 KB` cap), malformed value cleanup, in-process single-flight, optional short Redis `SET NX PX` stampede lock, and transparent PG fallback.
- [redis-locks.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-locks.ts): atomic `SET NX PX` + Lua compare-and-delete lock release; atomic Lua sorted-set lease semaphore (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) for distributed AI concurrency.
- [redis-health.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-health.ts): non-destructive `PING` probe integrated into `GET /api/ready`.
- [redis-rate-limit.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-rate-limit.ts): `@upstash/ratelimit` sliding window (REST) + atomic Lua window (TCP) + explicit per-route `failClosed` / `failOpen`.
- [redis-pubsub.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-pubsub.ts): dual-mode cross-instance fanout using Redis Streams (`XADD MAXLEN ~ 1000` + `XREAD`) for Upstash REST and optional TCP `PUBLISH`/`SUBSCRIBE`, with instance self-suppression and event-ID dedupe.
- [redis-presence.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-presence.ts): TTL-based sorted-set match viewer presence (`connectionId` members) and short-TTL chat typing indicators.
- [cache-invalidation.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/cache-invalidation.ts): post-commit invalidation helpers for match reads, leaderboards, and demo active status.

## Application Integration Points

- **Env validation:** [env.ts](file:///media/anish/DEV/Krikbuzz-live/src/lib/env.ts) + [.env.example](file:///media/anish/DEV/Krikbuzz-live/.env.example)
- **Rate limiter:** [rate-limiter.ts](file:///media/anish/DEV/Krikbuzz-live/src/lib/rate-limiter.ts) + added `predictions` limit on [predictions/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/matches/[id]/predictions/route.ts)
- **Match & Leaderboard read caches:** [matches/[id]/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/matches/[id]/route.ts), [scorecard/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/matches/[id]/scorecard/route.ts), [leaderboard/global/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/leaderboard/global/route.ts), [matches/[id]/leaderboard/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/matches/[id]/leaderboard/route.ts)
- **Post-commit invalidation:** [delivery-service.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/services/delivery-service.ts), [matches/[id]/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/matches/[id]/route.ts) (`PATCH`), [demo-session.service.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/demo/demo-session.service.ts)
- **AI Execution Gate & concurrency permits:** [ai-execution-gate.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/ai/ai-execution-gate.ts), [ai-commentary.worker.ts](file:///media/anish/DEV/Krikbuzz-live/src/jobs/workers/ai-commentary.worker.ts), [ai-analyst.worker.ts](file:///media/anish/DEV/Krikbuzz-live/src/jobs/workers/ai-analyst.worker.ts), [voice.service.ts](file:///media/anish/DEV/Krikbuzz-live/src/ai/agents/voice/voice.service.ts)
- **AI Context L2 Cache:** [cricket-intelligence.service.ts](file:///media/anish/DEV/Krikbuzz-live/src/ai/shared/intelligence/cricket-intelligence.service.ts)
- **Realtime cross-instance fanout & worker shutdown:** [realtime/server/main.ts](file:///media/anish/DEV/Krikbuzz-live/src/realtime/server/main.ts), [jobs/workers/main.ts](file:///media/anish/DEV/Krikbuzz-live/src/jobs/workers/main.ts)
- **Presence API & Readiness probe:** [presence/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/matches/[id]/presence/route.ts), [ready/route.ts](file:///media/anish/DEV/Krikbuzz-live/src/app/api/ready/route.ts)
