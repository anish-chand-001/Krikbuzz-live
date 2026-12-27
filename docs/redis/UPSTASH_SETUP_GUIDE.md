# Upstash Redis Setup Guide (Krikbuzz Live)

## Current Local Status (2026-12-27)

- `.env.local` already contains `UPSTASH_REDIS_REST_URL=https://true-bengal-263668.upstash.io`.
- That endpoint is **reachable over HTTPS**, but `UPSTASH_REDIS_REST_TOKEN` currently in `.env.local` returned **`401 WRONGPASS`** (it contains `3` whitespace characters and `1` non-base64url character — likely a mistyped/masked copy).
- **`.env.local` was NOT overwritten.** Replace `UPSTASH_REDIS_REST_TOKEN` with the exact token from your Upstash Console to enable live Upstash verification locally.

## 1. Create Upstash Database

1. Sign in to [https://console.upstash.com/](https://console.upstash.com/).
2. Click **Create Database**.
3. Choose:
   - **Name:** `krikbuzz-live-dev` (create a separate `krikbuzz-live-prod` for production!)
   - **Type:** Regional (lowest latency & free tier friendly)
   - **Region:** **`eu-central-1` (Frankfurt)** — matches your current Supabase pooler (`aws-0-eu-central-1.pooler.supabase.com`) and planned EC2 realtime host.
   - **Eviction:** Enable **`volatile-ttl`** (safe because Krikbuzz stores zero authoritative data in Redis and sets TTLs on every key).
   - **TLS:** Enabled (required).

## 2. Choose Connection Method

- **Primary (Next.js App Router, serverless, workers, local dev):** **REST API** (`@upstash/redis` + `@upstash/ratelimit` + Redis Streams `XADD`/`XREAD`). No persistent TCP socket pool needed.
- **Optional (persistent EC2 WebSocket server only):** Add **`REDIS_URL=rediss://...`** if you want native TCP `PUBLISH`/`SUBSCRIBE` push fanout instead of `1.5s` REST Stream tailing.

## 3. Configure Environment Variables

In `.env.local` (development — **never commit**):

```env
REDIS_ENABLED=true
UPSTASH_REDIS_REST_URL=https://YOUR_DEV_DB.upstash.io
UPSTASH_REDIS_REST_TOKEN=YOUR_EXACT_REST_TOKEN_NO_SPACES
REDIS_COMMAND_TIMEOUT_MS=2000
AI_CONCURRENCY_LLM=4
AI_CONCURRENCY_STT=2
AI_CONCURRENCY_TTS=2
```

In production secret manager (Vercel / AWS Secrets Manager — separate database!):

```env
REDIS_ENABLED=true
UPSTASH_REDIS_REST_URL=https://YOUR_PROD_DB.upstash.io
UPSTASH_REDIS_REST_TOKEN=YOUR_EXACT_PROD_REST_TOKEN
# Optional for persistent WS TCP Pub/Sub:
REDIS_URL=
```

## 4. Verify Live Upstash Connectivity

After pasting the real token into `.env.local`:

```bash
cd /media/anish/DEV/Krikbuzz-live
node -e '
const dotenv = require("dotenv");
dotenv.config({ path: ".env.local", override: true });
fetch(process.env.UPSTASH_REDIS_REST_URL + "/ping", {
  headers: { Authorization: "Bearer " + process.env.UPSTASH_REDIS_REST_TOKEN }
}).then(async r => console.log(r.status, await r.text()));
'
```

Expected output: `200 {"result":"PONG"}`.  
Then start the app and hit `GET http://localhost:3000/api/ready` → confirm `checks.redis.status === "ok"`.

## 5. Monitoring & Quota Tips

- Watch Upstash Console **Commands / Day**, **Bandwidth**, and **Storage**.
- Our cache envelopes cap payloads at `256 KB`, use short TTLs (`2s–15s`), cap Realtime Streams at `MAXLEN ~ 1000`, and keep raw TTS audio strictly out of Redis.
- Use **separate** Upstash databases for dev and prod; namespaces (`krikbuzz:development:*` vs `krikbuzz:production:*`) provide defense-in-depth.

## 6. Troubleshooting & Rollback

- **`401 WRONGPASS`:** Re-copy `UPSTASH_REDIS_REST_TOKEN` from Upstash Console → **REST API** (do not copy the `READONLY` token — writes/rate-limits/streams need the standard RW token; remove quotes/spaces).
- **Disable cleanly (rollback):** Set `REDIS_ENABLED=false` and restart. PostgreSQL continues serving all authoritative reads, scoring, outbox, and Demo Mode controls.
