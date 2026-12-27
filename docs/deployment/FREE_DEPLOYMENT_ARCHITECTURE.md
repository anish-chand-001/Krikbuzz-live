# Krikbuzz Live — $0 Free Deployment Architecture (Vercel + Cloudflare)

**Date:** 2026-12-27  
**Target Budget:** **$0 / month** (Hackathon Demonstration)  
**Replaces:** Planned AWS ECS Fargate deployment (~$74/mo) — **no new AWS resources created; existing S3 bucket `krikbuzz` (`ap-southeast-2`) remains untouched.**

## Architecture Split

| Component | Runs On | Plan / Cost | Notes |
| --- | --- | --- | --- |
| **Next.js Frontend + Compatible API Routes + Static Assets** | **Vercel** | Hobby (**$0**) | Deployed via GitHub repo `anish-chand-001/Krikbuzz-live` |
| **HTTPS / Proxy / WebSocket Ingress** | **Cloudflare Tunnel (`cloudflared`)** | Free (**$0**) | Exposes local `localhost:4001` safely over `wss://` — zero open router/firewall ports |
| **WebSocket Server (`start:realtime`)** | **Developer Linux Laptop** | **$0** | Temporary demo host (must stay awake/online during demo) |
| **Simulator + Commentary + Analyst Workers (`start:simulator`)** | **Developer Linux Laptop** | **$0** | Single process, `pg_advisory_xact_lock` + lease fencing preserved |
| **Authoritative Database** | **Supabase PostgreSQL (`eu-central-1`)** | Existing | Unchanged — **sole source of truth** |
| **Redis (Cache / Ratelimit / Streams / Presence / Permits)** | **Upstash Redis REST** | Existing | Unchanged (`krikbuzz:production` vs `krikbuzz:development` namespaces) |
| **AI Provider** | **Gnani AI** | Existing | Unchanged (Demo OFF blocks automated demo calls) |
| **Object Storage** | **AWS S3 (`krikbuzz`, `ap-southeast-2`)** | Existing | Unchanged |

## Read-Only Compatibility Audit Findings

1. **Tooling check:** `vercel`, `cloudflared`, and `wrangler` CLIs are **not installed locally** yet (`git` remote is `https://github.com/anish-chand-001/Krikbuzz-live.git`; `npx` is available). Official Antigravity marketplace plugins exist for both **Vercel** and **Cloudflare**.
2. **`output: 'standalone'` (`next.config.js`):** Works best disabled when `process.env.VERCEL` is set (`output: process.env.VERCEL ? undefined : 'standalone'`).
3. **`argon2` native module (`/api/auth/login`, `/api/auth/signup`):** Runs on Node.js runtime (not Edge). Needs `experimental: { serverComponentsExternalPackages: ['argon2'] }` in `next.config.js` so Vercel's bundler keeps the native module external.
4. **TLS CA file (`DB_SSL_CA_PATH` in `src/database/index.ts`):** `readFileSync(caPath)` can fail on Vercel serverless if `certs/prod-ca-2021.crt` is not traced into the function bundle. Add `outputFileTracingIncludes` OR leave `DB_SSL_CA_PATH` unset on Vercel (Node uses Mozilla root CAs for `rejectUnauthorized: true`).
5. **Serverless Pool Size:** Set `DB_POOL_MAX=2` on Vercel (Supabase Transaction Pooler port `6543`) so concurrent lambdas do not exhaust connections.
6. **Timeouts:** Vercel Hobby defaults to `10s` (allows up to `60s` with `export const maxDuration = 60` on `/api/matches/[id]/voice`, `/ask`, and `/analysis`).
7. **CSP (`next.config.js`):** Already allows `connect-src 'self' wss: https:` in production — works with both `*.vercel.app` and `wss://*.trycloudflare.com/ws` **without weakening CSP**.
8. **Critical DB Blocker:** Production Supabase (`eu-central-1`) still has **only migrations `0000` and `0001` applied** (`30` tables, `0` matches). Migrations **`0002`–`0008`** are **NOT applied**, so Commentary batches, Analyst, Ask Match, Voice, and Demo Mode (`matches.is_demo`) **will error against prod Supabase** until you approve migrating (or point Vercel at a staging DB for the hackathon demo!).

## Free-Tier Limitations (Honest)

- **Not HA / not 24×7:** If your laptop sleeps, disconnects, or reboots, WebSockets and the simulator stop.
- **Quick Tunnel URL (`*.trycloudflare.com`)** rotates every restart — update `NEXT_PUBLIC_WS_URL` in Vercel (or bind a free Cloudflare domain hostname for a stable URL).
- **Vercel Hobby:** Non-commercial/personal use, serverless execution timeout (`60s` max), cold starts on infrequently hit routes.
- **Future alternative (not built now):** Cloudflare Durable Objects could replace the laptop WebSocket server later if you need always-on cloud WebSockets.
