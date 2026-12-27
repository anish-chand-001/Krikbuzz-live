# Krikbuzz Live — Production Readiness Audit

**Date:** 2026-12-27  
**Target:** AWS ECS Fargate (`eu-central-1`, Frankfurt — co-located with Supabase PostgreSQL)  
**Product:** Krikbuzz Live: a live cricket match centre with AI

## 1. Runtime Architecture & Required Processes

| Process | Entrypoint / Command | Port | Scaling |
| --- | --- | --- | --- |
| **Web & API (`krikbuzz-web`)** | `node server.js` (Next.js standalone) | `3000` | Stateless (`1+` tasks) |
| **Realtime WS (`krikbuzz-realtime`)** | `pnpm start:realtime` (`src/realtime/server/main.ts`) | `4001` (`/ws`, `/health`, `/ready`) | Persistent (`1+` tasks; cross-instance Redis Streams fanout) |
| **Simulator + AI Workers (`krikbuzz-workers`)** | `pnpm start:simulator` (`src/jobs/workers/main.ts`) | None (outbound only) | **Single active coordinator (`desired_count = 1`)**; runs `SimulatorWorker`, `AiCommentaryWorker`, and `AiAnalystWorker` inside one process (do NOT launch duplicate `start:ai-commentary`) |

## 2. Verified Live External Dependencies

| Dependency | Status | Evidence |
| --- | --- | --- |
| **Supabase PostgreSQL (`eu-central-1`)** | **Reachable (READ audit done)** | `aws-0-eu-central-1.pooler.supabase.com:6543/postgres` — **only `0000` & `0001` applied** (`30` tables, `matches.is_demo = false`/absent). **`0002`–`0008` unapplied!** |
| **Upstash Redis REST** | **Verified LIVE (`8/8`)** | `https://true-bengal-263668.upstash.io` — `PING 200 PONG (370ms)`, `GET p50=74.08ms`, Streams, Lua locks/semaphores, `@upstash/ratelimit`, presence all passed (`krikbuzz:development` namespace). Production must use `krikbuzz:production` or separate DB. |
| **Gnani AI (`evon-v3.5`, `prisma-v3.0`, `timbre-v3.0`)** | Verified earlier (`docs/ai/`) | Primary key configured; fallback key is placeholder (ignored by client). |
| **Local Deploy Tooling** | Partial | `docker 29.10.2`, `node v22.23.5`, `pnpm 9.15.9` installed. **`aws` CLI, `terraform`, and `cdk` are NOT installed locally.** |

## 3. Existing Security Controls

- JWT auth (`HS256`, `iss`/`aud` checked, DB role/status reloaded every request) + HTTP-only cookies + CSRF origin checks.
- RLS enabled on public tables (`0001_lock_public_api_access.sql` + `0008_demo_session_management.sql`).
- Strict CSP (`wss:` / `https:` only in production), HSTS, `Permissions-Policy: microphone=(self)`, `media-src 'self' blob:`.
- Distributed fail-closed rate limiting on auth, admin/demo, and AI routes.
- Centralized AI Execution Gate (Demo Mode OFF blocks automated demo Gnani calls).
- Authoritative PostgreSQL `simulator_states.ownership_generation` + `pg_advisory_xact_lock`.

## 4. Production Deployment Blockers (Approval Gates)

1. **AWS Credentials & Tooling:** `aws` CLI and `terraform` are not installed/authenticated in this environment.
2. **Billable Resource Approval:** Owner must approve the [PRODUCTION_COST_ESTIMATE.md](file:///media/anish/DEV/Krikbuzz-live/docs/deployment/PRODUCTION_COST_ESTIMATE.md) budget before running `terraform apply`.
3. **Production Supabase Migrations (`0002`–`0008`):** 7 unapplied migrations require explicit owner approval (see [PRODUCTION_DATABASE_MIGRATION_PLAN.md](file:///media/anish/DEV/Krikbuzz-live/docs/deployment/PRODUCTION_DATABASE_MIGRATION_PLAN.md)).
4. **Domain & ACM Certificate:** Supply owned domain name & approve Route 53/DNS records for HTTPS/WSS (`wss://`).
5. **Isolated Production Upstash Database:** Recommended separate `krikbuzz-live-prod` Upstash DB (`eu-central-1`) instead of sharing the dev DB.

## 5. Readiness Scorecard

- **Application Code & Type Safety:** Ready (`0` TS errors, `390/390` unit tests, `next build` passes).
- **Upstash Redis Integration:** Verified live (`8/8` checks against dev DB).
- **Docker Containerization:** Ready ([Dockerfile](file:///media/anish/DEV/Krikbuzz-live/Dockerfile), [Dockerfile.worker](file:///media/anish/DEV/Krikbuzz-live/Dockerfile.worker)).
- **Terraform IaC & OIDC CI/CD:** Ready for review ([infra/terraform/](file:///media/anish/DEV/Krikbuzz-live/infra/terraform/), [deploy-aws.yml](file:///media/anish/DEV/Krikbuzz-live/.github/workflows/deploy-aws.yml)).
- **Production Database & AWS Live State:** **Blocked by owner approval gates above.**
