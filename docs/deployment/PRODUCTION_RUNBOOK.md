# Krikbuzz Live — Production Runbook

1. **Routine health check:** Hit `https://<domain>/api/health` (`200`) and `https://<domain>/api/ready` (`database.status === "ok"`, `redis.status === "ok"`).
2. **Redis diagnostics (admin):** Sign in as admin and hit `GET https://<domain>/api/admin/redis/diagnostics`.
3. **Demo Mode operations:** Use top-right **Demo Mode** control in Match Centre (visible to admins only). Stopping/restarting fences old workers and preserves all history.
4. **Deploying updates:** Merge to `main` → GitHub Actions runs `verify` → owner approves `production` environment → builds/scans/pushes ECR → rolls out `krikbuzz-web`, `krikbuzz-realtime`, `krikbuzz-workers` → smoke tests `/api/health` and `/api/ready`.
5. **Investigating incidents:** Inspect CloudWatch logs under `/ecs/krikbuzz-live/{web,realtime,workers}` and `admin_audit_logs` in Supabase. Never log or share Secrets Manager values.
