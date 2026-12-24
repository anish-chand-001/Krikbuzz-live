# Phase 7 — Supabase Runtime Database Setup & Validation Report

**Date:** 2026-12-23
**Database target:** Development Supabase PostgreSQL `17.12` (`db=postgres`, `user=postgres`, `schema=public`, `eu-north-1` pooler — **zero credentials/URLs printed**)
**Migration applied:** `0000_init_v3_foundation.sql` (Drizzle Kit `0.31.1`)
**Overall status:** **RUNTIME-VALIDATED WITH 2 SECURITY HARDENING ITEMS PENDING** (RLS / `anon`+`authenticated` grants, and CA-verified TLS `verify-full`)

---

## 1. Preflight & Pre-Migration Database State

- **Environment classification (non-secret):**
  - `DATABASE_URL`: Supabase transaction pooler (`port 6543`, `pgbouncer=true`, no `sslmode` param)
  - `DIRECT_DATABASE_URL`: Supabase session pooler (`port 5432`, no `sslmode` param)
  - `DB_SSL_MODE=require`, `DB_POOL_MAX=10`, `DB_POOL_MIN=0`, `NODE_ENV=development`, `REDIS_URL` unset, `JWT_SECRET` length `44` chars
- **TLS probe result (executed live):**
  - `rejectUnauthorized=true` (without custom Supabase CA bundle): **FAIL** (`SELF_SIGNED_CERT_IN_CHAIN`) on both `6543` and `5432`
  - `rejectUnauthorized=false` (`DB_SSL_MODE=require`): **PASS** on both `6543` and `5432`
- **Pre-migration DB state (read-only inspection):**
  - `public` tables: **`0`**
  - `public` enums: **`0`**
  - `drizzle.__drizzle_migrations`: **`schema_absent`**
  - Clean empty Supabase development project confirmed — safe to execute `0000_init_v3_foundation.sql`.

---

## 2. Migration Execution & Schema Parity Verification

- **Command:** `pnpm db:migrate` → **PASS (`EXIT_MIG=0`, 48s)**
- **Migration journal recorded:** `drizzle.__drizzle_migrations` → `id=1`, `hash=7dfe2e7aee8606093d295806e9fe0e1cca1453ffefe7bd36bfbc28026b5f2dde`, `created_at=1798018914893`.
- **Schema parity (actual live PostgreSQL vs Drizzle schema & SQL):**
  - **Tables:** **`30 / 30`** exact match (`admin_audit_logs`, `ai_ask_requests`, `ai_commentary`, `ai_usage_records`, `chat_messages`, `chat_moderation_records`, `data_correction_logs`, `deliveries`, `delivery_wickets`, `innings`, `match_cycles`, `match_events`, `match_leaderboard_entries`, `match_results`, `match_squads`, `match_teams`, `match_tosses`, `matches`, `outbox_events`, `players`, `points_ledger`, `prediction_results`, `prediction_rounds`, `predictions`, `simulator_states`, `teams`, `user_roles`, `users`, `venues`, `work_items`).
  - **Column counts:** Exact match on all 30 tables (`deliveries:25`, `work_items:17`, `innings:16`, `matches:14`, `ai_ask_requests:12`, `outbox_events:12`, `ai_commentary:11`, `ai_usage_records:11`, `data_correction_logs:11`, `prediction_rounds:11`, `players:10`, `points_ledger:10`, `users:10`, etc.).
  - **Enums & value ordering:** **`20 / 20`** exact match (including lowercase `match_format: t10|t20|odi|t50|test`, `user_role: fan|admin`, `match_status`, `prediction_bucket: 0-5|6-10|11+`, `wicket_kind`).
  - **Primary keys:** **`30`**
  - **Foreign keys:** **`61 / 61`** (`57` `RESTRICT`, `3` `SET NULL`, `1` `CASCADE`, all `ON UPDATE NO ACTION`).
  - **Unique constraints:** **`28`**
  - **Named `CHECK` constraints:** **`40`** (zero subqueries).
  - **Indexes:** **`90`** total (**`32`** secondary indexes).
  - **Schema parity diff:** **Zero discrepancies.**

---

## 3. Database Security & Access Control Audit (HIGH-Severity Action Item)

- **RLS status:** `TABLES_RLS_ON = 0`, **`TABLES_RLS_OFF = 30`**, `RLS_POLICIES_COUNT = 0`.
- **Supabase default role grants in `public`:**
  - `anon`: **`90`** table privilege rows
  - `authenticated`: **`90`** table privilege rows
  - `service_role`: **`90`** table privilege rows
  - `postgres`: **`210`** table privilege rows
- **Security boundary assessment:**
  - Krikbuzz Live accesses PostgreSQL **exclusively** through trusted server-side `postgres` connections (Next.js Route Handlers + EC2 workers).
  - **HIGH-severity risk:** Because Supabase PostgREST automatically exposes `public` tables granted to `anon` / `authenticated` when RLS is off, sensitive tables (`users.password_hash`, `admin_audit_logs`, `points_ledger`, `deliveries`, `outbox_events`) are reachable via the Supabase REST API if the project URL + `anon` key are ever used or leaked.
  - **Recommended remediation (NOT applied silently — awaiting owner approval):** Enable RLS on all 30 `public` tables with zero `anon`/`authenticated` policies (deny-by-default) AND/OR revoke table privileges from `anon` and `authenticated` in a dedicated additive migration `0001_lock_public_api_access.sql`. Direct server-side `postgres` connections bypass RLS as table owner.
- **TLS hardening note:** `DB_SSL_MODE=require` (`rejectUnauthorized: false`) works today because Supabase's pooler cert chain is self-signed relative to Node's default CA bundle. For production, download the Supabase root CA cert and switch to `verify-full` (`NODE_EXTRA_CA_CERTS`).

---

## 4. Demo Seed Verification (`pnpm db:seed`)

- **Defect caught & fixed:** `src/database/seeds/demo.ts` did not load `.env` under `tsx`, causing Run 1 to fail with `DATABASE_URL is required for database operations`. Added `import 'dotenv/config';` at line 1 of `demo.ts`.
- **Idempotency run (executed live over `port 6543` transaction pooler):**
  - Run 1: **`EXIT_SEED1=0`** — `"Seeded demo match cleanly"`
  - Run 2: **`EXIT_SEED2=0`** — `"Demo match already seeded"`
- **Verified DB row counts after seed + IT cleanup:** `teams: 2`, `players: 22`, `matches: 1`, `cycles: 1`, `innings: 1`, `sim_states: 1`, `deliveries: 0`, `events: 0`, `outbox: 0`, `work_items: 0`.

---

## 5. Real PostgreSQL Integration Tests (`tests/integration/db-runtime-validation.ts`)

### First run caught 2 genuine PostgreSQL SQL bugs (fixed immediately!)
1. **`src/database/repositories/outbox.repo.ts` (`IT-10`):** `invalid reference to FROM-clause entry for table "o"` — PostgreSQL forbids referencing the `UPDATE` target alias inside an explicit `INNER JOIN` on `FROM`. Fixed to `FROM claimed c, match_events e WHERE o.id = c.id AND e.id = o.event_id`.
2. **`src/database/repositories/work-item.repo.ts` (`IT-11`):** `malformed array literal: "it_test_job"` — Drizzle bound JS array as scalar tuple inside `ANY($1)`. Fixed to parameterized `job_type IN (...)`.

### Final Live Supabase Run (`EXIT_IT=0` — **`12 / 12` PASS**)

| Case | Result | Evidence |
|---|---|---|
| `IT-01` Health check (`6543` pooler) | **PASS** | `ok=true, latencyMs=2090` (cold TLS connect from dev box to `eu-north-1`) |
| `IT-02` Atomic delivery + event + outbox + work_item | **PASS** | `seq=1, totalRuns=4, outbox=pending` |
| `IT-03` Full rollback on mid-TX error | **PASS** | `rolled_back=true, lastSeq=1, inningsRuns=4` |
| `IT-04` Duplicate `idempotency_key` | **PASS** | `deduplicated=true, seq=1` |
| `IT-05` 5 concurrent deliveries on same match | **PASS** | `seqs=2,3,4,5,6, totalRuns=9, legalBalls=6` |
| `IT-06` Wide + `run_out` at `legal_ball_in_over=0` | **PASS** | `seq=7, totalRuns=2, bowlerCredited=false` |
| `IT-07` Invalid `total_runs` `CHECK` constraint | **PASS** | `pg_error_code=23514 (check_violation)` |
| `IT-08` `ON DELETE RESTRICT` on `matches` | **PASS** | `pg_error_code=23503 (foreign_key_violation)` |
| `IT-09` Simulator stale `ownership_generation` fencing | **PASS** | `staleRejected=true, validSeq=8` |
| `IT-10` Outbox `SKIP LOCKED` concurrent claim + stale ack + dead-letter | **PASS** | `wA=4, wB=4, overlap=0, staleAck=false, deadLetter=dead_letter` |
| `IT-11` Work item `ownership_generation` fencing | **PASS** | `gen=1, staleOk=false, validOk=true` |
| `IT-12` Replay ordering, pagination, future cursor & `EXPLAIN` | **PASS** | `p1=[1..5], p2=[6..8], futureRejected=true`, `Index Scan using match_events_match_seq_unique`, `Execution Time: 0.051 ms`, `Buffers: shared hit=7` |

Cleanup completed cleanly (`CLEANUP_AND_POOL_CLOSE=OK`).

### Outbox Delivery Guarantee
- Confirmed **at-least-once** delivery with `FOR UPDATE SKIP LOCKED`, bounded leases, stale-lease ack rejection (`lease_owner`), exponential backoff + jitter, and `dead_letter` transition. Consumers MUST deduplicate by `(matchId, sequence)`. Exactly-once delivery is NOT claimed.

---

## 6. Operational & Latency Observations
- **Region latency observation:** Initial cold connection from the local environment to Supabase `eu-north-1` took `~2.1s` (and sequential test statements over TLS had noticeable WAN RTT). **Before deploying EC2 workers, place the EC2 instance in `eu-north-1` to match Supabase.**
- **Backup & recovery status:** Supabase native backup tier (`PITR` / daily snapshots) and S3 `pg_dump` export job are **NOT YET TESTED / CONFIGURED** (`RPO`/`RTO` remain `OPEN`).
- **Load testing status:** Staged load tests (`200 → 100k` concurrent viewers) are **NOT RUN**. Do **not** claim production readiness or 100,000-fan capacity.

---

## 7. Status Breakdown & Next Recommended Milestone

| Area | Status |
|---|---|
| 30-table schema, 20 enums, 61 FKs, 40 CHECKs, 32 secondary indexes | **Verified against live PostgreSQL** |
| Initial migration `0000_init_v3_foundation.sql` + tracking journal | **Verified against live PostgreSQL** |
| Idempotent `demo` seed (`port 6543` transaction pooler) | **Verified against live PostgreSQL** |
| Atomic delivery TX, rollback, idempotency, concurrency, fencing, outbox `SKIP LOCKED`, replay & `EXPLAIN` | **Verified against live PostgreSQL (`12/12`)** |
| `anon`/`authenticated` RLS lockout + Supabase CA bundle (`verify-full`) | **Pending owner approval (HIGH priority)** |
| Expired-lease recovery test, deadlock-retry test, S3 backup/restore drill | **Not yet tested** |
| Load tests (`200 → 100k` concurrent fans) | **Not tested** |
| `POST /api/auth/signup`, EC2 WebSocket server (`ws`), simulator worker, UI pages | **Next implementation milestone** |

**Exact next recommended milestone:**
1. Approve & apply `0001_lock_public_api_access.sql` (enable RLS / revoke `anon` & `authenticated` grants on all 30 `public` tables) and configure Supabase root CA for `verify-full` TLS.
2. Build **Phase 8 — Core Vertical Slice APIs & Realtime**: `POST /api/auth/signup`, `GET /api/matches`, `POST /api/matches/:id/simulate`, install `ws` and build the EC2 WebSocket server + outbox dispatcher + demo simulator loop against the now-validated Supabase PostgreSQL foundation.
