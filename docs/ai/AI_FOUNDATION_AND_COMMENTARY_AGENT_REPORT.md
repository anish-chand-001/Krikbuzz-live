# AI Foundation & Commentary Agent — Discovery and Implementation Report

**Status:** Implemented and verified against the local development database on 2026-12-24. No production settings or data were changed.

## Discovery

The checkout contains a working Next.js/TypeScript application. The root README is stale: it still describes a documentation-only baseline, while `tasks/plan.md` and the source tree document implemented database, scoring, delivery, outbox, worker, realtime, admin AI Lab, and Gnani integration work.

### Existing modules to reuse

- `src/ai/gnani/{client,account-manager,types}.ts`: one server-side Gnani Evon client, primary/optional fallback account resolution, timeout/retry, usage/request ID parsing, safe diagnostics, and typed provider errors.
- `src/lib/env.ts` and `src/lib/load-env.ts`: centralized environment validation/loading.
- `src/server/services/delivery-service.ts`: committed delivery transaction creates canonical match event, outbox record, and deduplicated `ai_commentary` work item.
- `src/database/repositories/work-item.repo.ts`: PostgreSQL claims using `SKIP LOCKED`, retry/dead-letter and ownership-generation fencing.
- `src/database/schema/community.ts` and existing migration: `ai_commentary`, `ai_usage_records`, and `ai_ask_requests` already exist; do not duplicate them.
- `src/realtime/{connections/room-hub,protocol/messages}.ts` and `outbox-dispatcher.ts`: existing room-scoped event fanout, event contracts and outbox convention.
- `src/app/api/ai/test/route.ts`: existing admin-only controlled live Gnani test route; retain it.
- Existing Vitest suite and `tasks/{plan,todo}.md` provide project test and progress tracking.

### Baseline gaps found before implementation

- The initial baseline had no AI commentary worker, batching evaluator, reusable provider interface/executor, authoritative commentary context builder, or commentary output schema.
- `ai_commentary` currently stores text/provider/model/version/status and event references, but not category, tone, language, prompt version, latency, token counts, or provider account label. `ai_usage_records` stores token counts and status but has no event/idempotency or account-label field. If required metadata cannot fit the current contracts, add a migration file for review only; do not apply it to any database.
- The initial delivery path enqueued one `ai_commentary` job per delivery. Existing scoring transactions and ball events remain untouched; committed deliveries now enqueue cheap evaluators.
- The authoritative AI spec requires concise commentary at most 200 characters, persisted delivery grounding, async retries, and no generated facts outside the delivery/context.
- The existing outbox dispatcher handles scoring, chat, prediction and match status events. Commentary publication can follow its established `commentary.created` event convention without changing ball events or replay sequence semantics.
- The prior Gnani live smoke-test result in `GNANI_API_INTEGRATION_REPORT.md` is historical evidence, not a verification performed in this task.

## Implementation and architecture

### Files added or changed

- Added `src/ai/core/{ai.types,ai.errors,ai.executor}.ts`, `src/ai/providers/gnani-provider.ts`, `src/ai/context/match-context.service.ts`, `src/ai/guardrails/commentary.ts`, and `src/ai/agents/commentary/{agent,prompts,schema}.ts`.
- Added tests for the executor, agent, structured schema, and grounding checks.
- Added `src/jobs/workers/ai-commentary.worker.ts`; the existing worker entry point starts/stops it alongside the simulator. Added `start:ai-commentary` for a separate process.
- Added additive migrations `0003_ai_commentary_batches.sql`, `0004_ai_commentary_usage_latency.sql`, and `0005_ai_commentary_lifecycle_cursor.sql`; applied them only to the confirmed local `krikbuzz_live_dev` database. Existing commentary rows were backfilled with their committed event sequence and innings.
- Added innings batch cursors and a persisted lifecycle scan cursor. The default batch size is four, bounded from one to twelve, and priority triggers flush a batch early.
- Added a `commentary.v1` WebSocket contract and routed `commentary.created` through the existing outbox dispatcher to match subscribers.
- Added persisted commentary history and reconnect pagination to the Match Centre panel. It shows the current insight, earlier history, analyzing, and unavailable states.

### Event flow

Delivery commits continue to persist the delivery, canonical event, outbox row, and deduplicated evaluator in the existing transaction. The evaluator locks the innings cursor, reads ordered persisted deliveries, and queues one range job when the default four-delivery threshold or a priority event is reached. The batch worker uses committed context and Gnani output with schema and grounding checks. Commentary, usage, a canonical event, an outbox row, and work-item completion are transactional. Fenced retries and range uniqueness protect against duplicate work; no provider failure blocks scoring.

### Validation and tests

- Focused unit/schema/component tests: passed, 28 tests across six files. `pnpm type-check`: passed after the final schema and history changes.
- Local E2E: one four-delivery batch completed through Gnani Evon 3.5, persisted with latency and token usage, and the same `commentary.v1` event was received by two authenticated fan WebSocket clients. The tested range was sequence 70–73; provider latency was 2236 ms and recorded usage was 1321 input / 102 output tokens.
- Local database migrations 0003–0005 were applied to `krikbuzz_live_dev` on the localhost-bound development PostgreSQL container only. No production database was used.
- Production CSP in `next.config.js` remains `connect-src 'self' wss: https:`. Local `ws://localhost:*` allowances are in the development-only branch.
- `pnpm test`: passed, 30 files and 289 tests. `pnpm type-check`: passed. `pnpm build`: passed; Next generated all static pages and completed build traces.
- The deterministic local database E2E passed on the same isolated DB. It verified a four-delivery range, urgent wicket flush, range uniqueness, usage persistence, duplicate delivery idempotency, simulated provider retry, and matching commentary events at two authenticated fan clients.
- A live Gnani Evon 3.5 batch completed for range 70–73: 2236 ms, 1321 input tokens and 102 output tokens. Three earlier responses for that same queued range failed output validation before the final valid response; no further provider calls were made after success. Both authenticated fan clients received the same persisted commentary event.
- The component tests cover empty, populated-history, and exhausted-provider states. The focused local Playwright test passed at 375px and 1366px using system Chrome. No production browser acceptance test was run.
- During local Playwright startup, Next dev logged a non-fatal missing `.next/server/vendor-chunks/lib/worker.js` error; the browser assertions passed. The production build had passed before the dev run.

## Remaining work and limitations

- The current grounded evaluator checks schema, player names, numerical claims, boundaries/sixes, and wicket claims. It does not establish a broad language/tone quality benchmark.
- No deterministic fallback text is emitted; provider or validation failures follow the existing bounded retry/dead-letter behavior.
