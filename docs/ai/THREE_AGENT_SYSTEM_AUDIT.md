# Krikbuzz Live — Three-Agent AI Intelligence System Audit

**Date:** 2026-12-26  
**Scope:** Phase 0 repository audit before completing and hardening the **AI Cricket Analyst Agent**, **AI Ask the Match Agent**, and **AI Voice Agent** on the existing Krikbuzz Live codebase.  
**Production Safety:** Audited strictly against local source code, local dev database configuration (`127.0.0.1:5433/krikbuzz_live_dev`), and official/live Gnani Vachana API capability checks. Zero production DB access, zero secret values printed, zero existing working commentary or core scoring files broken.

---

## 1. Existing Architecture & Baseline State

- **Framework:** Next.js 14.2.20 App Router, TypeScript 5.5 (`strict: true`), Tailwind CSS 3.4, Zod 3.23, Pino 9.3, Vitest 2.0, Playwright 1.50.
- **Database:** Isolated local PostgreSQL container `krikbuzz-live-local-pg` (`127.0.0.1:5433/krikbuzz_live_dev`), Drizzle ORM 0.39.2, Drizzle Kit 0.31.1. Migrations `0000`–`0006` exist in `src/database/migrations/` with journal at `src/database/migrations/meta/_journal.json`. Deny-by-default RLS and `REVOKE ALL FROM PUBLIC, anon, authenticated` are enforced on all tables.
- **Pure Cricket Engine (`src/cricket/`):** Zero-I/O domain engine (`FormatConfig.ts`, `scoringEngine.ts`, `matchLifecycle.ts`).
- **Auth & Security:** `HS256` JWT verified against PostgreSQL `users` / `user_roles` (`src/server/auth/jwt.ts`), CSRF origin validation (`verifyCsrfOrigin`), rate limiting via `rate-limiter-flexible` (`src/lib/rate-limiter.ts`).
- **Realtime:** Standalone Node.js `ws` server (`src/realtime/server/ws-server.ts`), transactional outbox dispatcher (`src/realtime/publishers/outbox-dispatcher.ts`), browser stream hook (`src/lib/realtime/useMatchStream.ts`).
- **Existing Commentary Agent (`src/ai/agents/commentary/`):**
  - Uses `src/ai/context/match-context.service.ts` and `src/jobs/workers/ai-commentary.worker.ts`.
  - **Lifecycle polling timestamp-boundary SQL fix verified:** `src/jobs/workers/commentary-lifecycle-poll.ts` explicitly casts both bounds (`${scannedThrough}::timestamptz - interval '5 seconds'` and `${scanEnd}::timestamptz`). Unit test `src/jobs/workers/commentary-lifecycle-poll.test.ts` passes (`1/1`) and `pnpm type-check` passes with `0` errors. Preserved untouched.
- **Existing Match Centre UI:**
  - `src/app/layout.tsx` and `src/app/globals.css` already load `Inter`, `Bebas Neue`, and `Noto Sans Devanagari` with light/dark broadcast tokens and `tabular-nums`.
  - `src/components/match/MatchDetailClient.tsx` already mounts `AiCommentaryPanel`, `AiAnalystPanel` (`analysis` tab), and `AskMatchPanel` (`ask` tab). No Voice UI exists yet.
  - Note: `MatchCentreClient.tsx` is clean and compiles with zero errors.

---

## 2. Existing Reusable Services & Database Entities

| Component | Location | Reuse / Upgrade Plan |
|---|---|---|
| Gnani Text Client | `src/ai/gnani/{client,account-manager,types}.ts` | Fix retry/backoff, failover latency tracking, `403` mapping, empty-string guard, and add shared circuit breaker + `AbortSignal` propagation |
| Gnani Voice Client | *(Missing)* | Add `src/ai/gnani/voice-client.ts` sharing `account-manager.ts`, secret redaction, timeout, and circuit breaker |
| AI Executor | `src/ai/core/ai.executor.ts` | Add shared per-agent/global executor factory and `AbortSignal` support |
| Cricket Intelligence | `src/ai/shared/intelligence/` | Fix H2H truncation, legal-ball slicing, RRR-ease false trigger, unused `squadBowlerIds`, partnership attribution; add schema `version`, `freshness`, `milestones`, bounded in-memory TTL cache, and pure hypothetical scenario calculator |
| Language & Guardrails | `src/ai/shared/{language,reliability}/` | Harden Hindi/Hinglish prompt-injection patterns, fix `aur` follow-up false positive, complete Devanagari/Romanized/Hinglish templates |
| Existing DB Tables | `ai_commentary`, `commentary_batch_cursors`, `commentary_lifecycle_cursor`, `ai_ask_requests`, `ai_usage_records`, `ai_match_analyses`, `ai_ask_conversations`, `ai_ask_messages` | Reuse all; add additive migration `0007_ai_three_agent_hardening.sql` |
| Work Items & Outbox | `src/database/repositories/{work-item,outbox}.repo.ts` | Reuse fenced `FOR UPDATE SKIP LOCKED` queues for async Cricket Analyst jobs and outbox publishing for realtime events |

---

## 3. Existing API Contracts

- `GET / POST /api/matches/[id]/analysis` — public read-only history + authenticated state-hash-deduplicated generation.
- `POST /api/matches/[id]/ask` — authenticated multilingual Ask request (`ai_ask`: 20/min).
- `GET /api/matches/[id]/ask/conversations` — authenticated user-scoped list.
- `GET /api/matches/[id]/ask/conversations/[conversationId]` — authenticated user-scoped message detail.
- `GET /api/matches/[id]/commentary` — existing Commentary history (preserved untouched).
- `POST /api/ai/test` — existing admin AI Lab test route (preserved untouched).

---

## 4. Missing Functionality & Verified Defects (Gap Analysis)

### A. Shared Cricket Intelligence (`src/ai/shared/intelligence/`)
1. `computePlayerComparison` H2H scans only `inn.recentDeliveries` (last 12 balls) instead of all innings deliveries.
2. `computeMomentumSignals` slices raw deliveries instead of legal balls for `consecutive_wickets`, `dot_ball_pressure`, and `boundary_burst`, and falsely triggers `required_rate_ease` when `runsRemaining === 0`.
3. `nextOverCandidates` ignores `squadBowlerIds` parameter.
4. No structured `milestones` (50s, 100s, 5-fers, team totals), no context `version`, no `freshness` metadata (`ageMs`, `isStale`, `staleAfterMs`), no bounded TTL cache keyed by `(matchId, cycleId, snapshotSequence)`.
5. No deterministic hypothetical scenario calculator (`"Agar next over mein 15 runs aaye toh RRR kya hoga?"`).

### B. AI Cricket Analyst Agent (`src/ai/agents/cricket-analyst/`)
1. **No background worker / event-driven pipeline:** `shouldTriggerEventAnalysis` is unused; no `work_items` consumer with leases, fencing tokens, retries, exponential backoff, or dead-letter handling.
2. **No stale marking:** `ai_match_analyses` lacks `is_stale`, `superseded_by_id`, `sequence_start`, `sequence_end`, `context_version`; `getLatestAnalysis` doesn't filter by `cycleId` or `status`.
3. **`force: true` wastes Gnani credits:** skips pre-check, calls provider, then `onConflictDoNothing()` discards the new result.
4. **Incomplete summary & comparison modes:** `innings_summary` cannot target a prior innings; `player_comparison` omits H2H and truncates players before the compared IDs; `match_summary` omits 1st-innings context.
5. **No rate limit on `GET /api/matches/[id]/analysis`.**
6. **No realtime WebSocket events** (`analyst.insight.created`, `analyst.insight.updated`, `analyst.insight.stale` via outbox).
7. **Fallback attribution bug:** stores `provider = 'gnani'` on deterministic fallback instead of `'deterministic'`.
8. **Missing richer Analyst UI elements:** innings summary selector, team comparison table, batting/bowling breakdown tabs, momentum timeline, stale-data badge, and dedicated Match Centre entry point.

### C. AI Ask the Match Agent (`src/ai/agents/ask-the-match/`)
1. **No hypothetical scenario calculator** (`HYPOTHETICAL_SCENARIO` intent).
2. **Conversation CRUD gaps:** missing `POST /conversations`, `PATCH /conversations/[id]` (title / `preferredLanguage`), `DELETE /conversations/[id]` (soft delete with `deleted_at`), and cursor pagination (currently capped at 50 ascending, hiding newest messages!).
3. **Expired conversation bug:** `getOwnedConversation` doesn't check `expires_at > now()`, so expired threads remain active.
4. **Non-atomic `persistAskTurn`:** executes 4 separate DB writes without a transaction (`tx`); `messageCount + 2` races under concurrency.
5. **Cycle-reset mismatch:** continuing a conversation across a match cycle reset mixes turns across cycles.
6. **Unhandled intents fall through to generic score:** `PLAYER_RECENT_FORM`, `KEY_MATCH_EVENTS`, `TEAM_BATTING_ANALYSIS`, `TEAM_BOWLING_ANALYSIS`, `CRICKET_GENERAL_KNOWLEDGE`.
7. **Language leakage in deterministic composer:** `TEAM_COMPARISON`, `PLAYER_COMPARISON`, `MATCH_MOMENTUM` emit English strings even for Devanagari/Hinglish/Romanized Hindi.
8. **Follow-up pronoun false positive:** `FOLLOW_UP_PRONOUN_RE` matches bare `aur` ("and").
9. **No Hindi/Hinglish prompt-injection patterns** in `prompt-guard.ts`.
10. **No realtime WebSocket delivery** for completed Ask messages (private, user-scoped — never broadcast to public match room).

### D. AI Voice Agent (Completely Missing)
1. No Gnani STT (`prisma-v3.0`) or TTS (`timbre-v3.0`) client.
2. No database persistence for voice interaction metadata (`ai_voice_interactions`) — audio bytes are NOT stored long-term; metadata tracks transcript, language, latency, status, TTS status, audio format/duration, and linked Ask conversation/message IDs.
3. No Voice APIs (`POST /voice`, `GET /voice`, `GET /voice/[id]`, `POST /voice/[id]/cancel`, `POST /voice/[id]/transcript`, `GET /voice/[id]/audio`).
4. No secure server-side MIME/signature/size/duration validation or temporary in-memory/ephemeral audio cache for playback/replay.
5. No Voice UI with real `MediaRecorder` state machine, live duration timer, pause/resume/replay/stop playback, transcript editor (resubmits to Ask without re-uploading audio), text fallback if TTS fails, or mobile-first accessibility.

---

## 5. Proposed Implementation Architecture

1. **Shared Foundation (`src/ai/gnani/`, `src/ai/core/`, `src/ai/shared/`):**
   - Harden `gnani/client.ts` (circuit breaker, backoff+jitter, `403`, total failover latency, `AbortSignal`).
   - Add `gnani/voice-client.ts` (`transcribeGnaniAudio`, `synthesizeGnaniSpeech`) verified against real `api.vachana.ai` endpoints (`POST /stt/v3`, `POST /api/v1/tts/inference`).
   - Upgrade `shared/intelligence/` (`version: '2.0'`, `freshness`, `milestones`, bounded TTL cache, H2H fix, legal-ball momentum fixes, hypothetical scenario calculator).
   - Harden `shared/language/` & `shared/reliability/` (Devanagari/Hinglish prompt injection, better code-switching handling for `prisma-v3.0` Hinglish transcripts).
2. **Additive Database Migration (`0007_ai_three_agent_hardening.sql`):**
   - Extend `ai_match_analyses` with `is_stale`, `superseded_by_id`, `sequence_start`, `sequence_end`, `context_version`, non-negative checks on `latency_ms`/`input_tokens`/`output_tokens`.
   - Extend `ai_ask_conversations` with `deleted_at` (soft delete respecting `ON DELETE RESTRICT` + user deletion policy).
   - Extend `ai_ask_messages` with non-negative checks on `latency_ms`/`input_tokens`/`output_tokens`.
   - Add `ai_voice_interactions` table (ownership-scoped to `user_id` + `match_id` + `cycle_id`, FK to `ai_ask_conversations` & `ai_ask_messages`, metadata only — no raw audio blobs stored in PG, deny-by-default RLS + `REVOKE ALL FROM PUBLIC, anon, authenticated`).
3. **AI Cricket Analyst Agent & Worker:**
   - Fix `force`, `cycleId` scoping, fallback attribution, player/team comparison, and multi-innings summaries.
   - Add stale-insight marking when newer analysis commits for the same `(matchId, cycleId, analysisType)`.
   - Add `src/jobs/workers/ai-analyst.worker.ts` (leased `work_items` consumer for event-driven + periodic triggers with deduplication, fencing, retries, backoff, DLQ) wired into `src/jobs/workers/main.ts` alongside the existing workers.
   - Publish public match-wide events (`analyst.insight.created`, `analyst.insight.stale`) via `match_events` + `outbox_events` -> `OutboxDispatcher` -> `RoomHub` -> `useMatchStream`.
4. **AI Ask the Match Agent:**
   - Atomic `tx` turn persistence + SQL-level `message_count + 2` + expiry enforcement + cycle-reset handling.
   - Complete hypothetical scenario calculator + all unhandled intents + full 4-script templates (`english`, `devanagari_hindi`, `romanized_hindi`, `hinglish`).
   - Full conversation CRUD: `POST/GET /conversations`, `GET/PATCH/DELETE /conversations/[conversationId]`, cursor pagination.
   - Private user-scoped WebSocket delivery via `RoomHub.sendToUser()` (never leaked to other fans in the room).
5. **AI Voice Agent:**
   - Reuse Ask the Match directly — zero duplicate cricket QA engine.
   - Strict audio validation (magic bytes + MIME + 5 MB max + 30s max duration + allowed extensions).
   - Ephemeral signed/ownership-checked TTS audio cache (TTL 10 min, bounded memory LRU, zero raw audio persisted to DB or logs) so `GET /voice/[id]/audio` supports replay without re-calling Gnani.
   - Independent TTS retry/fallback: if STT succeeds and TTS fails, text answer is persisted & returned with `ttsStatus: 'failed'` and `textFallback: true`.
   - Transcript edit route resubmits text through Ask without re-uploading audio.
6. **Frontend & Match Centre Integration:**
   - Match Centre cards/match view entry points for Analyst, Ask the Match, and Voice (cleanly placed without crowding the live scoreboard).
   - Upgraded `AiAnalystPanel` (batting/bowling breakdowns, team comparison table, momentum timeline, innings summary selector, stale indicator, realtime updates).
   - Upgraded `AskMatchPanel` (language preference persistence, conversation history switcher + delete + pagination, hypothetical examples, retry).
   - New `VoiceAssistantPanel` (`voice` tab in match detail) with real `MediaRecorder` recording, cancel, timer, upload/STT/Ask/TTS step indicator, playback controls (play/pause/resume/replay/stop), editable transcript resubmit, text fallback, and history.

---

## 6. Integration Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Breaking existing Commentary Agent or lifecycle poll | Zero modifications to `src/ai/agents/commentary/*`, `src/ai/context/match-context.service.ts`, `src/jobs/workers/commentary-lifecycle-poll.ts` |
| Private Ask/Voice data leaking via WS match room | Public `analyst.*` events broadcast to room; private `ask_match.*` / `voice.*` events sent ONLY to sockets authenticated as the owning `userId` |
| Raw audio abuse / DoS / storage bloat | Magic-byte + MIME + 5 MB + 30s validation, per-user & per-IP rate limits, ephemeral bounded TTS cache, no raw user audio stored in DB |
| Gnani credit burn / rate limit (1 req/s TTS) | Deterministic factual Ask answers bypass LLM; Analyst state-hash dedupe + cooldown; bounded TTS cache; mocked tests by default |
| Production database mutation | All migrations and tests run strictly against local `127.0.0.1:5433/krikbuzz_live_dev` |

---

## 7. Files to Create or Modify

- **Docs:** `docs/ai/THREE_AGENT_SYSTEM_AUDIT.md`, `docs/ai/GNANI_VOICE_CAPABILITY_AUDIT.md`, `docs/ai/CRICKET_ANALYST_IMPLEMENTATION.md`, `docs/ai/ASK_THE_MATCH_IMPLEMENTATION.md`, `docs/ai/VOICE_AGENT_IMPLEMENTATION.md`, `docs/ai/THREE_AGENT_SYSTEM_IMPLEMENTATION.md`, `docs/ai/THREE_AGENT_TEST_REPORT.md`, `docs/ai/THREE_AGENT_OPERATIONS_RUNBOOK.md`.
- **AI Core & Shared:** `src/ai/gnani/{client,types,voice-client}.ts`, `src/ai/core/ai.executor.ts`, `src/ai/shared/intelligence/{types,analytics,cricket-intelligence.service,scenario}.ts`, `src/ai/shared/reliability/prompt-guard.ts`.
- **Agents:** `src/ai/agents/cricket-analyst/*`, `src/ai/agents/ask-the-match/*`, `src/ai/agents/voice/*` (new).
- **Database:** `src/database/schema/community.ts`, `src/database/migrations/0007_ai_three_agent_hardening.sql`, `src/database/migrations/meta/_journal.json`, `src/database/schema.test.ts`.
- **Workers & Realtime:** `src/jobs/workers/ai-analyst.worker.ts` (new), `src/jobs/workers/main.ts`, `src/realtime/protocol/messages.ts`, `src/realtime/connections/room-hub.ts`, `src/realtime/publishers/outbox-dispatcher.ts`, `src/lib/realtime/useMatchStream.ts`.
- **API Routes:** `analysis/route.ts`, `ask/route.ts`, `ask/conversations/route.ts`, `ask/conversations/[conversationId]/route.ts`, `voice/**` (new).
- **Env & Rate Limits:** `src/lib/env.ts`, `src/lib/rate-limiter.ts`.
- **UI:** `AiAnalystPanel.tsx`, `AskMatchPanel.tsx`, `VoiceAssistantPanel.tsx` (new), `MatchDetailClient.tsx`, `MatchCard.tsx` (compact AI entry links).

---

## 8. Migration Requirements

Single additive migration `0007_ai_three_agent_hardening.sql` (following Drizzle conventions and `0006` style, with `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL FROM PUBLIC, anon, authenticated`). Tested strictly against isolated local PostgreSQL `127.0.0.1:5433/krikbuzz_live_dev`. Never uses `db:push` or touches production.

---

## 9. Test Strategy

1. Unit tests (mocked providers, zero real credits): intelligence/scenario, analyst/worker, multilingual Ask (EN, Devanagari, Romanized Hindi, Hinglish, mixed, hypothetical, follow-ups), voice (audio signature validation, STT/TTS client, pipeline, TTS fallback, transcript edit, ownership), circuit breaker/retry, prompt injection.
2. Local PostgreSQL integration tests on `127.0.0.1:5433/krikbuzz_live_dev`: migration `0007`, RLS, analyst dedupe/stale/worker recovery, atomic Ask turns/expiry/soft delete/pagination/isolation, voice interaction persistence/isolation.
3. Controlled real Gnani smoke tests (minimal calls): Evon text/multilingual + Prisma STT + Timbre TTS (EN, HI, Hinglish) recording latency/status/usage (no secrets logged).
4. Browser E2E tests (Playwright against local server + local DB): User A + User B isolation, Analyst, Ask (EN/HI/Hinglish/follow-up/reload), Voice (simulated media stream clearly labeled vs real device), TTS fallback, WS live score continuity, responsive viewports (`320`–`1920` px).
5. Gates: `pnpm type-check`, `pnpm test`, `pnpm build`.
