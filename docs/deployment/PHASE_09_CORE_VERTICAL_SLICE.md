# Phase 9 — Core Vertical Slice APIs & Realtime Infrastructure

**Date:** 2026-12-23
**Status:** **IMPLEMENTED & LOCALLY VERIFIED (`237/237` Vitest tests, `0` TS errors) — LIVE DEV DB E2E PENDING DEV `.env`**
**Production safety:** **Zero development tests or synthetic writes executed against production Supabase (`eu-central-1`, ref `tmew...oaod`).**

---

## 1. Architecture Summary

Phase 9 connects the approved unified Next.js / TypeScript foundation across separate runtime processes (matching the hybrid Supabase PostgreSQL + Next.js + AWS EC2 architecture):

```text
Next.js App / API Route Handlers (serverless or Node server)
  ├── POST /api/auth/signup          -> auth-service.ts -> users + user_roles (fan)
  ├── POST /api/auth/login           -> shared signAuthToken (HS256)
  ├── GET  /api/matches              -> match-service.ts (zero N+1 batched queries)
  ├── GET  /api/matches/:id/balls    -> replay.repo.ts (authoritative match_events)
  └── POST /api/matches/:id/simulate -> requireAdminUser -> simulator-control-service.ts
                                          (locks simulator_states -> matches -> work_items + audit)

EC2 Persistent Realtime Runtime (eu-central-1) — `pnpm start:realtime`
  ├── ws-server.ts (/ws, /health, /ready)
  ├── room-hub.ts (12-step register-before-HWM replay/live handoff, backpressure, heartbeat)
  └── outbox-dispatcher.ts (FOR UPDATE SKIP LOCKED -> publish outside TX -> lease-fenced ack)

EC2 Persistent Simulator Worker (eu-central-1) — `pnpm start:simulator`
  └── simulator-worker.ts (fenced `simulator_tick` work_items -> recordDeliveryTransaction)
```

- **Domain authority preserved:** Zero changes made to `src/cricket/domain/*` or `src/cricket/engine/scoringEngine.ts`. AI has zero scoring authority.
- **Schema changes:** **Zero** migrations added; all Phase 9 features reuse the verified 30-table Phase 7/8 schema.

---

## 2. Files Added / Modified

| Path | Responsibility |
|---|---|
| `src/server/auth/jwt.ts` | Shared HS256 JWT sign/verify (`iss`/`aud` validated), Bearer/cookie extraction, live-DB `requireAuthenticatedUser` / `requireAdminUser`. |
| `src/server/services/auth-service.ts` | Strict Zod `signupSchema` (`.strict()` blocks client `role`), Argon2id (`19456` KiB, `t=2`, `p=1`), atomic `users` + `user_roles ('fan')`, `23505` → `EMAIL_ALREADY_EXISTS`. |
| `src/app/api/auth/signup/route.ts` | `POST /api/auth/signup` (`429` rate limit, `400` validation, `409` duplicate, `200 { token, user }`, `httpOnly` cookie). |
| `src/app/api/auth/login/route.ts` | Updated to reuse shared `signAuthToken` and `getClientIp` (contract unchanged). |
| `src/server/services/match-service.ts` | Paginated, filtered (`status`, lowercase `format`), sorted, N+1-free public match summaries (excludes simulator internals). |
| `src/app/api/matches/route.ts` | `GET /api/matches` with strict query param validation and bounded `pageSize` (`1..50`). |
| `src/server/services/simulator-control-service.ts` | Admin-only state machine (`start`/`pause`/`resume`/`status`), canonical lock order (`simulator_states` → `matches`), `ownership_generation` fencing, `admin_audit_logs`, `simulator_tick` work item enqueue. |
| `src/app/api/matches/[id]/simulate/route.ts` | `POST /api/matches/:id/simulate` (admin RBAC, rate-limited `30/60s`). |
| `src/lib/rate-limiter.ts` | Added `simulate` limiter bucket (`30 / 60s`). |
| `src/realtime/protocol/messages.ts` | Zod inbound frame validation, close codes (`1000`–`4010`), `Sec-WebSocket-Protocol` `bearer.<jwt>` parser. |
| `src/realtime/connections/room-hub.ts` | 12-step register-before-HWM replay/live handoff, bounded `liveBuffer` (`256`), bounded send backpressure (`128` frames / `256 KiB` → `4010`), duplicate suppression, DB gap fill, per-user/IP/global limits, heartbeat eviction, periodic tail reconciler. |
| `src/realtime/server/ws-server.ts` | `ws` `WebSocketServer` on `/ws` + HTTP `/health` & `/ready`; blocks `?token=` URL queries; graceful shutdown (`1001`). |
| `src/realtime/publishers/outbox-dispatcher.ts` | Short claim TX (`FOR UPDATE SKIP LOCKED`), publishes outside TX, lease-fenced ack/retry/dead-letter. |
| `src/realtime/server/main.ts` | Standalone realtime + outbox entrypoint (`pnpm start:realtime`). |
| `src/jobs/workers/simulator-worker.ts` | Deterministic seeded delivery generator + fenced `simulator_tick` worker persisting exclusively via `recordDeliveryTransaction`. |
| `src/jobs/workers/main.ts` | Standalone simulator entrypoint (`pnpm start:simulator`). |
| `package.json` | Added `ws` (`8.23.4`), `@types/ws` (`8.18.2`), `start:realtime`, `start:simulator`. |
| Tests (`src/**/*.test.ts`) | Added unit & live local `ws` transport tests (`auth-service.test.ts`, `match-service.test.ts`, `simulator-control-service.test.ts`, `room-hub.test.ts`, `simulator-worker.test.ts`). |
| `tests/integration/phase9-vertical-slice.ts` | Guarded end-to-end dev-only integration script (refuses to run against production / without `ALLOW_DEV_DB_TESTS=true`). |

---

## 3. API & WebSocket Contracts

| Endpoint | Auth | Notes |
|---|---|---|
| `POST /api/auth/signup` | Public (`5/15m` IP) | Body `{ name, email, password }` (`.strict()`); returns `200 { token, user }` with `role: "fan"`. |
| `POST /api/auth/login` | Public (`10/15m` IP) | Unchanged PRD contract: `200 { token, user }`. |
| `GET /api/matches` | Public | Query `?status=&format=t10\|t20\|odi\|t50\|test&sort=&order=&page=&pageSize=`; returns `{ matches, pagination }`. |
| `GET /api/matches/:id/balls?since=` | Public | Unchanged Phase 7 authoritative `match_events` replay contract. |
| `POST /api/matches/:id/simulate` | Admin (`30/60s`) | Body `{ action: "start" \| "pause" \| "resume" \| "status" }`; live DB `user_roles` check; rejects non-simulator matches (`409`). |
| `WS /ws?matchId=<id>&since=<seq>` | Public stream / optional JWT | JWT via `Sec-WebSocket-Protocol: krikbuzz.v1, bearer.<jwt>` or first-frame `{"type":"auth","token":"..."}` (**never** `?token=` query param). |

---

## 4. Environment Variables & Local / EC2 Commands

Required runtime env vars (see [.env.example](file:///media/anish/DEV2/Krikbuzz-live/.env.example)):
- `DATABASE_URL` (Supabase pooler `6543`, `verify-full` + `DB_SSL_CA_PATH=certs/prod-ca-2021.crt` in prod)
- `DIRECT_DATABASE_URL` (Supabase session `5432` for migrations)
- `JWT_SECRET` (min 32 chars)
- `REALTIME_PORT` (`4001`), `REALTIME_PATH` (`/ws`), `REALTIME_HEARTBEAT_INTERVAL_MS` (`25000`), `REALTIME_RECONCILIATION_INTERVAL_MS` (`2000`), `REALTIME_MAX_BUFFERED_FRAMES` (`128`), `REALTIME_MAX_BUFFERED_BYTES` (`262144`)
- `REDIS_URL` (optional; single-instance MVP works without Redis)

Commands:
```bash
pnpm dev              # Next.js frontend & API Route Handlers
pnpm start:realtime   # Standalone WebSocket server + outbox dispatcher (EC2)
pnpm start:simulator  # Standalone fenced demo simulator worker (EC2)
```

EC2 deployment requirements (production):
- Host in **`eu-central-1`** to co-locate with the production Supabase database and minimize RTT.
- Set `NODE_ENV=production`, `DB_SSL_MODE=verify-full`, `DB_SSL_CA_PATH=certs/prod-ca-2021.crt`, and `NODE_EXTRA_CA_CERTS=certs/prod-ca-2021.crt`.
- Terminate TLS (`wss://`) in front of `REALTIME_PORT` (reverse proxy / ALB).
- Single EC2 instance is an MVP topology — **do not claim 100,000 concurrent-connection capacity without multi-instance Redis Pub/Sub fan-out and measured load tests.**

---

## 5. Verification Results (Actual Executed Output)

| Check | Result | Evidence |
|---|---|---|
| `pnpm type-check` | **PASS** | `tsc --noEmit` exit `0`, `0` errors |
| `pnpm test` | **PASS** | **`19/19` test files, `237/237` tests passed, `0` type errors** |
| Local `ws` transport test (`room-hub.test.ts`) | **PASS** | `/health`, URL token rejection, `4001` bad subprotocol JWT, `106..110` + concurrent `111` + live `112` handoff, gap fill, `ping`/`pong`, `1001` graceful shutdown |
| Live dev PostgreSQL E2E (`phase9-vertical-slice.ts`) | **NOT RUN (by design)** | Local `.env` currently targets production (`eu-central-1`); script hard-blocks prod URLs |
| Phase 7 dev DB `0001_lock_public_api_access.sql` sync | **NOT RUN (by design)** | Requires switching `.env` back to the isolated dev project (`eu-north-1`) |

---

## 6. Known Limitations & Security Notes

1. **Dev/Prod env separation:** Because `.env` currently points to production (`eu-central-1`), running `pnpm db:migrate` on the Phase 7 dev DB (`eu-north-1`) and executing `ALLOW_DEV_DB_TESTS=true npx tsx tests/integration/phase9-vertical-slice.ts` require a separate dev `.env` file.
2. **Token refresh / mid-session expiry:** Public match streams continue broadcasting after JWT expiry per `REALTIME_AND_WEBSOCKET_SPECIFICATION.md` §2; authenticated user-scoped private channels are not yet introduced.
3. **Frontend UI pages & remaining PRD endpoints:** `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`, `POST /api/matches/:id/chat`, `POST /api/matches/:id/ask`, and live Next.js UI match-centre pages are the next milestone.
4. **In-memory rate limiting without Redis:** Multi-instance deployments must configure `REDIS_URL` for shared rate-limit quotas and cross-instance WebSocket fan-out.
5. **Load testing:** Zero staged load tests (`200 → 100k`) have been executed.
