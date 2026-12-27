# Krikbuzz Live — Redis Security Review

1. **Server-only credentials:** `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `REDIS_URL` are validated in `src/lib/env.ts` with NO `NEXT_PUBLIC_` prefix. Never returned by `/api/ready` or logs.
2. **Error redaction:** `sanitizeRedisErrorMessage()` strips `Bearer ...`, `rediss://user:pass@`, and token-length base64 strings before logging. Verified live when Upstash returned `401 WRONGPASS` during testing — zero token characters appeared in logs.
3. **Environment namespace isolation:** Keys always include trusted `krikbuzz:development` vs `krikbuzz:production` vs `krikbuzz:test` prefixes derived server-side.
4. **Key injection defense:** `sanitizeKeySegment()` strips colons, wildcards, whitespace, and control characters from every dynamic segment.
5. **No sensitive data in Redis:** Passwords, JWT secrets, API keys, raw audio, emails, and private Ask/Voice conversation contents are never written to Redis.
6. **Atomic lock ownership:** Distributed locks use `SET key token NX PX` and Lua compare-and-delete release — one worker can never delete another worker's lock.
7. **Authorization remains authoritative in PostgreSQL:** Redis never proves admin role, match ownership, or demo eligibility; `requireAdminUser()` and `demo_sessions` checks always read PostgreSQL.
8. **Fail-closed rate limiting on sensitive endpoints:** Auth, demo lifecycle, and AI routes fail closed if a configured Redis backend stops responding.
9. **Demo vs Global Leaderboard isolation:** Global leaderboard query enforces `m.is_demo = false AND m.source = 'provider'`, and demo leaderboard keys are namespaced separately under `:leaderboard:demo:{sessionId}`.
