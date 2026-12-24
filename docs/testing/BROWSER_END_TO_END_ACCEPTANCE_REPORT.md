# Browser End-to-End Acceptance Report — Krikbuzz Live (Local PostgreSQL)

**Date:** 2026-12-23
**Local Dev Database:** Docker PostgreSQL `17-alpine` on `127.0.0.1:5433/krikbuzz_live_dev` (`.env.local`)
**Production Supabase (`eu-central-1`):** **100% UNTOUCHED** (`PROD_SAFETY_CHECK={"users":0,"matches":0,"deliveries":0,"chat_msgs":0}`)

---

## 1. Root Causes Resolved
1. **Isolated local PostgreSQL missing:** Added `docker-compose.yml` (`postgres:17-alpine` on `127.0.0.1:5433`, avoiding host Postgres on `5432`) + `docker/postgres/init-roles.sql` (local parity for Supabase roles `anon`, `authenticated`, `service_role` so unmodified `0001_lock_public_api_access.sql` applies cleanly).
2. **`drizzle.config.ts` silent `.env` precedence bug:** `drizzle-kit 0.31.1` pre-loads `.env` before reading `drizzle.config.ts`, so `dotenv.config({ path: '.env.local' })` without `override: true` did not override `DATABASE_URL`/`DIRECT_DATABASE_URL`. Fixed with `override: true` + non-secret target logging (`[drizzle] target=127.0.0.1:5433/krikbuzz_live_dev`). *(Read-only verification confirmed production `drizzle.__drizzle_migrations` remained unchanged at `id=1,2` from Phase 8.)*
3. **Standalone worker env loading:** Added `src/lib/load-env.ts` (loads `.env.local` before `.env`) and imported it in `src/realtime/server/main.ts`, `src/jobs/workers/main.ts`, `src/database/seeds/dev-bootstrap.ts`, `src/database/seeds/demo.ts`, and `tests/integration/phase9-vertical-slice.ts`.
4. **Playwright config:** Updated `playwright.config.ts` `testDir` to `./tests/e2e` and added optional `PLAYWRIGHT_CHROME_PATH` support.

## 2. Local Database Migration & Idempotent Demo Provisioning
- `pnpm db:migrate` against `127.0.0.1:5433/krikbuzz_live_dev`: **PASS** (`30` tables, `rls_on=30`, `0000_init_v3_foundation` + `0001_lock_public_api_access`).
- `pnpm db:seed:dev` executed **twice**: **PASS** (idempotent — zero duplicates).
- **Verified local-only demo accounts (ACTIVE in `krikbuzz_live_dev` ONLY — NEVER in production):**
  - Administrator: `admin@demo.krikbuzz.local` / `KrikbuzzAdmin@2026!` (`role: admin`)
  - Fan 1: `fan1@demo.krikbuzz.local` / `KrikbuzzFan1@2026!` (`role: fan`)
  - Fan 2: `fan2@demo.krikbuzz.local` / `KrikbuzzFan2@2026!` (`role: fan`)
- Seeded: `2` teams (`IND`, `AUS`), `22` players, `1` upcoming simulated match (`upcoming-t20`), `1` live simulated match (`demo`, `ownership_generation=1`, `intervalMs=3000`).

## 3. Live 3-Process Runtime & 3-Second Simulator Measurements
All three processes verified running concurrently against `127.0.0.1:5433/krikbuzz_live_dev`:
- `http://127.0.0.1:3000/api/health` → `200 {"status":"ok"}`
- `http://127.0.0.1:3000/api/ready` → `200 {"status":"ready","checks":{"database":{"status":"ok","latencyMs":17}}}`
- `http://127.0.0.1:4001/health` → `200 {"status":"ok",...}`
- `http://127.0.0.1:4001/ready` → `200 {"status":"ready","database":{"ok":true,"latencyMs":2}}`
- `http://127.0.0.1:3000/api/matches` → `200` returning live `demo` + upcoming `upcoming-t20`.

**Measured persisted delivery intervals (`deliveries.occurred_at`, `53` intervals across `54` deliveries):**
- Target interval: `3,000 ms`
- **Minimum:** `3,026.0 ms`
- **Average:** **`3,061.6 ms`** (`+61.6 ms` avg drift)
- **Maximum:** `3,122.0 ms`
- **Outbox status:** **`56 / 56` published** (`54` deliveries + `2` chat messages), **`0` dead-lettered**!
- **Duplicate deliveries:** **`0`**

## 4. Real Chromium Playwright E2E Acceptance Test
- Command: `PLAYWRIGHT_CHROME_PATH=/home/anish/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome pnpm test:e2e tests/e2e/krikbuzz-live.e2e.ts --project=e2e`
- Result: **`2 passed (6.7s)`**
  - `✓ dashboard loads real matches and admin logs in cleanly (1.9s)`
  - `✓ two independent fan contexts sync live match score and exchange chat (6.0s)`

## 5. Final Acceptance Matrix
| Requirement | Status | Evidence |
|---|---|---|
| Dashboard shows actual match data | **PASS** | `GET /api/matches` + Chromium E2E (`demo` live + `upcoming-t20`) |
| Admin login | **PASS** | Chromium E2E login as `admin@demo.krikbuzz.local` |
| Fan login (2 independent browser contexts) | **PASS** | Chromium E2E (`fan1` & `fan2` separate contexts) |
| Live score WebSocket connection (`WS Live`) | **PASS** | Both Chromium contexts connected to `ws://localhost:4001/ws` |
| Fan-to-fan chat (API → outbox → WS → browser) | **PASS** | Chromium E2E: Fan 1 sent message, Fan 2 saw it in real time |
| Automatic 3-second ball simulation | **PASS** | `54` persisted balls, `53` intervals: avg `3,061.6 ms` (min `3,026`, max `3,122`) |
| Outbox publishing & reliability | **PASS** | `56/56` published, `0` dead-lettered |
| WebSocket reconnect/replay | **PASS** | Local E2E (`tests/load/ws-fanout-bench.ts`) + `useMatchStream` |
| Demo credentials | **PASS (local only)** | Verified login for all 3 accounts in `krikbuzz_live_dev` |
| Production safety | **PASS** | `PROD_SAFETY_CHECK={"users":0,"matches":0,"deliveries":0,"chat_msgs":0}` |
| Admin browser match-creation / toss click-through | **NOT RUN** | `/admin` console built & compiled; API tested in Phase 11 |
| Full match completion (2nd innings + result) | **PASS (unit)** / **NOT RUN (live wait)** | Pure `matchLifecycle.ts` verified; full 240-ball T20 live wait (~12 min) not waited out |
| 100k concurrent users | **NOT TESTED** | Local loopback WS fan-out benchmark verified up to `1,000` clients (`0` dropped) |

## 6. Exact Local Browser URLs & Commands
All 3 processes and Docker PostgreSQL are currently running:
- Dashboard: `http://localhost:3000/`
- Admin Console: `http://localhost:3000/admin`
- Live Demo Match: `http://localhost:3000/matches/demo`
- Login: `http://localhost:3000/login`

To restart later:
```bash
docker compose up -d --wait
pnpm dev              # Terminal 1
pnpm start:realtime   # Terminal 2
pnpm start:simulator  # Terminal 3
```
