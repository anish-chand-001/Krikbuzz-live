# Production Redis Verification (Upstash REST)

## Verified Against Live Upstash Development DB (`2026-12-27`)

- Host: `https://true-bengal-263668.upstash.io`
- Namespace: `krikbuzz:development`
- Script: [upstash-live-verify.ts](file:///media/anish/DEV/Krikbuzz-live/tests/integration/upstash-live-verify.ts) — **`8/8` PASSED (`UPSTASH_LIVE_VERIFICATION_PASSED`)**:
  1. `PING`: `200 PONG (370ms)`
  2. `SET`/`GET`/`DEL`: `GET p50=74.08ms p95=79.17ms`
  3. Cache-aside write/hit (`getOrLoadCached`)
  4. Atomic Lua distributed lock & compare-and-delete release
  5. Atomic Lua sorted-set concurrency semaphore
  6. Distributed rate limiting (`backend=upstash-ratelimit`)
  7. Sorted-set viewer presence (`ZADD`/`ZCARD`/`ZREM`)
  8. Redis Streams cross-instance fanout (`XADD MAXLEN ~` / `XREAD`)
- Runtime diagnostics snapshot: `configuredBackend="upstash-rest"`, `selectedBackend="upstash-rest"`, `connectionStatus="connected"`, `authStatus="ok"`, `fallbackActive=false`, `fallbackCount=0`.

## Production Status

- **`BLOCKED BY OWNER ACTION`:** Provision a separate production Upstash database (`krikbuzz-live-prod`, `eu-central-1`, `volatile-ttl` eviction) and store its `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` in AWS Secrets Manager with `REDIS_KEY_NAMESPACE=krikbuzz:production`.
