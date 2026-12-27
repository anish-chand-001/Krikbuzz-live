# Krikbuzz Live — Vercel + Cloudflare $0 Deployment Guide

## Step 1 — Vercel Deployment (Browser OAuth, Zero Access Keys)

Option A (Fastest — GitHub integration):
1. Open [https://vercel.com/new](https://vercel.com/new) → sign in with GitHub OAuth.
2. Import **`anish-chand-001/Krikbuzz-live`** (Framework: **Next.js**, Install: `pnpm install --frozen-lockfile`, Build: `pnpm build`).
3. Before clicking **Deploy**, enter these **Environment Variables privately in Vercel Dashboard** (never paste secrets into chat or Git):

### Vercel Environment Variables Checklist

| Variable | Value / Guidance | Secret? |
| --- | --- | :---: |
| `NODE_ENV` | `production` | No |
| `APP_URL` | `https://<your-project>.vercel.app` (update after first deploy) | No |
| `NEXT_PUBLIC_APP_URL` | `https://<your-project>.vercel.app` | No |
| `NEXT_PUBLIC_API_URL` | `https://<your-project>.vercel.app` | No |
| `NEXT_PUBLIC_WS_URL` | `wss://<your-tunnel-hostname>/ws` (from Step 2) | No |
| `DATABASE_URL` | Supabase pooler URL (port `6543`) **or staging DB** | **Yes** |
| `DB_SSL_MODE` | `verify-full` | No |
| `DB_POOL_MAX` | `2` | No |
| `JWT_SECRET` | `openssl rand -base64 32` (>= 32 chars) | **Yes** |
| `REDIS_ENABLED` | `true` | No |
| `UPSTASH_REDIS_REST_URL` | Upstash REST URL | **Yes** |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash RW REST token (no spaces) | **Yes** |
| `REDIS_KEY_NAMESPACE` | `krikbuzz:production` | No |
| `AI_CONCURRENCY_LLM` / `STT` / `TTS` | `4` / `2` / `2` | No |
| `GNANI_BASE_URL` | `https://api.vachana.ai/v1` | No |
| `GNANI_MODEL` | `evon-v3.5` | No |
| `GNANI_API_KEY_PRIMARY` | Gnani API key | **Yes** |
| `AWS_REGION` | `ap-southeast-2` | No |
| `AWS_S3_BUCKET` | `krikbuzz` | No |
| `AWS_S3_BACKUP_PREFIX` | `backups/` | No |
| `AWS_S3_ASSETS_PREFIX` | `assets/` | No |

*(Do **NOT** prefix any secret with `NEXT_PUBLIC_`. Leave `DB_SSL_CA_PATH` blank on Vercel unless `certs/prod-ca-2021.crt` is traced via `outputFileTracingIncludes`.)*

Option B (CLI OAuth): install/run `npx vercel login` → complete browser OAuth → `npx vercel --prod`.

---

## Step 2 — Expose Local Realtime Server via Cloudflare Tunnel ($0)

Install `cloudflared` (official free binary from Cloudflare), then **never expose port 4001 directly on your router**.

### Quick Tunnel (Fastest demo, no domain required — URL changes on restart)
```bash
cloudflared tunnel --url http://localhost:4001
```
Copy the generated `https://<random>.trycloudflare.com` URL and set Vercel's `NEXT_PUBLIC_WS_URL` to:
```text
wss://<random>.trycloudflare.com/ws
```

### Named Tunnel (Stable URL if you add a free Cloudflare domain)
```bash
cloudflared tunnel login # Browser OAuth
cloudflared tunnel create krikbuzz-realtime
cloudflared tunnel route dns krikbuzz-realtime ws.<your-domain>
cloudflared tunnel run --url http://localhost:4001 krikbuzz-realtime
```

*(Note: Keep only `ws` routed to `localhost:4001` — `/health` stays local-only unless you explicitly need remote checks.)*

---

## Step 3 — Start Laptop-Hosted Realtime & Worker Processes

In two separate terminal tabs on your Linux laptop (with `.env.local` pointing to your **intended demo/staging DB** — **DO NOT point at prod Supabase until migrations `0002`–`0008` are approved!**):

```bash
# Tab 1: WebSocket Server + Outbox Dispatcher + Redis Streams Fanout (port 4001)
pnpm start:realtime

# Tab 2: Single Coordinator (Simulator + AI Commentary + AI Analyst)
pnpm start:simulator
```

Keep the laptop plugged in and disable sleep while the demo runs. Stop cleanly with `Ctrl+C` (`SIGTERM` drains gracefully).

---

## Step 4 — Verification Order

1. `curl https://<your-project>.vercel.app/api/health` → `{"status":"ok"}`
2. `curl https://<your-project>.vercel.app/api/ready` → `database: ok`, `redis: ok`
3. Open `https://<your-project>.vercel.app/matches` in desktop & mobile browsers
4. Sign in, open active demo match, confirm WebSocket `live` state through `wss://...`
5. Start Demo Mode as admin → confirm ball-by-ball updates, Commentary, Analyst, Ask Match, and Upstash Console activity
6. Test reconnect by stopping/restarting `cloudflared` briefly and confirming client catches up via sequence replay
