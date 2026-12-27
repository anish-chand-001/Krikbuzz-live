# Krikbuzz Live — Production Security Review

- **Network:** Only ALB (`80`/`443`) faces the internet. `web` (`3000`) and `realtime` (`4001`) accept traffic **only** from the ALB Security Group. `workers` has **zero inbound rules**.
- **TLS:** Production ALB uses `ELBSecurityPolicy-TLS13-1-2-2021-06` + `HTTP -> HTTPS` 301 redirect. Production CSP restricts `connect-src` to `'self' wss: https:` (zero `ws://`).
- **Secrets:** AWS Secrets Manager injection only; `.dockerignore` blocks `.env*`; `terraform` creates empty secret shells so values never enter state.
- **Containers:** Non-root (`uid 1001`), multi-stage minimal `node:22-alpine`, `SIGTERM` handling, no dev tools or debugging endpoints exposed.
- **Database:** Supabase `DB_SSL_MODE=verify-full` with `certs/prod-ca-2021.crt`; RLS enabled on public/AI/demo tables (`0001`, `0007`, `0008`).
- **Application:** `HS256` JWT + DB role/status reload, CSRF origin checks, `requireAdminUser()`, fail-closed distributed rate limiting on auth/AI/demo endpoints, strict `.strict()` Zod validation.
- **CI/CD:** GitHub Actions OIDC federation (`id-token: write`) + Trivy image scan + protected `production` environment approval.
