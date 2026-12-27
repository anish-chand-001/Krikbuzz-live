# Production Monitoring & Alerting

- **CloudWatch Log Groups (14-day retention):**
  - `/ecs/krikbuzz-live/web`
  - `/ecs/krikbuzz-live/realtime`
  - `/ecs/krikbuzz-live/workers`
- **HTTP Health Probes:**
  - `GET /api/health` → liveness (`200 {"status":"ok"}`)
  - `GET /api/ready` (`force-dynamic`) → PostgreSQL + sanitized Redis health (`status`, `mode`, `authStatus`, `fallbackActive`, `latencyMs`)
  - `GET /api/admin/redis/diagnostics` (admin-only, `401`/`403` otherwise) → full sanitized Redis diagnostics & counters/timings
- **Terraform Alarms Configured:**
  - `krikbuzz-live-alb-5xx-high`: `HTTPCode_Target_5XX_Count > 5` over 2 minutes
  - `krikbuzz-live-web-unhealthy-hosts`: `UnHealthyHostCount > 0`
- **Budget Alert:** AWS Budgets notifies at `80%` of `var.monthly_budget_usd` (default `$60`).
