# Krikbuzz Live — Redis Feature Acceptance Report

**Date:** 2026-12-27

## Honest Feature-by-Feature Status

| Feature | PostgreSQL Role | Redis Role | Current Status |
| --- | --- | --- | --- |
| Upstash Authentication (`PING`) | — | REST Bearer auth | **BLOCKED BY CREDENTIALS** (`401 WRONGPASS` / whitespace in token) |
| Runtime Diagnostics (`/api/ready` + `/api/admin/redis/diagnostics`) | Healthy (`1ms`) | Explicit `authStatus` & `fallbackActive` | **VERIFIED LIVE** (reports `invalid_format` honestly; admin route returns `401` to anonymous) |
| Match Detail / Scorecard / Overs Caching | Authoritative reads | Cache-aside (`2s` TTL + single-flight + `SET NX PX` lock) | **VERIFIED AGAINST LOCAL REDIS ONLY** / **FALLBACK ACTIVE** against Upstash |
| Post-Commit Cache Invalidation (incl. `'current'` keys) | Authoritative write | Awaited post-commit `DEL` | **VERIFIED IN UNIT TESTS & CODE** / **BLOCKED BY CREDENTIALS** for live Upstash |
| Global & Match Leaderboard Caching | Authoritative SQL (`is_demo=false AND source='provider'`) | Cache-aside (`10s` / `5s`) | **VERIFIED AGAINST LOCAL REDIS ONLY** / **FALLBACK ACTIVE** against Upstash |
| Distributed API Rate Limiting | — | `@upstash/ratelimit` (REST) / Lua (TCP), `failClosed` on auth/admin/AI | **VERIFIED AGAINST LOCAL REDIS ONLY** (`failClosed` unit-tested) / **BLOCKED BY CREDENTIALS** for live Upstash |
| AI Execution Gate (Demo OFF/ON + stale cycle) | Authoritative `demo_sessions` check | — | **VERIFIED AGAINST LOCAL POSTGRESQL** (`CHECK 7` & `CHECK 8` passed) |
| AI Concurrency Permits (LLM / STT / TTS) | Provider policy | Atomic Lua sorted-set lease semaphore | **VERIFIED AGAINST LOCAL REDIS ONLY** / **BLOCKED BY CREDENTIALS** for live Upstash |
| AI Context L2 Cache | Authoritative snapshot | Versioned `(matchUuid, cycleId, lastSeq, version)` cache | **VERIFIED IN CODE & BUILD** / **BLOCKED BY CREDENTIALS** for live Upstash |
| Realtime Cross-Instance Fanout | Durable `outbox_events` | Redis Streams (`XADD MAXLEN ~` / `XREAD`) + optional TCP Pub/Sub | **VERIFIED AGAINST LOCAL REDIS ONLY** (2-node stream test passed) / **BLOCKED BY CREDENTIALS** for live Upstash |
| Viewer Presence & Typing Indicators | Match validation / auth | TTL sorted sets (`connectionId` / `userId`) | **VERIFIED AGAINST LOCAL REDIS ONLY** / **BLOCKED BY CREDENTIALS** for live Upstash |
| Demo Session Active Cache | Authoritative `demo_sessions` | Disposable `3s` read cache invalidated post-commit | **VERIFIED AGAINST LOCAL POSTGRESQL** / **FALLBACK ACTIVE** against Upstash |
| Live Multi-Process App E2E (Next + Realtime + Simulator → Upstash) | — | End-to-end | **NOT VERIFIED** (blocked by invalid token in `.env.local`; workers not running) |

## Automated Suite Results (Post-Repair)

- `pnpm type-check`: **`0` errors**
- `pnpm test`: **`40/40` files, `390/390` tests passed**
- [redis-local-e2e.ts](file:///media/anish/DEV/Krikbuzz-live/tests/integration/redis-local-e2e.ts) (prior run against `redis:7-alpine` + local PG): **`8/8` checks passed** (`REDIS_LOCAL_INTEGRATION_PASSED`)
- `upstash-live-verify.ts`: stopped cleanly on `INVALID_TOKEN_FORMAT` (`UPSTASH_BLOCKED_CONFIG`)
