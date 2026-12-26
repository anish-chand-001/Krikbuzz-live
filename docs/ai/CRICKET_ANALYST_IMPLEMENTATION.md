# AI Cricket Analyst Agent — Implementation Specification

**Date:** 2026-12-26  
**Module:** `src/ai/agents/cricket-analyst/`, `src/jobs/workers/ai-analyst.worker.ts`, `src/app/api/matches/[id]/analysis/route.ts`, `src/components/match/ai/analyst/AiAnalystPanel.tsx`

## 1. Architecture & Grounding Boundary

The AI Cricket Analyst consumes authoritative read-only snapshots from `getMatchIntelligenceSnapshot()` (`contextVersion: '2.0'`) and combines:
1. **Deterministic baseline analysis** (`buildDeterministicAnalysis`): batting, bowling, partnerships, team comparison, player comparison (with full-innings head-to-head), momentum signals (legal-ball windows), milestones (50s, 100s, 3-fers, 5-fers, team totals), and multi-innings summaries (`inningsNumber` selector).
2. **Gnani Evon synthesis** (`evon-v3.5`, `reasoningEffort: 'none'`, `responseFormat: 'json_object'`), validated strictly via Zod (`analystLlmOutputSchema`) and numeric/leak grounding (`validateAnalystGrounding`).
3. **Graceful verified fallback**: on timeout, quota, auth, circuit-breaker open, or grounding failure, persists `provider: 'deterministic'`, `model: 'cricket-engine-v1'`, `metadata.fallbackUsed: true`, `metadata.intendedProvider: 'gnani'`.

## 2. Deduplication, Stale Tracking & Background Worker

- **State-hash deduplication:** `UNIQUE(match_id, cycle_id, analysis_type, state_hash)` prevents redundant Gnani calls when the match state is unchanged. `force: true` safely updates the existing row via `onConflictDoUpdate` instead of wasting provider credits and discarding the result.
- **Stale marking:** When a newer analysis commits for `(matchId, cycleId, analysisType)`, previous active rows are atomically marked `is_stale = 1` with `superseded_by_id = newId`. `GET /api/matches/[id]/analysis` reports `latestIsOutdated` whenever `latest.snapshotSequence < currentSeq`.
- **Background worker (`AiAnalystWorker`):** Claims leased, fenced `work_items` (`analyst_generate`, `analyst_evaluate`) via `FOR UPDATE SKIP LOCKED`, with per-match cooldown (`25s`), exponential backoff + jitter, dead-letter handling (`maxAttempts: 4`), and clean SIGINT/SIGTERM shutdown. Integrated into `src/jobs/workers/main.ts` alongside `SimulatorWorker` and `AiCommentaryWorker` (toggleable via `AI_ANALYST_WORKER_ENABLED=false`).
- **Realtime:** Publishes `analyst.insight.created` / `analyst.insight.updated` / `analyst.insight.stale` atomically via `match_events` + `outbox_events` → `OutboxDispatcher` → `RoomHub` (`analyst.insight.v1`) → `useMatchStream`.

## 3. API Contracts

- `GET /api/matches/[id]/analysis?type=<mode>&limit=<1..50>&innings=<1..4>`: Public read-only (rate-limited `ai_analysis_read`: 60/min/IP). Returns `latest`, `history`, `preview`, `latestIsOutdated`, `inningsOverview`, `teamComparison`, `momentumSignals`, `battingHighlights`, `bowlingHighlights`, and `players`. Never calls Gnani.
- `POST /api/matches/[id]/analysis`: Authenticated, CSRF-checked, rate-limited (`ai_analyst`: 12/min/user). Strict Zod schema supporting `live_analysis`, `player_comparison`, `team_comparison`, `momentum`, `match_summary`, `innings_summary`, `post_match`, optional `inningsNumber`, `playerIds`, `trigger`, and `force`.

## 4. UI Capabilities (`AiAnalystPanel.tsx`)

- Mode switcher (Live Analysis, Momentum, Teams, Players, Summary).
- Interactive Innings Overview cards allowing inspection of Innings 1 during Innings 2.
- Batting & bowling highlight tables with `tabular-nums` and accessible captions.
- Observed fact vs interpretation badges on every insight card.
- Stale-snapshot indicator comparing analysis `snapshotSequence` to live WebSocket `seq`.
- Automatic refresh triggered by incoming `analyst.insight.v1` WebSocket events.
