# Krikbuzz Live — Three-Agent AI Operations Runbook

**Date:** 2026-12-26  
**Scope:** Local startup, environment variables, observability, failure handling, and production deployment steps.

---

## 1. Required & Optional Environment Variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | Yes | — | Local dev (`127.0.0.1:5433/krikbuzz_live_dev`) or Supabase pooler |
| `JWT_SECRET` | Yes (prod, min 32 chars) | — | HS256 JWT signing/verification |
| `GNANI_BASE_URL` | No | `https://api.vachana.ai/v1` | Gnani Vachana API base |
| `GNANI_MODEL` | No | `evon-v3.5` | Evon chat-completions model |
| `GNANI_API_KEY_PRIMARY` | For AI calls | — | Server-only primary Gnani API key |
| `GNANI_API_KEY_FALLBACK` | No | — | Optional second Gnani key (placeholders safely ignored) |
| `GNANI_FAILOVER_ENABLED` | No | `true` | Enable fallback on quota/rate-limit/outage (never auth errors) |
| `GNANI_TIMEOUT_MS` | No | `30000` | Text completion request timeout |
| `GNANI_STT_MODEL` | No | `prisma-v3.0` | Gnani Speech-to-Text model |
| `GNANI_TTS_MODEL` | No | `timbre-v3.0` | Gnani Text-to-Speech model |
| `GNANI_TTS_VOICE` | No | `Shivani` | Timbre v3.0 voice name (case-sensitive) |
| `GNANI_VOICE_MAX_BYTES` | No | `5242880` | Max upload size (5 MB) |
| `GNANI_VOICE_MAX_DURATION_SEC` | No | `30` | Max recording duration (seconds) |
| `AI_ANALYST_WORKER_ENABLED` | No | `true` | Set `false` to pause background Analyst polling |
| `REDIS_URL` | No | — | Shared rate limiting across multiple instances |

Never commit `.env.local` or print API keys.

## 2. Exact Local Startup Commands

```bash
# 1. Start isolated local PostgreSQL (update container mount if repo path moved)
docker compose up -d postgres

# 2. Apply additive Drizzle migrations strictly to local dev DB
pnpm db:migrate

# 3. Seed local demo match & accounts (dev only!)
pnpm db:seed:dev

# 4. Run runtimes (separate terminals)
pnpm dev              # Next.js web + HTTP APIs on :3000
pnpm start:realtime   # Standalone WebSocket server on :4001/ws
pnpm start:simulator  # Simulator + AiCommentaryWorker + AiAnalystWorker
```

## 3. Observability & Incident Handling

- **Metrics:** Counters/timings emitted via `src/lib/observability/metrics.ts` (`ai.analyst.jobs.*`, `ai.commentary.*`, `ws.connections.accepted`).
- **Usage Ledger:** `ai_usage_records` tracks `feature_type` (`commentary`, `cricket_analyst`, `ask_match`, `voice_stt`, `voice_tts`), `provider`, `model`, `input_tokens`, `output_tokens`, `latency_ms`, `request_status`.
- **Circuit Breaker:** `AiExecutor` opens after 5 consecutive infrastructure failures and half-opens after 30s; core scoreboard, ball feed, chat, and predictions remain unaffected.
- **TTS Rate Limit:** Free/PAYG Timbre allows 1 req/s per API key. `voice-client.ts` serializes outbound TTS calls automatically; if a burst triggers `429`, fans receive the grounded text answer plus a **Generate Speech** retry button.
- **Voice Ephemeral Audio Cache:** TTS audio is retained in memory for 10 min (40 MB / 100 entries). After restart or expiry, `GET /voice/[id]/audio` returns `410 AUDIO_EXPIRED` and the UI offers **Generate Speech** without re-calling Ask.
- **Degraded AI:** If Gnani is unreachable or out of credits:
  - Analyst falls back to verified deterministic insights (`source: 'deterministic_fallback'`).
  - Ask the Match serves verified deterministic multilingual answers (`source: 'deterministic_fallback'`).
  - Voice serves grounded text answer with `textFallback: true`.

## 4. Production Deployment Steps (Requires Explicit Owner Approval)

1. Confirm database backup & point-in-time recovery snapshot in Supabase.
2. Apply `src/database/migrations/0006_ai_analyst_and_ask_match.sql` (if not yet applied) and `0007_ai_three_agent_hardening.sql` via `pnpm db:migrate` against staging first, then production.
3. Verify `match_event_type` enum contains `analyst.insight.created`, `analyst.insight.updated`, `analyst.insight.stale`, and RLS is enabled with `PUBLIC`/`anon`/`authenticated` revoked on `ai_match_analyses`, `ai_ask_conversations`, `ai_ask_messages`, and `ai_voice_interactions`.
4. Ensure `ffmpeg` is installed on the web/runtime host if browser WebM audio transcoding is required.
5. Configure Gnani server-side secrets in the deployment secret store (optional second key in `GNANI_API_KEY_FALLBACK`).
6. Deploy web app, realtime server, and worker runtime (`start:simulator`, which hosts `SimulatorWorker`, `AiCommentaryWorker`, and `AiAnalystWorker`).
7. Run read-only health checks (`/api/health`, `/api/ready`) and verify no `429`/auth errors in structured logs.
