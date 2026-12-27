# Krikbuzz Live — Redis AI Cost Optimization & Execution Gate

## Centralized AI Execution Gate (`src/server/ai/ai-execution-gate.ts`)

Every automated background AI path now checks `checkAutomatedAiExecutionAllowed({ matchId, cycleId })` against **authoritative PostgreSQL** before calling Gnani:

- **Demo Mode OFF (`is_demo = true`, no `running` `demo_sessions` row matching `cycleId`):**
  - `AiCommentaryWorker` skips generation and completes the work item (`ai.commentary.batches.skipped_gate`). **Zero Gnani calls.**
  - `AiAnalystWorker` skips both trigger enqueueing and generation (`ai.analyst.jobs.skipped_gate`). **Zero Gnani calls.**
- **Stale Cycle (`matches.current_cycle_id !== cycleId`):** Blocked with `reason: 'stale_cycle'`. **Zero Gnani calls.**
- **Demo Mode ON (`is_demo = true`, matching `running` `demo_sessions` row):** Allowed subject to batching, cooldown, and concurrency permits.
- **Explicit User Requests (`Ask the Match`, `Voice STT/TTS`):** Allowed under per-user/IP rate limits and distributed concurrency permits.

## Distributed Provider Concurrency Limits

Atomic Lua sorted-set lease semaphores protect Gnani quotas across multiple Next.js and worker instances:
- `AI_CONCURRENCY_LLM` (default `4`, `15s` lease) — protects Commentary, Analyst, and Ask Match LLM calls.
- `AI_CONCURRENCY_STT` (default `2`, `25s` lease) — protects Prisma v3.0 STT calls.
- `AI_CONCURRENCY_TTS` (default `2`, `25s` lease) — protects Timbre v3.0 TTS calls.

Abandoned permits from crashed processes auto-expire via `ZREMRANGEBYSCORE` on their `expiresAtMs` score.

## Deterministic L2 Context Caching

`cricket-intelligence.service.ts` caches deterministic match snapshots in Redis keyed by `(matchUuid, cycleId, lastSeq, contextVersion)` (`15s` live / `300s` completed), reducing repeated multi-join PG reads across Ask Match, Analyst, and Voice without risking stale cricket facts or cross-session leakage.
