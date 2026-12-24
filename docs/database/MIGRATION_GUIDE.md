# Migration Guide — Drizzle Kit & Supabase PostgreSQL

## 1. Current Migration Inventory

| Migration File | Status | Notes |
|---|---|---|
| `src/database/migrations/0000_init_v3_foundation.sql` | **Generated & statically reviewed** (NOT executed against any DB) | Creates `20` PostgreSQL enums, `30` core tables, composite FKs, `CHECK` constraints (zero subqueries), and targeted indexes. Zero `DROP`/`TRUNCATE`/`DELETE`. |

Remote Supabase database state is **`UNKNOWN`** (`.env` holds placeholder `DATABASE_URL` and `DIRECT_DATABASE_URL` is unset). **Do not run `db:migrate` or `db:push` until you verify an isolated development database target.**

## 2. Commands

```bash
# 1. Generate a new migration after editing src/database/schema/*.ts
pnpm db:generate --name <descriptive_name>

# 2. Manually inspect the generated SQL under src/database/migrations/
#    Confirm: zero destructive ops, valid CHECKs, composite FKs, indexes.

# 3. Apply migrations ONLY to a verified isolated dev/staging Supabase DB
#    (requires DIRECT_DATABASE_URL or local DATABASE_URL on port 5432)
pnpm db:migrate

# 4. Seed the fixed public 'demo' match idempotently (dev/demo only)
pnpm db:seed
```

## 3. Connection Rules
- **Drizzle Kit (`drizzle.config.ts`)** reads `DIRECT_DATABASE_URL` first, falling back to `DATABASE_URL`. Use Supabase's **Direct/session connection (`port 5432`)** for DDL migrations — avoid transaction-mode pooler (`port 6543`).
- **Application / EC2 runtimes** use pooled `DATABASE_URL` with bounded `DB_POOL_MAX` and verified TLS (`verify-full` default for remote hosts).

## 4. Safety & Rollback Policy
- Never edit or delete an already-applied migration file.
- Use additive expand/contract migrations for schema evolution.
- If a migration fails or needs reversal, restore from a verified backup or author an explicit forward rollback migration — never run `DROP TABLE` / `TRUNCATE` blindly on live data.
- Before applying `0000_init_v3_foundation.sql` to an existing Supabase project, inspect `\dt public.*` to verify whether legacy tables (`match`, `delivery`, `user`, `outbox_event`, `prediction`) already exist so no collision occurs.
