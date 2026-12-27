# Krikbuzz Live — Production Environment Variable Reference

> Matched strictly against [env.ts](file:///media/anish/DEV/Krikbuzz-live/src/lib/env.ts). Never commit secrets or place server secrets under `NEXT_PUBLIC_`.

| Variable | Classification | Storage | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | Required (Prod) | ECS Task Env | `production` |
| `APP_URL` | Required (Prod) | ECS Task Env | Exact `https://` origin |
| `NEXT_PUBLIC_APP_URL` | Public Build/Runtime | Build arg + Env | Exact `https://` origin |
| `NEXT_PUBLIC_API_URL` | Public Build/Runtime | Build arg + Env | Exact `https://` origin |
| `NEXT_PUBLIC_WS_URL` | Public Build/Runtime | Build arg + Env | Exact `wss://.../ws` endpoint |
| `DATABASE_URL` | Required Secret | Secrets Manager | Supabase pooler (`6543`, `verify-full`) |
| `DIRECT_DATABASE_URL` | Migration Secret | Secrets Manager | Supabase direct (`5432`) for `db:migrate` |
| `DB_SSL_MODE` | Required (Prod) | ECS Task Env | `verify-full` |
| `DB_SSL_CA_PATH` | Required (Prod) | ECS Task Env | `certs/prod-ca-2021.crt` |
| `DB_POOL_MAX` | Optional (Prod) | ECS Task Env | `5` per ECS task (protect Supabase pool) |
| `JWT_SECRET` | Required Secret | Secrets Manager | `>= 32` random chars (`openssl rand -base64 32`) |
| `JWT_EXPIRES_IN` | Optional | ECS Task Env | Default `4h` |
| `REDIS_ENABLED` | Optional | ECS Task Env | `true` (kill-switch: `false`) |
| `UPSTASH_REDIS_REST_URL` | Required Secret (Redis) | Secrets Manager | **Separate prod DB recommended** (`eu-central-1`) |
| `UPSTASH_REDIS_REST_TOKEN` | Required Secret (Redis) | Secrets Manager | RW REST token (zero spaces/quotes) |
| `REDIS_KEY_NAMESPACE` | Recommended (Prod) | ECS Task Env | `krikbuzz:production` |
| `REDIS_COMMAND_TIMEOUT_MS` | Optional | ECS Task Env | `2000` |
| `REDIS_URL` | Optional Secret | Secrets Manager | `rediss://...` only if enabling native TCP Pub/Sub |
| `REALTIME_PORT` | Optional | ECS Task Env | `4001` |
| `REALTIME_PATH` | Optional | ECS Task Env | `/ws` |
| `GNANI_BASE_URL` | Required (AI) | ECS Task Env | `https://api.vachana.ai/v1` |
| `GNANI_MODEL` | Optional (AI) | ECS Task Env | `evon-v3.5` |
| `GNANI_API_KEY_PRIMARY` | Required Secret (AI) | Secrets Manager | Server-only Gnani key |
| `GNANI_API_KEY_FALLBACK` | Optional Secret (AI) | Secrets Manager | Omit until second real account provisioned |
| `GNANI_FAILOVER_ENABLED` | Optional (AI) | ECS Task Env | `true` |
| `AI_CONCURRENCY_LLM` / `STT` / `TTS` | Optional (AI) | ECS Task Env | `4` / `2` / `2` |
| `LOG_LEVEL` / `LOG_FORMAT` | Optional | ECS Task Env | `info` / `json` |
