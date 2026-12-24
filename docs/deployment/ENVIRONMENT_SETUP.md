# Environment Setup Guide

Copy `.env.example` to `.env.local` (or `.env`) and fill in real values. **Never commit `.env`, `.env.local`, or secret keys to version control.**

## 1. Variable Reference Table

| Variable | Required | Runtime | Description |
|---|---|---|---|
| `NODE_ENV` | Yes | All | `development` \| `test` \| `production` |
| `APP_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_URL` | Yes (defaults provided) | Web | Public origin for Next.js app & API |
| `NEXT_PUBLIC_WS_URL` | Yes (default provided) | Web | Public WebSocket endpoint (`wss://...` on EC2 in prod) |
| `DATABASE_URL` | Yes (DB ops / prod) | Web, Realtime, Worker | **Supabase pooled connection string** (server-side only; never browser) |
| `DIRECT_DATABASE_URL` | Migrations | Drizzle Kit | **Supabase direct/session connection string (port `5432`)** for `drizzle-kit migrate`/`push` |
| `DB_POOL_MAX` / `DB_POOL_MIN` | No (`10` / `0`) | Web, Worker | Bounded PostgreSQL pool size (`min <= max`) |
| `DB_SSL_MODE` | No (auto) | Web, Worker | `verify-full` (default for remote hosts), `require`, or `disable` (blocked in prod) |
| `JWT_SECRET` | Yes (auth / prod) | Web, Realtime | Random secret `>= 32` characters (`openssl rand -base64 32`) |
| `JWT_EXPIRES_IN` | No (`4h`) | Web | Access token lifetime |
| `REDIS_URL` | Optional | Web, Realtime | Leave blank for single-instance MVP; set when scaling across multiple WS nodes |
| `REALTIME_PORT`, `REALTIME_PATH` | No (`4001`, `/ws`) | Realtime | EC2 WebSocket listener settings |
| `REALTIME_HEARTBEAT_INTERVAL_MS` | No (`25000`) | Realtime | WS ping interval |
| `REALTIME_RECONCILIATION_INTERVAL_MS` | No (`2000`) | Realtime | PostgreSQL tail reconciliation interval |
| `REALTIME_MAX_BUFFERED_FRAMES` / `_BYTES` | No (`128` / `262144`) | Realtime | Bounded slow-consumer buffer limits |
| `AWS_REGION`, `AWS_S3_BUCKET` | Optional | Worker | Private S3 bucket for exports/assets/backup dumps |
| `AWS_S3_BACKUP_PREFIX`, `AWS_S3_ASSETS_PREFIX` | No | Worker | Key prefixes (`backups/`, `assets/`) |
| `AWS_S3_ENDPOINT` | Optional | Dev only | Optional S3-compatible local endpoint |
| `AI_PROVIDER`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY` | Optional | Web, Worker | Core scoring runs without AI keys |
| `LOG_LEVEL`, `LOG_FORMAT` | No (`info`, `json`) | All | Structured Pino logging config |
| `CLOUDWATCH_LOG_GROUP`, `NEXT_PUBLIC_SENTRY_DSN` | Optional | EC2 / Web | Log & error aggregation |

## 2. Obtaining Supabase Connection Strings
1. Open your Supabase project → **Connect** (or **Project Settings → Database**).
2. **Runtime (`DATABASE_URL`)**: Select the **Connection Pooler** URI (keep pool bounded via `DB_POOL_MAX`). For serverless Next.js use transaction pooler (`6543`); for EC2 long-running workers needing row locks / prepared statements, prefer session pooler (`5432`) or direct connection.
3. **Migrations (`DIRECT_DATABASE_URL`)**: Select the **Direct connection** (`port 5432`) so `drizzle-kit` executes DDL cleanly outside transaction-pooling limitations.
4. Keep both URLs strictly server-side — never prefix with `NEXT_PUBLIC_`.

## 3. Generating Secrets & Secret Rotation
- Generate `JWT_SECRET`:
  ```bash
  openssl rand -base64 32
  ```
- **Rotation**: For zero-downtime JWT rotation later, verify against both old and new secrets briefly before retiring the old key (current MVP uses a single `JWT_SECRET`). Rotate immediately if exposure is suspected.

## 4. AWS S3 & EC2 IAM Role Setup
1. Create a **private** S3 bucket with **Block all public access = ON**, **SSE-S3 or SSE-KMS encryption**, and lifecycle retention rules for `backups/`.
2. Attach an **EC2 IAM Instance Role** granting least-privilege access (`s3:PutObject`, `s3:GetObject`, `s3:ListBucket` scoped strictly to the bucket ARN and prefixes, plus CloudWatch Logs write permissions). **Do not** place static AWS access keys in Docker images or `.env` on EC2.
3. For local development only, use AWS SSO / named profile (`AWS_PROFILE`) outside the repo.

## 5. Validation
Run the unit test suite to verify env validation logic:
```bash
pnpm test src/lib/env.test.ts
```
Missing `DATABASE_URL` fails fast on DB access; missing optional `REDIS_URL`, `AWS_*`, or `AI_*` keys never block local single-instance startup.
