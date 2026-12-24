# Backup, Recovery & Retention Policy

**Important:** An S3 bucket does **not** automatically back up Supabase PostgreSQL. Verify native backup coverage on your selected Supabase plan before relying on it.

## 1. Backup Workflow (`PROPOSED`)
1. **Supabase native backups**: Confirm PITR / daily snapshot availability for the active Supabase tier.
2. **Logical export to private S3**: Run scheduled `pg_dump` using `DIRECT_DATABASE_URL` (port `5432`) from a secure worker/runner, verify exit code & checksum, encrypt (SSE-S3 / SSE-KMS + optional GPG), and upload to `s3://<bucket>/backups/db-exports/YYYY-MM-DD/`.
3. **Retention (`PROPOSED`)**:
   - Historical cricket records (`matches`, `match_cycles`, `innings`, `deliveries`, `delivery_wickets`, `match_events`, `points_ledger`): **Retain permanently** (archive only via approved policy).
   - `outbox_events` (`published`): purge after `24h`–`7d`.
   - `admin_audit_logs` / `data_correction_logs`: `90+ days`.
   - S3 daily DB exports: lifecycle expire after `30 days` (weekly exports `90 days`).

## 2. Recovery Objectives (`OPEN — Owner Approval Required`)
- **RPO** (max acceptable data loss) and **RTO** (max acceptable downtime) are **`OPEN`** (`DEC-10`) pending budget and Supabase plan confirmation.

## 3. Restore Verification Drill
1. Provision an **isolated empty PostgreSQL instance** (never overwrite production directly).
2. Download & verify checksum of the latest S3 backup archive.
3. Restore via `psql` / `pg_restore`.
4. Verify:
   - `SELECT id, public_id, last_event_sequence FROM matches;`
   - `MAX(match_events.sequence)` equals `matches.last_event_sequence` for every match.
   - `innings` totals match `SUM(deliveries.total_runs)` and `COUNT(*) FILTER (WHERE is_legal)`.
   - `outbox_events` pending/dead-letter counts are clean.
5. Test application readiness (`GET /api/ready`) and replay (`GET /api/matches/demo/balls?since=0`) against the restored DB.
