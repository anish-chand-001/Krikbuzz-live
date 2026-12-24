# AI Cricket Analyst & Multilingual Ask the Match — Architecture Audit

**Date:** 2026-12-24  
**Scope:** Phase 0 repository audit and architecture plan before implementing the **AI Cricket Analyst Agent** and **Multilingual AI Ask the Match Agent** on top of the existing Krikbuzz Live codebase.  
**Working Tree Status:** Audited via `git status -s` and `git log -n 10 --oneline`. Existing uncommitted UI/design-system edits (`src/app/globals.css`, `src/components/ui/Badge.tsx`, `src/components/ui/States.tsx`, `tailwind.config.ts`, `src/components/ui/Alert.tsx`, `src/components/ui/Button.tsx`, `.claude/skills/ui-ux-pro-max/*`, `skills-lock.json`) are preserved untouched and will not be modified.

---

## 1. Existing Architecture

- **Framework:** Next.js 14.2.20 App Router + TypeScript 5.5 (`strict: true`), Tailwind CSS 3.4, Zod 3.23, Pino logging, Vitest 2.0, Playwright 1.50.
- **Database:** PostgreSQL (local dev container `127.0.0.1:5433/krikbuzz_live_dev`, Drizzle ORM 0.39.2, Drizzle Kit 0.31.1). Migrations `0000`–`0005` exist under `src/database/migrations/` with journal at `src/database/migrations/meta/_journal.json`. Deny-by-default RLS and `REVOKE ALL FROM PUBLIC, anon, authenticated` are enforced on all application tables.
- **Cricket Engine (pure, zero I/O):**
  - `src/cricket/domain/FormatConfig.ts` (`t10`, `t20`, `odi`, `t50`, `test` — lowercase format IDs).
  - `src/cricket/engine/scoringEngine.ts` (validation & scoring helpers, `formatOvers`).
  - `src/cricket/engine/matchLifecycle.ts` (`deriveInningsScorecard`, `formatOversDisplay`, `canTransitionMatchStatus`, `isMatchTerminal`, `computeLimitedOversResult`).
- **Backend Services & Security:**
  - `src/server/auth/jwt.ts`: `HS256` JWT verified via `HttpOnly` cookie `auth-token` or `Authorization: Bearer`, reloaded against PostgreSQL `users` & `user_roles` (`fan` / `admin`).
  - `src/server/http/response.ts`: `jsonError`, `verifyCsrfOrigin`, `readJsonBody`, `getRequestId`, `isPgErrorCode`.
  - `src/lib/rate-limiter.ts`: `rate-limiter-flexible` (Redis when configured, in-memory fallback for single-instance dev).
  - `src/server/services/match-management-service.ts`: `resolveMatchByIdOrPublicId`, `getMatchDetail`, `getMatchScorecard`.
  - `src/server/services/delivery-service.ts`: ACID delivery commits updating `matches.lastEventSequence`, `match_events`, `outbox_events`, and `work_items`.
- **Realtime:** Standalone Node.js `ws` server (`src/realtime/server/ws-server.ts`) + `OutboxDispatcher` (`src/realtime/publishers/outbox-dispatcher.ts`) + browser hook `src/lib/realtime/useMatchStream.ts` handling `ball`, `chat`, `commentary.v1`, `leaderboard_updated`, and `match_status`.
- **Frontend:** Match Centre `/` (`MatchCentreClient.tsx`), Match Detail `/matches/[id]` (`MatchDetailClient.tsx`) with `AiCommentaryPanel.tsx` and tabs (`Ball-by-Ball`, `Scorecard`, `Predictions`, `Leaderboard`, `Chat`), Admin Console `/admin`, and AI Lab `/admin/ai-lab`.

## 2. Commentary Agent Implementation Findings

- **Provider layer:** `src/ai/gnani/{client,account-manager,types}.ts` wraps `POST https://api.vachana.ai/v1/chat/completions` (`evon-v3.5`) with Zod response validation supporting both string and array content parts, secret redaction, timeout (`AbortController`), bounded same-account retry, and optional fallback account failover (when `GNANI_FAILOVER_ENABLED=true` and `GNANI_API_KEY_FALLBACK` is not a placeholder).
- **Adapter & executor:** `src/ai/providers/gnani-provider.ts` maps `GnaniError` into `AiExecutionError` categories; `src/ai/core/ai.executor.ts` enforces concurrency cap and `Promise.race` timeout.
- **Context builder:** `src/ai/context/match-context.service.ts` (`buildCommentaryMatchContext`) reads a single delivery plus innings history with batched player lookups (avoiding per-delivery N+1). It is tailored specifically to commentary batches (`event`, `batch`, `previousCommentary`) and should remain untouched to protect the Commentary Agent from regressions.
- **Batching & lifecycle polling:**
  - `src/ai/agents/commentary/batching.ts` plans 4-delivery batches (clamped 1–12) with priority flushes (wicket, hat-trick, streaks, milestones, final-over pressure, rate shifts, innings/match completion).
  - `src/jobs/workers/commentary-lifecycle-poll.ts` uses explicit PostgreSQL casts (`${scannedThrough}::timestamptz - interval '5 seconds'` and `${scanEnd}::timestamptz`) for its inclusive overlap window — preserved untouched.
- **Validation & grounding:** `schema.ts` uses strict Zod with enum aliasing; `guardrails/commentary.ts` rejects contradictory boundaries/sixes/wickets, unsupported numbers, and unknown capitalized player names.
- **Persistence & delivery:** Atomic transaction writes `ai_commentary`, `ai_usage_records`, `match_events` (`commentary.created`), `outbox_events`, and completes the fenced `work_items` lease.
- **Key lesson:** Do NOT copy commentary batching or `work_items` polling for interactive Ask the Match (which must respond synchronously in a single HTTP request with bounded timeouts) or for on-demand Analyst calls (which should deduplicate by canonical state hash and cache results in PostgreSQL).

## 3. Existing Reusable Services

| Module | Reuse Strategy |
|---|---|
| `src/ai/gnani/{client,account-manager,types}.ts` | Reused directly via `GnaniProvider` — zero duplicate HTTP clients |
| `src/ai/providers/gnani-provider.ts` | Reused as `TextGenerationProvider` for both agents |
| `src/ai/core/{ai.types,ai.errors,ai.executor}.ts` | Reused with per-agent timeout & concurrency budgets |
| `src/cricket/engine/matchLifecycle.ts` | `deriveInningsScorecard`, `formatOversDisplay`, `isMatchTerminal` reused inside shared intelligence analytics |
| `src/cricket/domain/FormatConfig.ts` | `getFormatConfig` reused for format-aware `maxBalls` & phase boundaries |
| `src/server/services/match-management-service.ts` | `resolveMatchByIdOrPublicId` reused |
| `src/server/auth/jwt.ts` | `requireAuthenticatedUser` reused (no second auth mechanism) |
| `src/server/http/response.ts` | `jsonError`, `verifyCsrfOrigin`, `readJsonBody`, `getRequestId` reused |
| `src/lib/rate-limiter.ts` | Reused with new `ai_analyst` and `ai_ask` quotas |
| `ai_usage_records` & `ai_ask_requests` tables | Reused for provider usage ledger and Ask audit trail |

## 4. Existing Cricket Data Sources

- `matches`, `match_cycles`, `match_teams`, `match_squads`, `match_tosses`, `match_results`, `teams`, `venues`, `players`.
- `innings` (format-agnostic, integer `legal_balls`, `target_runs`, `innings_status`).
- `deliveries` (canonical `runs_batter`, `wides`, `no_balls`, `byes`, `leg_byes`, `penalty_runs`, `total_runs`, `bowler_conceded_runs`, `is_legal`, `is_free_hit`).
- `delivery_wickets` (authoritative `dismissal_type`, `dismissed_player_id`, `fielder_id`, `bowler_credited`).
- `ai_commentary` (read-only supplementary context when available).
- **Note:** Multi-season historical career statistics across external tournaments do NOT exist in PostgreSQL. Only matches/deliveries stored in Krikbuzz Live are authoritative; questions about external history (e.g., 2023 World Cup final) must trigger explicit abstention.

## 5. Existing Gnani Capabilities & Limitations

- **Endpoint:** `POST https://api.vachana.ai/v1/chat/completions`
- **Model:** `evon-v3.5` (OpenAI-compatible chat completions, supports `response_format: { type: 'json_object' }`, `reasoning_effort: 'none'`).
- **Account state:** Primary account configured; fallback account contains a placeholder and is safely treated as unconfigured by `isConfiguredApiKey()`.
- **Observed limitations (from prior reports):**
  1. `evon-v3.5` shares `completion_tokens` with internal reasoning tokens when `reasoning_effort` is not `'none'`. Passing `reasoningEffort: 'none'` and bounded `maxTokens` keeps latency & credit use controlled.
  2. Structured JSON occasionally uses synonym enum values — strict Zod schemas must normalize metadata aliases while rejecting invalid/contradictory facts.
  3. Limited credits — deterministic calculations, factual score/player queries, and cached state-hash analyses MUST NOT call Gnani unnecessarily.
  4. Multilingual behavior (English, Devanagari Hindi, Romanized Hindi/Hinglish, code-switching) must be verified with a small, controlled real-provider test after deterministic tests pass.

## 6. Existing Database Entities & Contracts

- Existing AI tables (`src/database/schema/community.ts`):
  - `ai_commentary`, `commentary_batch_cursors`, `commentary_lifecycle_cursor` — Commentary Agent (preserve untouched).
  - `ai_ask_requests` — single-turn Ask audit log (`match_id`, `cycle_id`, `user_id`, `snapshot_sequence`, `question`, `answer`, `provider`, `model`, `request_status`, timestamps).
  - `ai_usage_records` — provider token/latency/retry ledger (`feature_type`, `provider`, `model`, `input_tokens`, `output_tokens`, `request_status`, `latency_ms`, etc.).

## 7. Identified Gaps

1. **No shared Cricket Intelligence Service** exposing authoritative batting, bowling, partnership, phase, over-by-over, batter-vs-bowler, team comparison, momentum, tied top-scorers, historical completed match summary, and fuzzy player/team entity resolution.
2. **No AI Cricket Analyst Agent** (no structured analysis schema, deterministic baseline analyzer, state-hash deduplication, persistence table, or API/UI).
3. **No Multilingual AI Ask the Match Agent** (no language/script detection, Romanized Hindi/Hinglish normalization, structured intent classifier, follow-up pronoun/entity memory, deterministic multilingual answer composer, response-script validation, conversation persistence, or API/UI).
4. **No multi-turn Ask conversation tables** (`ai_ask_requests` lacks conversation threading, ownership-scoped entity context, expiry, language/script/intent metadata).
5. **No persistence table for structured Analyst insights** with state-hash deduplication.
6. **No rate-limit buckets** for `ai_analyst` and `ai_ask` in `src/lib/rate-limiter.ts`.

## 8. Proposed Module Structure

```text
src/ai/
  shared/
    intelligence/
      types.ts                          # Authoritative typed contracts
      analytics.ts                      # 100% pure deterministic cricket analytics
      resolver.ts                       # Fuzzy/exact player, team, match entity resolver
      cricket-intelligence.service.ts   # Single DB snapshot loader + historical lookup
    language/
      types.ts                          # Language, script, responseStyle types
      detect.ts                         # English / Devanagari / Romanized Hindi / Hinglish detector
      normalize.ts                      # Transliteration noise & cricket abbreviation normalizer
    reliability/
      prompt-guard.ts                   # Prompt-injection guard & numeric claim checker
      usage-tracker.ts                  # Shared ai_usage_records writer
  agents/
    commentary/                         # UNTOUCHED existing agent
    cricket-analyst/
      schemas/analyst.schema.ts
      prompts/analyst.prompts.ts
      analysis/deterministic-analyzer.ts
      repositories/analyst.repo.ts
      services/analyst.service.ts
      tests/*.test.ts
    ask-the-match/
      schemas/ask.schema.ts
      prompts/ask.prompts.ts
      intent/classifier.ts
      guardrails/ask-grounding.ts
      repositories/ask.repo.ts
      services/answer-composer.ts
      services/ask.service.ts
      tests/*.test.ts

src/app/api/matches/[id]/
  analysis/route.ts                     # GET (persisted/history), POST (generate/cache)
  ask/route.ts                          # POST (submit grounded multilingual question)
  ask/conversations/route.ts            # GET (user-isolated list)
  ask/conversations/[conversationId]/route.ts  # GET (user-isolated messages)

src/components/match/ai/
  analyst/AiAnalystPanel.tsx
  ask-the-match/AskMatchPanel.tsx
```

## 9. API Contracts

### Cricket Analyst
- `GET /api/matches/:id/analysis?type=<optional>&limit=<optional>`
  - Public read-only access to persisted insights (returns latest + history, freshness `snapshotSequence`, `matchStatus`). Never triggers Gnani.
- `POST /api/matches/:id/analysis`
  - Authenticated (`requireAuthenticatedUser`), CSRF origin check, `ai_analyst` rate limit (`12/min/user`).
  - Body: `{ type: 'live_analysis' | 'player_comparison' | 'team_comparison' | 'momentum' | 'match_summary' | 'innings_summary' | 'post_match', playerIds?: string[], trigger?: 'on_demand' | 'event_wicket' | 'event_milestone' | 'event_rate_shift' | 'innings_complete' | 'match_complete' | 'periodic', force?: boolean }`.
  - Deduplicates by `(match_id, cycle_id, analysis_type, state_hash)` to avoid redundant Gnani calls. Falls back gracefully to verified deterministic analysis (`source: 'deterministic_fallback'`) if provider fails or returns invalid/ungrounded JSON.

### Ask the Match
- `POST /api/matches/:id/ask`
  - Authenticated (`requireAuthenticatedUser`), CSRF origin check, `ai_ask` rate limit (`20/min/user`).
  - Body: `{ question: string (1..600), conversationId?: uuid, preferredLanguage?: 'auto' | 'english' | 'devanagari_hindi' | 'romanized_hindi' | 'hinglish' }`.
  - Response (PRD §7.1 compatible): `{ answer, conversationId, messageId, snapshotSeq, cycleId, language, script, responseStyle, intent, confidence, source, needsClarification, suggestedFollowUps, createdAt }`.
- `GET /api/matches/:id/ask/conversations`
  - Authenticated, strictly scoped to `user.userId` + `match.id`.
- `GET /api/matches/:id/ask/conversations/:conversationId`
  - Authenticated, strictly scoped to `user.userId` + `match.id` (`404` if not found or owned by another user).

## 10. Database Changes (Additive Migration `0006_ai_analyst_and_ask_match.sql`)

All changes are strictly additive with deny-by-default RLS and `REVOKE ALL FROM PUBLIC, anon, authenticated` matching `0001_lock_public_api_access.sql`:

1. **`ai_match_analyses`**: Persists structured Analyst insights with unique `(match_id, cycle_id, analysis_type, state_hash)` deduplication, composite FK `(cycle_id, match_id) -> match_cycles(id, match_id) ON DELETE RESTRICT`, `snapshot_sequence >= 0`, `importance` CHECK, and query indexes.
2. **`ai_ask_conversations`**: Multi-turn Ask sessions owned by `(user_id, match_id, cycle_id)` with `preferred_language`, `last_entity_context` JSONB (for follow-up pronouns), `message_count >= 0`, and `expires_at` (24h rolling window).
3. **`ai_ask_messages`**: Ordered user/assistant messages linked to `conversation_id`, `user_id`, `match_id`, preserving `original_text`, `normalized_text`, `detected_language`, `detected_script`, `response_style`, `intent`, `confidence`, `entities_json`, `snapshot_sequence`, `grounding_json`, provider diagnostics, and status.

Existing `ai_ask_requests` continues to receive audit records for backward compatibility; `ai_usage_records` records real Gnani provider calls (`feature_type = 'cricket_analyst' | 'ask_match'`). No destructive SQL, no modification to `deliveries`/`innings`/`matches`/`ai_commentary`.

## 11. Testing Strategy

1. **Shared Intelligence Unit Tests:** run rates (`0` legal balls → `null`), RRR, phase transitions, batting/bowling stats, wides/no-balls/byes/leg-byes, bowler-credited wickets only, tied top scorers, batter-vs-bowler, momentum signals, team comparison, state hashing, fuzzy entity resolution & ambiguity.
2. **Cricket Analyst Unit Tests:** deterministic analysis across live/chasing/completed/abandoned/empty states, structured Zod validation, numeric grounding guardrails, provider failure fallback, state-hash cache deduplication.
3. **Ask the Match Multilingual Test Suite (deterministic, zero credit cost):** English, Devanagari Hindi, Romanized Hindi/Hinglish, mixed Hindi-English, noisy/misspelled informal inputs, follow-up pronouns, language switching, ambiguous players/matches, missing data, out-of-scope history, empty/long input, prompt injection, user isolation, numeric hallucination & script-mismatch rejection.
4. **Local PostgreSQL Integration Test:** migration `0006` on local `127.0.0.1:5433/krikbuzz_live_dev`, RLS verification, end-to-end Analyst persistence/dedupe, Ask conversation persistence, follow-up resolution, and strict cross-user isolation.
5. **Controlled Real Gnani Verification:** 4 focused prompts (English, Devanagari Hindi, Romanized Hindi, mixed) + 1 Analyst call, recording model, latency, token usage, status, and grounding outcome.
6. **Playwright Browser E2E:** login as demo fan, open demo match, view Analyst panel, ask English/Devanagari/Romanized questions, ask follow-up, switch language, reload and confirm persisted history, verify responsive desktop + mobile layout and graceful error handling.
7. **Regression Gates:** `pnpm type-check`, full `pnpm test`, and `pnpm build`.

## 12. Potential Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Hallucinated stats from LLM | All numbers precomputed deterministically; numeric grounding guard rejects unsupported numbers and falls back to verified deterministic output. |
| Wrong response language/script (e.g. Devanagari reply to Romanized Hindi input) | Deterministic response-style selector + script validation guard with language-matched deterministic fallback. |
| Cross-user conversation leakage | Every conversation/message query filters strictly by `user_id = principal.userId` and `match_id`. |
| Prompt injection via question or player name | Clear delimiter boundary (`verified_match_context` vs `untrusted_user_input`), input sanitization, system prompt rules, zero mutation tools. |
| Gnani credit burn | Deterministic factual queries bypass Gnani; Analyst caches by canonical `state_hash` + cooldown; bounded `maxTokens` + `reasoningEffort: 'none'`. |
| Conflict with Commentary Agent or UI changes | Zero modifications to `src/ai/agents/commentary/*`, `src/ai/context/match-context.service.ts`, `commentary-lifecycle-poll.ts`, or uncommitted UI token files. |
| Production DB exposure | Migrations and tests restricted to local `127.0.0.1:5433/krikbuzz_live_dev` with explicit safety guard. |
