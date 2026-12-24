# Backend specification

This specification defines domain service responsibilities, prediction rules, leaderboard ranking and chat domain rules. Scoring rules and the canonical delivery model live in [cricket engine and simulator](CRICKET_ENGINE_AND_SIMULATOR.md). HTTP contracts live in [API specification](API_SPECIFICATION.md).

## Service responsibilities

| Domain service      | Owned data / authority                                          | Transaction boundary                                                                  | Delegated authority                                                             |
| ------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Match registry      | Match metadata, `MatchCycle`, `Innings`, participants           | Read/write `Match` & `MatchCycle`                                                     | —                                                                               |
| Delivery service    | Canonical delivery persistence, `MatchSnapshot` & `OutboxEvent` | Serialized `MatchSnapshot` lock (`SELECT ... FOR UPDATE`)                             | Pure calculation delegated to [cricket engine](CRICKET_ENGINE_AND_SIMULATOR.md) |
| Prediction service  | Over eligibility check, `Prediction` creation & settlement      | Shares `MatchSnapshot` lock for submission; atomic settlement per `(inningsId, over)` | Over totals read from committed deliveries                                      |
| Leaderboard service | Ranked match totals per `MatchCycle`                            | Read-committed aggregation over `Prediction` (`status = 'settled'`)                   | —                                                                               |
| Chat service        | Rate-limit check, moderation gate, `ChatMessage` persistence    | Persist only after moderation allows; enqueue `OutboxEvent` in same TX                | Moderation delegated to [AI system](../ai/AI_SYSTEM_SPECIFICATION.md)           |
| AI service          | Grounded Ask answers, async commentary & summaries              | Immutable snapshot read at `lastSeq`; work items in DB                                | Grounding & failure policy in [AI system](../ai/AI_SYSTEM_SPECIFICATION.md)     |

## Match registry

- Supported `Match.status` values: `scheduled`, `live`, `innings_break`, `completed`, `abandoned`, `interrupted`.
- Match discovery (`GET /api/matches`) returns active matches including the fixed public demo match (`id: "demo"`), its current `cycleId`, `cycleNumber`, `streamEpoch`, `lastSeq`, teams, format (`"T20"`), `status`, `currentInnings`, and current scoreboard summary.
- An interrupted match does NOT automatically transition to `completed`.

## Predictions (F-01, F-06, F-07)

- **Scope**: Predictions are strictly scoped to `(userId, inningsId, over)` where `inningsId` belongs to a specific `MatchCycle`. Predictions from cycle `N` never leak into or block cycle `N+1`.
- **Eligibility**:
  - Target `innings` must exist in the active `MatchCycle` and have `status` in `('scheduled', 'live')` (`innings` not yet completed).
  - Target `over` must be `>= 1` and `<= formatOvers` (20 for T20).
  - Over must NOT have started yet: no `Delivery` row may exist for `(inningsId, over)` (i.e. `over > currentInningsOver` when current over has >= 1 delivery, or `over >= 1` before the first ball of the innings).
  - Submission shares the `MatchSnapshot` `FOR UPDATE` row lock with `DeliveryService` so a race at ball 1 of `over` is strictly serialized.
- **Buckets & scoring (`CONFIRMED`)**:
  - Allowed buckets: `"0-5"`, `"6-10"`, `"11+"`.
  - Exact bucket: `10` points.
  - Adjacent bucket (`"0-5"` ↔ `"6-10"`, `"6-10"` ↔ `"11+"`): `3` points.
  - Opposite ends (`"0-5"` ↔ `"11+"`): `0` points.
- **Over total for settlement**: Sum of `delivery.totalRuns` (batter runs + all extras, including wides, no-balls, byes, leg-byes and penalties) for all committed deliveries in `(inningsId, over)`.
- **Incomplete / abandoned over policy (`DEC-02`, `PROPOSED`)**: If an innings ends early (all out, target chased, or match abandoned) before an over completes `6` legal balls, all `pending` predictions for that partial over and any unstarted subsequent overs are marked `status = 'cancelled'` (`actualRuns = null`, `actualBucket = null`, `points = null`). Cancelled predictions award `0` points and are excluded from accuracy denominators. See [open decisions](../planning/OPEN_DECISIONS_AND_RISKS.md).
- **Prediction accuracy formula (`RECOMMENDED`)**: `exactCount / settledCount` (`0` or `null` when `settledCount === 0`), excluding `pending` and `cancelled` predictions.

### Settlement example

An over containing deliveries `4`, `1`, a wide worth `1`, `0`, `2`, `0`, `0` has `6` legal deliveries (`7` total deliveries) and `8` total runs (`4 + 1 + 1 + 0 + 2 + 0 + 0`). Its actual bucket is `"6-10"`. Predictions of `"6-10"`, `"0-5"`, and `"11+"` receive `10`, `3`, and `3` points respectively.

## Leaderboard (`DEC-03`, `PROPOSED`)

- Aggregates `Prediction` records with `status = 'settled'` for the requested match's active `MatchCycle` (with optional `cycleId` query parameter proposed for historical cycles).
- **Ranking & tie-breaking (`PROPOSED`)**:
  1. `points` descending (`SUM(points)`).
  2. `exactCount` descending (`COUNT(*) FILTER (WHERE points = 10)`).
  3. `userId` ascending (deterministic tie-breaker for display order).
  - **Rank numbering (`PROPOSED`)**: Sequential 1-based ranks (`1, 2, 3...`) under the above deterministic tie-breaker (alternative: dense/competition shared rank `1, 1, 3` — awaiting product approval in DEC-03).
- Users with zero settled predictions are omitted (empty array `[]` when no predictions have settled yet).
- Refreshed via read query or rebuildable projection after settlement commits; never updated by blind `points += X` increments that could double-count on retry.

## Chat

- Scoped to `matchId` (persistent across the match room, with `cycleId` recorded optionally as metadata).
- Validation: non-empty trimmed text, length `1..500` characters (`PROPOSED` max length).
- Rate limit (`CONFIRMED`): maximum **5 submissions per authenticated user per 10 seconds** per match (`DEC-08` `PROPOSED`: rejected `422` moderation attempts count toward the 5/10s quota; `503` moderation provider outages do NOT consume quota).
- Moderation (`CONFIRMED` 422 rule, `PROPOSED` fail-closed outage): Moderation runs synchronously before DB insert. Violations return HTTP `422` (`MODERATION_REJECTED`); provider timeout/outage returns HTTP `503` (`MODERATION_UNAVAILABLE`) and persists nothing.

## Background processing (`DEC-04`, `RECOMMENDED`)

- Use PostgreSQL `OutboxEvent` and `WorkItem` tables committed inside the same transaction as authoritative state changes.
- Deduplicate jobs with `UNIQUE (kind, sourceId, version)`.
- Workers claim jobs atomically using `FOR UPDATE SKIP LOCKED` with a bounded lease (`leaseUntil`) and retry transient errors with bounded exponential backoff + jitter.

## Error handling

Services throw typed domain errors (`VALIDATION_ERROR`, `NOT_FOUND`, `OVER_CLOSED`, `DUPLICATE_PREDICTION`, `INVALID_CURSOR`, `CURSOR_EXPIRED`, `MODERATION_REJECTED`, `MODERATION_UNAVAILABLE`, `RATE_LIMIT_EXCEEDED`, `FORBIDDEN`, `CONFLICT`, `DEPENDENCY_UNAVAILABLE`). The HTTP boundary maps these deterministically using the envelope defined in [API specification](API_SPECIFICATION.md).
