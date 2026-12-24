# Krikbuzz Live — Operations Guide

## Health & Readiness Endpoints
- **Next.js Liveness:** `GET /api/health` → `200 { "status": "ok" }`
- **Next.js Readiness:** `GET /api/ready` → `200 { "status": "ready", "checks": { "database": { "status": "ok", "latencyMs": ... } } }` (`503` if PostgreSQL unreachable)
- **Realtime Liveness:** `GET :4001/health` → `{ status, connections, rooms, metrics: { uptimeSeconds, counters, timings } }`
- **Realtime Readiness:** `GET :4001/ready` → DB probe + room/connection counts

## Observability & Structured Logging
- Pino JSON logging (`src/lib/logger.ts`) redacts `password`, `token`, `accessToken`, `refreshToken`, `apiKey`, `secret`, `authorization`, and `cookie`.
- In-process low-cardinality metrics registry (`src/lib/observability/metrics.ts`) tracks counters and timings (`ws.connections.accepted`, simulator tick drift & processing ms) without exposing user PII or secrets.
- `getRequestId()` helper propagates/generates `x-request-id` correlation IDs.

## Required Production Environment Variables
- `NODE_ENV=production`
- `DATABASE_URL` (Supabase pooler `port 6543`, `pgbouncer=true`)
- `DIRECT_DATABASE_URL` (Supabase session `port 5432` for Drizzle migrations)
- `DB_SSL_MODE=verify-full` (app **refuses** `disable` or `require` in production)
- `DB_SSL_CA_PATH=certs/prod-ca-2021.crt` & `NODE_EXTRA_CA_CERTS=certs/prod-ca-2021.crt`
- `JWT_SECRET` (min 32 random chars)
- `REALTIME_PORT=4001`, `REALTIME_PATH=/ws`
- Optional: `REDIS_URL` (required only when scaling horizontally past 1 realtime/API instance)

## Deployment Topology (Hybrid Supabase + AWS)
- Co-locate EC2 realtime (`pnpm start:realtime`) and simulator (`pnpm start:simulator`) in **`eu-central-1`** to match the production Supabase project and minimize RTT.
- Terminate TLS (`wss://`) in front of `REALTIME_PORT`.
- **Capacity honesty:** Single EC2 instance is an MVP topology. Do **not** claim 100,000 concurrent-connection capacity without Redis Pub/Sub fan-out, ALB/ASG, and measured load tests.
