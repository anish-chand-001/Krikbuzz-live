# Krikbuzz Live — Gnani Evon API Integration Report

**Date:** 2026-12-23  
**Scope:** Server-side Gnani Evon integration (`POST /chat/completions`), single-account manager with future-ready failover slot, admin-only `POST /api/ai/test`, `/admin/ai-lab` testing UI, mocked unit tests, live provider verification, and browser verification.  
**Out of scope (deferred as instructed):** The four AI agents (commentary, Ask the Match, chat moderation agent, prediction assistant). Zero database schema changes, zero migrations, zero production DB writes, zero scoring/simulator/WebSocket changes.

---

## 1. Integration Architecture

```
Browser (/admin/ai-lab)
  └─ POST /api/ai/test (HttpOnly cookie / Bearer JWT, CSRF Origin check, Zod, rate limit 10/min)
       └─ requireAdminUser()  [server/auth/jwt.ts]
            └─ generateGnaniCompletion()  [src/ai/gnani/client.ts]
                 ├─ resolveGnaniAccounts()  [src/ai/gnani/account-manager.ts]
                 │    ├─ primary: CONFIGURED (active)
                 │    └─ fallback: NOT CONFIGURED (empty / placeholder safely ignored)
                 └─ HTTPS POST https://api.vachana.ai/v1/chat/completions
                      Authorization: Bearer <GNANI_API_KEY_PRIMARY> (server-only)
```

- **HTTP client:** Native Node `fetch()` with strict Zod response validation and `AbortController` timeout (no `openai` SDK was installed in `package.json`, avoiding unnecessary dependency bloat while giving exact control over headers, raw status codes, and bounded retries).
- **Retry & failover rules:**
  - Maximum `1` retry on the same account for transient `NETWORK_ERROR` or HTTP `502`/`503`/`504`.
  - Zero retries on `400`/`401`/`402`/`403`/`404`/`422`/`429`.
  - Failover is allowed **only** when `GNANI_FAILOVER_ENABLED=true`, `GNANI_API_KEY_FALLBACK` contains a genuine non-empty non-placeholder key, and the failure is eligible (`CREDIT_EXHAUSTED`, `RATE_LIMITED`, `PROVIDER_ERROR`, `TIMEOUT`, `NETWORK_ERROR`). `AUTH_ERROR` never fails over.
- **Secret protection:** API keys are never returned to browsers, never logged by Pino, and stripped from sanitized error excerpts.

---

## 2. Files Created & Modified

### Created
- [types.ts](file:///media/anish/DEV2/Krikbuzz-live/src/ai/gnani/types.ts) — Request/response/diagnostics types and sanitized `GnaniError`.
- [account-manager.ts](file:///media/anish/DEV2/Krikbuzz-live/src/ai/gnani/account-manager.ts) — `isConfiguredApiKey()`, `resolveGnaniAccounts()`, `canFailoverToFallback()`, and `getSafeAccountStatus()`.
- [client.ts](file:///media/anish/DEV2/Krikbuzz-live/src/ai/gnani/client.ts) — Server-only Gnani OpenAI-compatible completion client (`max_tokens` default `1200`).
- [route.ts](file:///media/anish/DEV2/Krikbuzz-live/src/app/api/ai/test/route.ts) — Admin-only `POST /api/ai/test` endpoint with CSRF, RBAC, rate limit, Zod validation, and safe diagnostics.
- [AiLabClient.tsx](file:///media/anish/DEV2/Krikbuzz-live/src/components/admin/AiLabClient.tsx) — Responsive dark/light `/admin/ai-lab` UI with default cricket prompt, send/clear, diagnostics cards, and session history.
- [page.tsx](file:///media/anish/DEV2/Krikbuzz-live/src/app/admin/ai-lab/page.tsx) — Metadata route wrapper for `/admin/ai-lab`.
- [client.test.ts](file:///media/anish/DEV2/Krikbuzz-live/src/ai/gnani/client.test.ts) — 12 mocked unit tests (zero real credits consumed).

### Modified
- [env.ts](file:///media/anish/DEV2/Krikbuzz-live/src/lib/env.ts) — Added `GNANI_BASE_URL`, `GNANI_MODEL`, `GNANI_API_KEY_PRIMARY`, `GNANI_API_KEY_FALLBACK`, `GNANI_FAILOVER_ENABLED`, `GNANI_TIMEOUT_MS` (blank fallback cleanly accepted as `undefined`; `'gnani'` added to `AI_PROVIDER` enum).
- [.env.example](file:///media/anish/DEV2/Krikbuzz-live/.env.example) — Placeholder Gnani configuration added (empty fallback).
- [rate-limiter.ts](file:///media/anish/DEV2/Krikbuzz-live/src/lib/rate-limiter.ts) — Added `ai_test` quota (`10` requests / `60` s per admin).
- [AdminConsoleClient.tsx](file:///media/anish/DEV2/Krikbuzz-live/src/components/admin/AdminConsoleClient.tsx) — Added navigation link to `/admin/ai-lab`.
- [env.test.ts](file:///media/anish/DEV2/Krikbuzz-live/src/lib/env.test.ts) — Added test confirming empty `GNANI_API_KEY_FALLBACK` and defaults.

---

## 3. Environment & Account Status (No Secrets Exposed)

- **Endpoint:** `POST https://api.vachana.ai/v1/chat/completions`
- **Model:** `evon-v3.5`
- **Primary account (`GNANI_API_KEY_PRIMARY`):** **CONFIGURED & WORKING** (verified live HTTP `200`).
- **Fallback account (`GNANI_API_KEY_FALLBACK`):** **NOT CONFIGURED** — `.env.local` currently holds a text placeholder (`YOUR_...` / `REPLACE_...` / `PLACEHOLDER`), which `isConfiguredApiKey()` safely treats as unconfigured so no invalid fallback HTTP call is ever attempted.
- **Failover flag (`GNANI_FAILOVER_ENABLED`):** `true` (standby / ready to activate once a second key is added).
- **Production `.env`:** Unmodified. `.env.local` was not overwritten.

### Activating the Second Account Later
1. Replace the empty/placeholder value of `GNANI_API_KEY_FALLBACK` in `.env.local` (or deployment secret store) with the second Gnani account key.
2. Keep `GNANI_FAILOVER_ENABLED=true`.
3. Restart the Next.js server process.
4. No code changes are required — `resolveGnaniAccounts()` automatically switches `fallbackConfigured` to `true` and enables failover for credit exhaustion, rate limits, and transient provider outages (while still refusing to fail over `AUTH_ERROR`).

---

## 4. Verification Results

### A. Automated Mocked Tests & Build (Zero Real Credits Used)

| Check | Command | Result |
|---|---|---|
| Gnani + env unit tests | `pnpm test src/ai/gnani/client.test.ts src/lib/env.test.ts` | **Exit `0`** — `2` files, **`18/18` passed** (`1.62s`) |
| Full unit test suite | `pnpm test` | **Exit `0`** — `24` files, **`263/263` passed** (`0` type errors, `6.84s`) |
| TypeScript | `pnpm type-check` | **Exit `0`** (`0` errors) |
| Production build | `DB_SSL_MODE=verify-full DB_SSL_CA_PATH=certs/prod-ca-2021.crt pnpm build` | **Exit `0`** (`34s`) — `19/19` static pages, `/admin/ai-lab` (`5.31 kB` / `108 kB`), `/api/ai/test` (`0 B` client bundle), all `29` API routes intact |

Mocked cases verified in [client.test.ts](file:///media/anish/DEV2/Krikbuzz-live/src/ai/gnani/client.test.ts):
- Successful completion with usage & `x-request-id`
- Successful completion when `usage` and request ID header are omitted
- Missing primary key (`NOT_CONFIGURED`, zero network calls)
- Invalid credentials (`401` -> `AUTH_ERROR`, zero retries, zero fallback even when fallback key exists, secret redacted)
- Credit exhaustion (`402` -> `CREDIT_EXHAUSTED`, clear sanitized message when fallback empty/placeholder, zero fallback call)
- Future-ready failover to fallback on `402` when a real fallback key is configured
- Rate limit (`429` -> `RATE_LIMITED`)
- Timeout (`AbortError` -> `TIMEOUT`, `504`)
- Transient `503` outage (bounded 1 retry -> `PROVIDER_ERROR`, `503`)
- Malformed JSON and schema mismatch (`INVALID_RESPONSE`, `502`)
- Template placeholder detection (`isConfiguredApiKey`)

### B. Actual Live Gnani API Smoke Test

Ran `generateGnaniCompletion()` directly against `https://api.vachana.ai/v1/chat/completions` (`evon-v3.5`):

- **HTTP status:** `200`
- **Account used:** `primary` (`fallbackConfigured: false`, `attempts: 1`)
- **Latency:** `3899 ms`
- **Usage:** `promptTokens: 181`, `completionTokens: 512`, `totalTokens: 693`
- **Provider Request ID:** `01a2a41f-3d24-7714-a3af-a4c57c87e895`
- **Finding:** With `max_tokens: 512`, `evon-v3.5` returned only `263` characters of visible text before hitting the token limit (indicating internal reasoning tokens share the `completionTokens` budget). Updated default `max_tokens` from `512` to `1200` (and raised route max to `2048`).

### C. Browser-Level AI Lab Verification (Chromium)

Authenticated as `admin@demo.krikbuzz.local` on `http://localhost:3000`, opened `/admin/ai-lab`, clicked **Send Test Request** with the default T20 run rate / required run rate prompt, and waited for the real server-proxied `POST /api/ai/test` response:

- **Admin login:** `HTTP 200`
- **`POST /api/ai/test`:** **`HTTP 200`**
- **Provider / Model:** `gnani · evon-v3.5`
- **Endpoint:** `https://api.vachana.ai/v1/chat/completions`
- **Account used:** `primary` (`fallbackConfigured: false`, `failoverEnabled: true`, `attempts: 1`)
- **Latency:** `4238 ms`
- **Token usage:** `181` in / `748` out / `929` total
- **Provider Request ID:** `01a2a423-d9b5-7393-ada2-616a6705b254`
- **Visible response length:** `1176` characters — complete, untruncated T20 cricket explanation rendered cleanly inside `[data-testid="ai-lab-response"]`.
- **Responsive horizontal overflow:** `1366/1366` (`0 px`) and `375/375` (`0 px`).
- **Visually inspected screenshots:**
  - [admin-ai-lab-dark-1366.png](file:///media/anish/DEV2/Krikbuzz-live/docs/frontend/screenshots/admin-ai-lab-dark-1366.png)
  - [admin-ai-lab-dark-375.png](file:///media/anish/DEV2/Krikbuzz-live/docs/frontend/screenshots/admin-ai-lab-dark-375.png)

---

## 5. Known Limitations & Observations
1. **Fallback account not yet provisioned:** `GNANI_API_KEY_FALLBACK` contains a placeholder string and is treated as unconfigured until a second key is added.
2. **Markdown/LaTeX display in AI Lab:** Gnani Evon returned Markdown formatting (`**bold**`, `###`) and LaTeX (`\(...\)`) rendered as plain pre-wrapped text (`whitespace-pre-wrap`), which is ideal for inspecting raw provider output in the diagnostic lab. Future fan-facing UI should render safe Markdown or instruct plain-text responses in agent system prompts.
3. **Token budget:** Because `evon-v3.5` consumes completion tokens above the visible character count, agent prompts should keep concise token limits and explicit output constraints when built later.
4. **Build-time warnings (unchanged):** Offline sandbox font stylesheet warning, expected dynamic route static-collection logs, and Tailwind safelist warning — none fail the build (`exit 0`).
