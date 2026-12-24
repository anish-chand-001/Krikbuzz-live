# Production Database Deployment & Security Hardening Report (Phase 8)

**Date:** 2026-12-23
**Status:** **DATABASE DEPLOYED & HARDENED — APPLICATION RUNTIME NOT YET PRODUCTION-READY**
**Authoritative Migrations Applied:** `0000_init_v3_foundation.sql`, `0001_lock_public_api_access.sql`

> **Important:** Zero credentials, passwords, tokens, or full connection URLs appear in this report.

---

## 1. Production Project Identity & Region

| Property | Value | Status |
|---|---|---|
| Project ref (masked) | `tmew...oaod` (20 chars) | **PASS** |
| Region / Pooler host | `aws-0-eu-central-1.pooler.supabase.com` (`eu-central-1`) | **PASS** (distinct from Phase 7 dev region `eu-north-1`) |
| `DATABASE_URL` mode | Transaction pooler (`port 6543`, `pgbouncer=true`, db `postgres`) | **PASS** |
| `DIRECT_DATABASE_URL` mode | Session pooler (`port 5432`, db `postgres`) | **PASS** |
| Same project / host / DB | `SAME_PROJECT_REF=true`, `SAME_HOST=true`, `SAME_DB=true` | **PASS** |

---

## 2. PostgreSQL Version & Runtime Settings

| Setting | Value |
|---|---|
| PostgreSQL version | `PostgreSQL 17.12 on x86_64-pc-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit` |
| Current database / user / schema | `postgres` / `postgres` / `public` |
| `pg_is_in_recovery()` | `false` |
| `max_connections` | `60` |
| `wal_level` | `logical` |
| `archive_mode` | `on` |
| `ssl` | `on` |
| `TimeZone` | `UTC` |
| Installed extensions | `pg_stat_statements 1.11`, `pgcrypto 1.3`, `plpgsql 1.0`, `supabase_vault 0.3.2`, `uuid-ossp 1.1` |

---

## 3. Environment Configuration Validation (Non-Secret)

| Variable | Observed `.env` Value | Production Target | Status |
|---|---|---|---|
| `DATABASE_URL` | `postgresql` / `aws-0-eu-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true` | Same | **PASS** |
| `DIRECT_DATABASE_URL` | `postgresql` / `aws-0-eu-central-1.pooler.supabase.com:5432/postgres` | Same | **PASS** |
| `DB_POOL_MAX` / `DB_POOL_MIN` | `10` / `0` | Tuned per runtime | **PASS** |
| `NODE_ENV` | `development` | `production` (on prod hosts) | **ACTION REQUIRED** (left untouched in local `.env`) |
| `DB_SSL_MODE` | `require` | `verify-full` | **ACTION REQUIRED** (app code now rejects `require`/`disable` when `NODE_ENV=production`) |
| `DB_SSL_CA_PATH` / `NODE_EXTRA_CA_CERTS` | unset | `certs/prod-ca-2021.crt` | **ACTION REQUIRED** (CA file downloaded & verified; set in prod runtime) |
| `REDIS_URL` | unset (empty) | Optional in single-instance MVP | **PASS** |
| `SUPABASE_URL` / Supabase JS client | Not present; zero `@supabase/supabase-js` usage in `src/`, `tests/`, or `package.json` | Trusted server-side `pg` only | **PASS** |

---

## 4. Pre-Migration Database State

Read-only inspection before running any DDL confirmed an empty, clean database:
- Schemas: `auth`, `extensions`, `graphql`, `graphql_public`, `information_schema`, `pg_catalog`, `pg_toast`, `pgbouncer`, `public`, `realtime`, `storage`, `vault`.
- `public` base tables: **`0`**
- `public` enums: **`0`**
- `drizzle.__drizzle_migrations`: **`false` (absent)**
- Existing application data / conflicts: **None** (zero matching, conflicting, or unexpected objects in `public`).
- Key roles: `postgres` (`rolbypassrls=true`, `rolcanlogin=true`), `service_role` (`rolbypassrls=true`, `rolcanlogin=false`), `anon` (`rolbypassrls=false`, `rolcanlogin=false`), `authenticated` (`rolbypassrls=false`, `rolcanlogin=false`).
- Default ACLs on `public` confirmed why Phase 7 observed exposed grants: Supabase's default ACL granted `arwdDxtm` on new `postgres`-owned tables to `anon`, `authenticated`, and `service_role`.

---

## 5. Backup & Recovery Evidence

| Check | Result | Notes |
|---|---|---|
| Existing production data at risk | **None** | `0` tables and `0` rows pre-migration. |
| WAL / archiving settings visible in SQL | `wal_level=logical`, `archive_mode=on` | Platform-managed Supabase settings. |
| Supabase Dashboard backup timestamp / plan tier | **NOT TESTED** | Management API / Dashboard credentials are not available to this session. |
| S3 `pg_dump` export & restore drill | **NOT TESTED** | Not yet configured. |
| Formal `RPO` / `RTO` targets | **BLOCKED / OPEN** (`DEC-10`) | Requires owner confirmation of Supabase plan tier and backup schedule. |

---

## 6. TLS Verification Evidence (`verify-full`)

- **Root CA bundle:** Downloaded over verified HTTPS from Supabase's official downloads bucket (`https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt`) to [prod-ca-2021.crt](file:///media/anish/DEV2/Krikbuzz-live/certs/prod-ca-2021.crt).
  - Subject / Issuer: `C = US, ST = Delware, L = New Castle, O = Supabase Inc, CN = Supabase Root 2021 CA`
  - Validity: `2021-04-28` to `2031-04-26` (UTC)
  - SHA-256 fingerprint: `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`
  - *Defense-in-depth note:* Cross-check this fingerprint against **Supabase Dashboard → Project Settings → Database → SSL Configuration → Download certificate**.
- **Server certificate chain:** `*.pooler.supabase.com` → `Supabase Intermediate 2021 CA` → `Supabase Root 2021 CA` (SANs: `DNS:*.pooler.supabase.com, DNS:*.pooler.supabase.co`).

| TLS Test | Result | Evidence |
|---|---|---|
| OpenSSL `-CAfile` + `-verify_hostname` (`port 5432`) | **PASS** | `Verified peername: *.pooler.supabase.com`, `Verify return code: 0 (ok)` |
| OpenSSL `-CAfile` + `-verify_hostname` (`port 6543`) | **PASS** | `Verified peername: *.pooler.supabase.com`, `Verify return code: 0 (ok)` |
| Node `pg` `verify-full` + `NODE_EXTRA_CA_CERTS` (`port 5432`) | **PASS** | `authorized=true`, `TLSv1.3`, `TLS_AES_256_GCM_SHA384` |
| Node `pg` `verify-full` + `NODE_EXTRA_CA_CERTS` (`port 6543`) | **PASS** | `authorized=true`, `TLSv1.3`, `TLS_AES_256_GCM_SHA384` |
| Negative test: default CA store (no Supabase CA) | **PASS** (rejected) | `SELF_SIGNED_CERT_IN_CHAIN` |
| Negative test: mismatched hostname (`wrong-host.example.com`) | **PASS** (rejected) | `ERR_TLS_CERT_ALTNAME_INVALID` |

- **Application hardening applied:**
  - [env.ts](file:///media/anish/DEV2/Krikbuzz-live/src/lib/env.ts): Added optional `DB_SSL_CA_PATH`; rejects both `DB_SSL_MODE=disable` and `DB_SSL_MODE=require` when `NODE_ENV=production`.
  - [index.ts](file:///media/anish/DEV2/Krikbuzz-live/src/database/index.ts): `resolveSslConfig` loads `DB_SSL_CA_PATH` into `{ rejectUnauthorized: true, ca }` and fails closed if the file is unreadable.
  - [.env.example](file:///media/anish/DEV2/Krikbuzz-live/.env.example): Documents `DB_SSL_MODE=verify-full`, `DB_SSL_CA_PATH`, and `NODE_EXTRA_CA_CERTS`.
  - Verification: `pnpm type-check` passed (`0` errors); `pnpm test` passed (`14/14` files, `220/220` tests).

---

## 7. Migration Execution Results

- **Command:** `NODE_EXTRA_CA_CERTS=/media/anish/DEV2/Krikbuzz-live/certs/prod-ca-2021.crt pnpm db:migrate`
- **Result:** **PASS** (`EXIT 0`, duration `51s`, `[✓] migrations applied successfully!`)
- **Migration journal (`drizzle.__drizzle_migrations`):**

| `id` | Tag | `created_at` | SHA-256 Match |
|---|---|---|---|
| `1` | `0000_init_v3_foundation` | `1798018914893` | **PASS** (`true`) |
| `2` | `0001_lock_public_api_access` | `1798041228427` | **PASS** (`true`) |

- Note: `0001_lock_public_api_access.sql` has not yet been executed against the **Phase 7 development** database. Run `pnpm db:migrate` against dev when next connected to keep dev and prod at exact parity.

---

## 8. Schema Parity Results (vs Phase 7 & `0000_snapshot.json`)

| Object Class | Expected | Production Actual | Status |
|---|---|---|---|
| Application tables (`public`) | `30` | `30` (exact name match) | **PASS** |
| Columns (`name` + `is_nullable`) | `295` | `295` (`0` mismatches) | **PASS** |
| PostgreSQL enums (exact value order) | `20` | `20` (exact match) | **PASS** |
| Primary keys | `30` | `30` | **PASS** |
| Foreign keys | `61` | `61` (`57` `RESTRICT`, `3` `SET NULL`, `1` `CASCADE`, all `ON UPDATE NO ACTION`) | **PASS** |
| Unique constraints | `28` | `28` | **PASS** |
| Named `CHECK` constraints | `40` | `40` | **PASS** |
| Total indexes (secondary) | `90` (`32`) | `90` (`32`) | **PASS** |

---

## 9. RLS & Privilege Verification

[0001_lock_public_api_access.sql](file:///media/anish/DEV2/Krikbuzz-live/src/database/migrations/0001_lock_public_api_access.sql) enabled deny-by-default RLS on all 30 tables, revoked `PUBLIC`/`anon`/`authenticated` table privileges, and altered default table privileges for role `postgres` in schema `public`. No Supabase-managed schemas were touched.

| Check | Actual Result | Status |
|---|---|---|
| RLS enabled on application tables | `rls_on=30`, `rls_off=0` | **PASS** |
| Permissive RLS policies in `public` | `0` (deny-by-default) | **PASS** |
| `anon` table privileges in `public` | `0` rows | **PASS** |
| `authenticated` table privileges in `public` | `0` rows | **PASS** |
| `postgres` table privileges in `public` | `210` rows (preserved) | **PASS** |
| `service_role` table privileges in `public` | `210` rows (preserved) | **PASS** |
| `postgres` default ACL for new `public` tables | `{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}` | **PASS** |
| Runtime enforcement: `SET LOCAL ROLE anon; SELECT 1 FROM public.users LIMIT 1` | `42501: permission denied for table users` | **PASS** |
| Runtime enforcement: `SET LOCAL ROLE authenticated; SELECT 1 FROM public.users LIMIT 1` | `42501: permission denied for table users` | **PASS** |

*Note:* Default ACLs for `postgres` sequences (`S`) and functions (`f`) still include `anon`/`authenticated`, though Krikbuzz Live currently defines **0** sequences and **0** functions in `public`. Revisit if sequences or `SECURITY DEFINER` functions are introduced later.

**Authorization boundary:** Fans and admins access Krikbuzz Live strictly through authenticated Next.js server-side APIs and EC2 workers connecting as the trusted database owner role (`postgres`, `rolbypassrls=true`) — never through direct PostgREST/Supabase Data API queries.

---

## 10. Production Seed Decision

- **Decision:** **Do NOT run `src/database/seeds/demo.ts` in production.**
- **Evidence:** Inspection of [demo.ts](file:///media/anish/DEV2/Krikbuzz-live/src/database/seeds/demo.ts) confirmed it creates synthetic demo teams (`IND`, `AUS`), 22 players, a scheduled demo match (`public_id = 'demo'`), cycle, innings, and `simulator_states` row.
- **Verification:** `NON_EMPTY_TABLES=[]` — all **30** production tables contain `0` rows.

---

## 11. Production Smoke-Test Results

| Smoke Check | Result | Evidence |
|---|---|---|
| Transaction pooler (`port 6543`) connectivity & `SELECT 1` | **PASS** | `ok=1`, `latencyMs=1893` (cold TLS connect from dev box to `eu-central-1`) |
| `verify-full` TLS on runtime pooler (`port 6543`) | **PASS** | `authorized=true`, `TLSv1.3`, `TLS_AES_256_GCM_SHA384` |
| Trusted server-side read-only queries (all 30 tables) | **PASS** | All 30 tables queried; `0` rows returned |
| Controlled `BEGIN` → `INSERT teams` → verify → `ROLLBACK` | **PASS** | `midCount=1`, `afterCount=0` (zero rows persisted) |
| Graceful pool shutdown (`pool.end()`) | **PASS** | `POOL_SHUTDOWN=OK` |
| App-level `/api/health` & `/api/ready` HTTP smoke | **NOT TESTED** | Next.js production server not running in this step |
| Concurrency / outbox / fencing / load tests on production | **NOT TESTED** | Intentionally prohibited on production; validated in Phase 7 dev |

---

## 12. Outstanding Risks

1. **Deployment runtime env still needs switching (`MEDIUM`):** Ensure production Vercel / EC2 deployments set `NODE_ENV=production`, `DB_SSL_MODE=verify-full`, `DB_SSL_CA_PATH=certs/prod-ca-2021.crt`, and `NODE_EXTRA_CA_CERTS=certs/prod-ca-2021.crt`.
2. **Backup/PITR visibility (`MEDIUM`):** Confirm Supabase production plan backup schedule/retention and implement scheduled S3 `pg_dump` exports + restore drill (`RPO`/`RTO` remain `OPEN`).
3. **CA cross-check (`LOW`):** Verify `certs/prod-ca-2021.crt` SHA-256 matches the certificate downloaded directly from the Supabase Dashboard.
4. **Dev/Prod migration drift (`LOW`):** Apply `0001_lock_public_api_access.sql` to the Phase 7 development project on next dev connection.
5. **Region alignment (`MEDIUM`):** Place the production AWS EC2 realtime/worker host in **`eu-central-1`** to match the production Supabase project and minimize RTT (cold dev→`eu-central-1` connect was `~1.9s`).
6. **Scale validation (`HIGH` before launch claims):** Zero load tests (`200 → 100k` concurrent fans) have been executed. Do **not** claim production readiness or 100,000-fan capacity.
7. **Default ACLs for future sequences/functions (`LOW`):** Currently `0` sequences and `0` functions exist in `public`.

---

## 13. Rollback & Recovery Procedure

- **Migration rollback:**
  - `0001_lock_public_api_access.sql` is purely additive security hardening. It is rolled back only if an approved change explicitly requires restoring grants (not recommended) or via targeted `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` + `GRANT`.
  - `0000_init_v3_foundation.sql` creates all 30 tables on an empty DB; because production currently holds **0 rows**, any catastrophic pre-launch re-provisioning uses a clean Supabase project restore/snapshot rather than destructive SQL against live tables.
- **Future production data recovery:** Never run destructive `DROP`/`TRUNCATE` or `db:push`. Restore backups into an **isolated empty PostgreSQL instance**, validate invariants (`matches.last_event_sequence`, `innings` totals vs `deliveries`, `outbox_events`), and cut over only after verification.

---

## 14. Exact Next Implementation Milestone

1. Cross-check `certs/prod-ca-2021.crt` against the Supabase Dashboard, confirm Supabase backup/PITR tier, and set `NODE_ENV=production`, `DB_SSL_MODE=verify-full`, `DB_SSL_CA_PATH=certs/prod-ca-2021.crt`, `NODE_EXTRA_CA_CERTS=certs/prod-ca-2021.crt` on production hosting.
2. Apply `0001_lock_public_api_access.sql` to the Phase 7 **development** database for dev/prod parity.
3. Begin **Phase 9 — Core Vertical Slice APIs & Realtime**: implement `POST /api/auth/signup`, `GET /api/matches`, `POST /api/matches/:id/simulate`, install `ws`, build the EC2 WebSocket server + outbox dispatcher + demo simulator loop (hosted in **`eu-central-1`**), and add an approved production bootstrap seed if reference teams/matches are required.
