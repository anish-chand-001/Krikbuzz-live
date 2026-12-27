# Krikbuzz Live — Redis Failure & Recovery Test Report

**Date:** 2026-12-27

## Verified Failure Scenarios

| Scenario | Test Mechanism | Observed Behavior | Result |
| --- | --- | --- | --- |
| **Invalid token format (whitespace)** | Live `.env.local` + `next dev` `GET /api/ready` + unit test | `resolveRedisConfig()` flags `INVALID_TOKEN_FORMAT`, does not leak token, reports `authStatus: "invalid_format"`, `fallbackActive: true`, PG stays `ok` (`1ms`). | **PASS** |
| **Upstash `401 WRONGPASS`** | Live HTTPS ping + `redis-local-e2e.ts` teardown demo cache read | `isRedisAuthError()` triggers `30s` auth backoff, logs sanitized warning (zero token chars), disposable cache falls back seamlessly to PostgreSQL. | **PASS** |
| **Wrong protocol (`https://` in `REDIS_URL`)** | Unit test (`redis.test.ts`) | Rejected with `INVALID_TCP_PROTOCOL`; never passed to `ioredis`. | **PASS** |
| **Redis connection refused (`ECONNREFUSED`) on cache read/write** | Unit test (`redis.test.ts`) | Logs sanitized error, increments `redis.cache.error` + `fallbackCount`, falls back cleanly to authoritative loader. | **PASS** |
| **Malformed cached JSON value** | Unit test (`redis.test.ts`) | Discards corrupted envelope, issues async `DEL`, recomputes from authoritative loader. | **PASS** |
| **Security-critical rate limit outage (`failClosed: true`)** | Unit test (`redis.test.ts`) | Returns `handled: true, isLimited: true, degraded: true` (`retryAfter: 5`) so auth/AI/demo routes cannot bypass limits during Redis failure. | **PASS** |
| **Public read rate limit outage (`failClosed: false`)** | Unit test (`redis.test.ts`) | Returns `handled: false, degraded: true` and degrades gracefully to single-instance `RateLimiterMemory`. | **PASS** |
| **Concurrency semaphore outage (`failClosedOnError: true`)** | Unit test (`redis.test.ts`) | Denies permit (`acquired: false, degraded: true`) so paid Gnani calls cannot spike unchecked. | **PASS** |
| **Lock release by wrong owner token** | Unit test + real `redis:7-alpine` Lua test | Compare-and-delete Lua returns `0`; lock remains held by rightful owner. | **PASS** |
| **Demo Mode OFF / stale cycle** | Local PG (`redis-local-e2e.ts` `CHECK 7` & `CHECK 8`) | AI Execution Gate checks PostgreSQL directly and blocks automated demo Gnani calls even if Redis is unavailable or stale. | **PASS** |

## Not Yet Executed Against Live Upstash

- Controlled timeout / recovery cycle against live Upstash HTTPS endpoint (blocked until valid `UPSTASH_REDIS_REST_TOKEN` is placed in `.env.local`).
