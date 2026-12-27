# Krikbuzz Live — Production Database Migration Plan (Supabase `eu-central-1`)

> **Approval Gate:** Read-only audit confirmed production Supabase currently has **only migrations `0000` and `0001` applied** (`30` tables, `matches.is_demo` does **NOT** exist yet). **Zero writes were executed.** Obtain explicit owner approval and verify a Supabase backup snapshot before applying `0002`–`0008`.

## Read-Only Production Audit Findings

- **Target:** `aws-0-eu-central-1.pooler.supabase.com:6543/postgres`
- **Applied migrations:** `0000_init_v3_foundation`, `0001_lock_public_api_access`
- **Unapplied migrations (`7`):**

| Tag | Summary | Destructive? | Locks / Risk | RLS Included? |
| --- | --- | :---: | --- | :---: |
| `0002_ai_commentary_metadata` | Adds metadata columns to `ai_commentary` | No (additive) | Brief metadata lock | Inherits |
| `0003_ai_commentary_batches` | Adds batch sequence cols + `commentary_batch_cursors` | No (additive) | Low | Verify after apply |
| `0004_ai_commentary_usage_latency` | Adds latency column to `ai_usage_records` | No (additive) | Brief | Inherits |
| `0005_ai_commentary_lifecycle_cursor` | Adds lifecycle cursor column | No (additive) | Brief | Inherits |
| `0006_ai_analyst_and_ask_match` | Creates Analyst & Ask Match tables | No (additive) | Low (new tables) | Hardened in `0007` |
| `0007_ai_three_agent_hardening` | Creates `ai_voice_interactions`, extends `match_event_type`, enables RLS | No (additive) | `ALTER TYPE ... ADD VALUE` | **Yes** |
| `0008_demo_session_management` | Adds `matches.is_demo` (default `false`), creates `demo_sessions`, partial unique index, extends `match_event_type`, enables RLS, `REVOKE ALL` | No (additive) | Brief `ALTER TABLE matches` | **Yes** |

## Controlled Rollout Procedure (After Owner Approval)

1. Confirm Supabase daily backup / point-in-time recovery snapshot exists.
2. Inspect and verify `DIRECT_DATABASE_URL` points to port `5432` (session/direct mode, NOT transaction pooler `6543`, because `ALTER TYPE ... ADD VALUE` must run safely outside pooled transactions).
3. Run once from a controlled operator terminal or one-off ECS task (never on container boot!):
   ```bash
   pnpm db:migrate
   ```
4. Verify post-migration state:
   - All `9` entries (`0000`–`0008`) recorded in `drizzle.__drizzle_migrations`.
   - `SELECT public_id, source, is_demo FROM matches;` — confirm **only** the intended demo match (if present) has `is_demo = true`; all real provider matches MUST stay `false`.
   - Confirm RLS enabled on `ai_match_analyses`, `ai_ask_conversations`, `ai_ask_messages`, `ai_voice_interactions`, and `demo_sessions`.
   - Verify zero existing rows were deleted or modified.
5. **Never run `db:push` or development seeds (`db:seed:dev`) against production.**
