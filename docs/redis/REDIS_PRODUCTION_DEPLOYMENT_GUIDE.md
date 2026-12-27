# Krikbuzz Live — Redis Production Deployment Guide

> **Production Safety Notice:** No production credentials, Supabase settings, or Upstash databases were modified or deployed during this task. Execute the steps below **only** after explicit owner approval.

## 1. Separate Databases for Development & Production

- Provision **two separate Upstash Redis databases** (never share credentials):
  - **Development:** `krikbuzz-dev` (with `REDIS_KEY_NAMESPACE=krikbuzz:development` or `NODE_ENV=development`)
  - **Production:** `krikbuzz-prod` (with `REDIS_KEY_NAMESPACE=krikbuzz:production` or `NODE_ENV=production`)
- **Region selection:** Match your Supabase PostgreSQL / EC2 region (`eu-central-1` Frankfurt based on current pooler host `aws-0-eu-central-1.pooler.supabase.com`) to minimize RTT.

## 2. Production Secrets Checklist

Set these server-only environment variables in your hosting platform (Vercel / EC2 Secrets Manager / systemd env file — **never** `NEXT_PUBLIC_`):

- `REDIS_ENABLED=true`
- `UPSTASH_REDIS_REST_URL=https://<prod-db>.upstash.io`
- `UPSTASH_REDIS_REST_TOKEN=<prod-rest-token>`
- `REDIS_URL=rediss://default:<prod-password>@<prod-db>.upstash.io:6379` *(optional — only required on persistent EC2 WS workers if you want native TCP `PUBLISH`/`SUBSCRIBE` push instead of REST Stream polling)*
- `REDIS_COMMAND_TIMEOUT_MS=2000`
- `AI_CONCURRENCY_LLM=4`
- `AI_CONCURRENCY_STT=2`
- `AI_CONCURRENCY_TTS=2`

## 3. Rollout Order

1. Deploy production secrets to **Next.js web app**, **standalone worker process**, and **standalone realtime server**.
2. Restart services cleanly (`start:realtime`, `start:simulator`, Next.js).
3. Verify `GET /api/ready` reports `checks.redis.status === "ok"` and `checks.redis.namespace === "krikbuzz:production"`.
4. Confirm zero `401 WRONGPASS` warnings in logs.
5. Verify Demo Mode OFF blocks automated demo AI jobs and live matches serve cached scorecards (`redis.cache.hit.*` incrementing).

## 4. Rollback

Set `REDIS_ENABLED=false` and restart services (zero database migrations are required; PostgreSQL remains 100% authoritative).
