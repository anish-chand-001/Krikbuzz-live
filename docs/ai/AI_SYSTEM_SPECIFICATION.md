# AI system specification

This document is the authoritative specification for AI workflows (ball commentary, Ask the Match, synchronous chat moderation and good-to-have innings summaries), provider adapter boundaries, timeouts, retries and failure policies. Grounding rules and evaluation fixtures live in [AI grounding and prompts](AI_GROUNDING_AND_PROMPTS.md).

## 1. Ownership and isolation (`CONFIRMED`)

- AI outputs never mutate scores, wickets, overs, predictions or leaderboards.
- Commentary and innings summaries run asynchronously via durable `WorkItem` records and MUST NEVER block ball persistence or WebSocket broadcast.
- Chat moderation runs synchronously BEFORE accepted message persistence and publication.
- Grounded factual answers come from authoritative match snapshots and deterministic engine calculations, not free-form LLM memory.

## 2. Workflow contracts

| Workflow                    | Trigger & canonical input                                                                                                                                                     | Persistence & output                                                                                                               | Failure behaviour                                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Batched match commentary** | Committed deliveries create cheap `commentary_evaluate` work. The evaluator reads ordered persisted deliveries and queues `ai_commentary_batch` after 4 deliveries by default or immediately for a priority trigger. | One concise, grounded insight (`<= 200` chars) stored per innings sequence range in `ai_commentary`; `commentary.created` publishes through the outbox as `commentary.v1`. | Ball stays visible without commentary; bounded retries/dead-letter; duplicate ranges are idempotent; invalid or contradictory model output is rejected. |
| **Ask the Match**           | `POST /api/matches/:id/ask` with `{"question": string}`                                                                                                                       | Grounded string returned as `{"answer": "..."}` (with optional `snapshotSeq`, `cycleId`) from a fixed `MatchSnapshot` read         | Missing facts → explicit abstention string (`200`); provider timeout/outage → deterministic calculation fallback if supported, else `503 AI_UNAVAILABLE` |
| **Chat moderation**         | `POST /api/matches/:id/chat` with `{"text": string}`                                                                                                                          | Synchronous evaluation; only `allowed` persists `ChatMessage` + `ModerationResult` + `OutboxEvent('chat')`                         | Abuse detected → `422 MODERATION_REJECTED`; provider timeout/unavailable/invalid response → **fail closed `503 MODERATION_UNAVAILABLE`**                 |
| **Innings summary** (`P2`)  | `WorkItem(kind='innings_summary')` after `Innings` completes                                                                                                                  | Exactly 3 grounded highlights stored in `summaries` keyed by `(innings_id, version)`                                               | Retries asynchronously up to 5 times; no partial/ungrounded highlights                                                                                   |

## 3. Canonical chat moderation policy (`CONFIRMED` 422 / `PROPOSED` fail-closed 503)

| Condition                                                             | HTTP status                            | Error `code`                             | Persistence & WS publish                                                                                      | Rate-limit quota (`5 / 10s`)           |
| --------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **Message allowed**                                                   | `201 Created`                          | —                                        | Persists `ChatMessage` + `ModerationResult('allowed')` + `OutboxEvent('chat')`; broadcasts to room            | Consumes 1 slot                        |
| **Abuse detected** (harassment, hate speech, threats, targeted abuse) | `422 Unprocessable Entity`             | `MODERATION_REJECTED`                    | Zero `ChatMessage` rows; nothing broadcast (`ModerationResult('rejected')` recorded without raw abusive text) | Consumes 1 slot (`PROPOSED`, `DEC-08`) |
| **Provider timeout** (`> 2500 ms` / `3000 ms` budget)                 | `503 Service Unavailable`              | `MODERATION_UNAVAILABLE`                 | **Fail closed**: zero `ChatMessage` rows; nothing broadcast; includes `Retry-After`                           | Does NOT consume quota                 |
| **Provider unavailable** (5xx / network error)                        | `503 Service Unavailable`              | `MODERATION_UNAVAILABLE`                 | **Fail closed**: zero `ChatMessage` rows; nothing broadcast; includes `Retry-After`                           | Does NOT consume quota                 |
| **Invalid / malformed provider response**                             | `503 Service Unavailable`              | `MODERATION_UNAVAILABLE`                 | **Fail closed**: treat unparseable response as unavailable, never as `allowed`                                | Does NOT consume quota                 |
| **Rate limit reached** (`> 5` in `10s`)                               | `429 Too Many Requests`                | `RATE_LIMIT_EXCEEDED`                    | Checked **before** calling provider; zero provider calls, zero DB writes                                      | Already exhausted                      |
| **Duplicate submission** (`Idempotency-Key` present)                  | Cached status (`201` / `422`) or `409` | `IDEMPOTENCY_CONFLICT` (if text differs) | Identical retry returns cached result without re-calling provider or double-publishing                        | Only initial attempt counted           |

**Policy boundary (`CONFIRMED`)**: Ordinary cricket banter, team criticism and harmless disagreement MUST NOT be automatically classified as abuse.

## 4. Provider adapter boundary, timeouts and retries (`PROPOSED`)

- Domain services depend on two narrow TypeScript interfaces (`TextGenerationAdapter` and `ModerationAdapter`), never directly on vendor SDK types (Gemini, Groq, etc.).
- Inputs: `{ correlationId, taskKind, systemPrompt, contextData, userInput, timeoutMs }`.
- Outputs: `{ ok: true, data, provider, model, latencyMs, usage }` or `{ ok: false, category: 'timeout' | 'unavailable' | 'rate_limited' | 'invalid_output' | 'policy_error', retryable }`.
- API keys live exclusively in server-side environment variables and never appear in client bundles, logs or error responses.

| Task                | Mode               | Per-attempt timeout | Total budget / max attempts                                             | Retry & concurrency policy                                                                           |
| ------------------- | ------------------ | ------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Chat moderation** | Synchronous        | `2500 ms`           | `3000 ms` total (at most 1 fast transport retry if `< 1000 ms` elapsed) | Fail closed `503`; never retry `422`                                                                 |
| **Ask the Match**   | Synchronous        | `6000 ms`           | `8000 ms` total                                                         | Deterministic fallback for supported factual queries; else `503 AI_UNAVAILABLE`                      |
| **Ball commentary** | Async (`WorkItem`) | `5000 ms`           | `5` attempts                                                            | Exponential backoff `2^attempts * 1s + jitter` (cap `60s`); bounded worker pool (`max 4` concurrent) |
| **Innings summary** | Async (`WorkItem`) | `8000 ms`           | `5` attempts                                                            | Same backoff; exhausted → `dead_letter`                                                              |

Gnani Evon 3.5 is the configured provider for the current commentary implementation, reusing the existing server-only integration. Vendor/model selection and spend caps remain subject to `DEC-06`; any secondary fallback provider MUST pass the same evaluation fixtures before activation. Commentary generation uses the shared executor timeout and the existing Gnani account failover configuration.

### Commentary batching and delivery

- Default batch size is `AI_COMMENTARY_BATCH_SIZE=4`, clamped to 1–12. The environment variable configures the commentary worker only; local `.env.example` uses a local `ws://localhost:4001/ws` endpoint while production continues to require `wss://`.
- Wickets, hat-trick moments, boundary/six streaks, batter/bowler milestones, innings/match completion, super-over starts, final-over pressure, and large required-rate changes can close a batch early.
- A per-innings locked cursor assigns each committed delivery sequence to one range. Work-item dedupe keys and a unique persisted range prevent repeat generation. Commentary rows, usage, canonical event, outbox row, and work-item completion are committed transactionally.
- Match Centre history loads persisted commentary and pages forward by event sequence after reconnect. The WebSocket message is a live update; the history API recovers any messages missed during disconnect.
- Provider `skip` results write usage but no commentary. Provider failures use bounded retries; scoring and ball broadcast do not wait for the AI worker.
