# Upstash Redis — Root Cause Report (Phase 1)

**Date:** 2026-12-27  
**Project:** `/media/anish/DEV/Krikbuzz-live`

## Executive Summary

The Upstash Console shows no meaningful Redis activity for **two confirmed primary causes** plus **five code defects** discovered during the runtime trace:

### Primary Cause 1 — Invalid / Corrupted `UPSTASH_REDIS_REST_TOKEN` in `.env.local` (BLOCKER)

Live probe against `https://true-bengal-263668.upstash.io/ping` and live probe of running `GET http://localhost:3000/api/ready` both returned:

- HTTP status: **`401 Unauthorized`**
- Error body: **`WRONGPASS invalid or missing auth token`**
- Non-secret character-class check of `UPSTASH_REDIS_REST_TOKEN` in `.env.local`:
  - `length: 132`, `whitespaceCount: 3`, **`wordCount: 4`**, `hasEquals: false`, `hasCommentHash: false`, `hasNonAscii: false`, `alphaNumCount: 115`, `punctCount: 14`.
  - Even stripping the `3` whitespace characters still returned **`401 WRONGPASS`**.
- **Consequence:** After the first `401`, `markRedisAuthBackoff(30_000)` suppresses further requests for `30s` and every disposable cache falls back silently to PostgreSQL, while `GET /api/ready` shows `"status": "degraded"`.
- **`.env.local` was NOT modified**, and zero secret characters were printed or logged.

### Primary Cause 2 — Background Workers & Realtime Server Are Not Running

`ps aux` confirmed **only `next dev`** (`pid 89588`) is running. Neither:
- `pnpm start:realtime` (WebSocket server + `OutboxDispatcher` + `RedisRealtimeFanout`)
- `pnpm start:simulator` (`SimulatorWorker`, `AiCommentaryWorker`, `AiAnalystWorker`)

is running, so worker-driven Redis Streams fanout, AI concurrency permits, and delivery-triggered invalidation from the simulator were not executing.

### Five Code Defects Identified & Repaired in Phase 2

1. **Missing `'current'` key invalidation** (`src/server/redis/cache-invalidation.ts`): `invalidateMatchReadCaches()` invalidated `matchScorecard(id, cycleId)` but **missed** `matchScorecard(id, 'current')` (the exact key read by `GET /api/matches/[id]/scorecard`). Same gap existed for `leaderboardMatch(id, 'current', limit)`.
2. **Unawaited post-commit invalidation** (`src/server/services/delivery-service.ts`, `src/app/api/matches/[id]/route.ts`): `void invalidateCacheKeys(...)` did not `await` invalidation after commit, risking dropped invalidations in short-lived serverless handlers or racing immediate re-reads.
3. **Missing protocol & token-format guardrails** (`src/server/redis/redis-config.ts`): `tcpUrl` was not strictly checked for `redis://` / `rediss://` (risk of accidentally feeding an `https://` REST URL into `ioredis`), and whitespace inside `UPSTASH_REDIS_REST_TOKEN` was not flagged clearly as `INVALID_TOKEN_FORMAT`.
4. **Opaque runtime diagnostics during auth backoff** (`src/server/redis/redis-client.ts`, `redis-health.ts`): during the `30s` backoff window, `getRedisBackend()` returned `null`, causing `/api/ready` to show generic `client_unavailable_or_auth_backoff` instead of explicit `authStatus: 'failed'` and `lastFailureCategory: 'AUTH_FAILED'`. Also lacked an admin-only runtime diagnostic endpoint (`GET /api/admin/redis/diagnostics`).
5. **`GET /api/matches/[id]/overs` bypassed the scorecard cache**: wired to reuse the cached scorecard loader.

## Per-Runtime Backend Selection Audit

| Runtime | Env Loader | Configured Backend | Actual Active Backend Right Now | Notes |
| --- | --- | --- | --- | --- |
| Next.js API (`next dev`) | Next.js built-in (`.env.local` > `.env`) | `upstash-rest` | **Degraded → PG fallback** (`401 WRONGPASS`) | Verified via live `GET /api/ready` |
| Simulator Worker (`src/jobs/workers/main.ts`) | `import '@/lib/load-env'` (`.env.local` > `.env`) | `upstash-rest` | **Not running** | Will use `upstash-rest` once started with valid token |
| AI Commentary Worker | Loaded via `main.ts` or standalone | `upstash-rest` | **Not running** | Gate reads PostgreSQL; permits use Redis |
| AI Analyst Worker | Loaded via `main.ts` or standalone | `upstash-rest` | **Not running** | Gate reads PostgreSQL; permits use Redis |
| WebSocket / Realtime Server (`src/realtime/server/main.ts`) | `import '@/lib/load-env'` (`.env.local` > `.env`) | `upstash-rest` (Streams fanout) | **Not running** | Note: `REDIS_URL` is empty, so native TCP `SUBSCRIBE` is inactive; REST uses `XADD`/`XREAD` Streams |
| Voice STT/TTS Runtime | Next.js API | `upstash-rest` | **Degraded (`failClosed` rate limit)** | Audio stays in-memory (`audio-cache.ts`), never in Redis |
