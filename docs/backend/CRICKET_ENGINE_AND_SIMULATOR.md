# Cricket engine and simulator

This document is the authoritative specification for cricket scoring semantics, the canonical delivery representation, rule scope, deterministic fixtures and demo simulator lifecycle.

## 1. Match, cycle, stream epoch and sequence model (F-01)

### Entity hierarchy

```text
Match (1) ──▶ (*) MatchCycle (1) ──▶ (*) Innings (1) ──▶ (*) Delivery
```

- **Public demo match ID (`CONFIRMED`)**: `Match.id = "demo"`. This identifier never changes across demo resets or cycles.
- **MatchCycle (`PROPOSED`)**: Each full playthrough of a match (or demo run) creates a `MatchCycle` row identified by `cycleId` (UUID) and `cycleNumber` (`1, 2, 3, ...`, unique per `(matchId, cycleNumber)`). All `Innings`, `Delivery`, `Prediction` and `Summary` records belong to exactly one `cycleId`.
- **StreamEpoch (`PROPOSED`)**: `streamEpoch` is a monotonically increasing integer (`>= 1`) stored on `MatchSnapshot` and `SimulatorState`. Under normal cycle transitions, `streamEpoch` stays constant. It increments ONLY if persisted history is administratively truncated or restored to a non-contiguous baseline, forcing connected clients to discard cached state and reload a full snapshot.
- **Sequence ownership (`PROPOSED`)**: Delivery sequence numbers (`seq`, `bigint >= 1`, `0` = no deliveries) are allocated exclusively inside the PostgreSQL delivery commit transaction under a row lock (`SELECT ... FOR UPDATE`) on `MatchSnapshot` for `matchId`, using `lastSeq + 1`. Database `SERIAL`/`SEQUENCE` objects must NOT be used because transaction rollbacks would leave sequence gaps.

### Sequence scope evaluation (DEC-01)

| Criterion                                                        | Option A: Cycle-scoped `seq` (resets to 1 per cycle)                                                                                                       | Option B: Match-global monotonic `seq` across cycles (`PROPOSED`)                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Mandatory `/ws?matchId=demo&since=<seq>` compatibility           | Breaks across cycle boundaries: a client at cycle 1 `seq=240` reconnecting during cycle 2 `seq=5` triggers false future-cursor errors or misses balls 1–5. | Fully compatible without changing URL or query parameters.                                                                    |
| Mandatory `GET /api/matches/:id/balls?since=<seq>` compatibility | Ambiguous if caller does not pass `cycleId`; cannot safely return cross-cycle events.                                                                      | Returns every retained ball `seq > since` in order; additive `cycleId`/`cycleNumber` fields mark cycle boundaries.            |
| Duplicate suppression                                            | Requires `(matchId, cycleId, seq)` on client and server.                                                                                                   | `(matchId, seq)` uniquely identifies every delivery forever within `streamEpoch`.                                             |
| Retention / pruning                                              | Dropping an old cycle deletes `1..N` cleanly.                                                                                                              | Requires tracking `oldestRetainedSeq` on `MatchSnapshot` and returning `CURSOR_EXPIRED` when `since < oldestRetainedSeq - 1`. |

**Recommendation (`PROPOSED`)**: Adopt **Option B (match-global monotonic `seq` per `matchId` across cycles)** paired with `cycleId`, `cycleNumber`, `streamEpoch`, and `oldestRetainedSeq`. See [open decisions](../planning/OPEN_DECISIONS_AND_RISKS.md) (DEC-01).

### Cycle, restart and cursor behaviours

1. **Simulator restart**: Worker reads `SimulatorState` and `MatchSnapshot`, increments `ownershipGeneration` on lease acquisition, and resumes generating deliveries for the active `cycleId` starting at `lastSeq + 1`. It does NOT start a new cycle or reset `seq`.
2. **Demo match new cycle**: When the active cycle reaches `completed` (or `abandoned`), the simulator marks `MatchCycle.status = 'completed'`, waits a configurable inter-cycle cool-down (`PROPOSED`: 15 seconds), inserts `MatchCycle` (`cycleNumber + 1`), inserts Innings 1 of the new cycle, updates `MatchSnapshot.activeCycleId` and `cycleNumber` (keeping `lastSeq` unchanged until the first delivery of the new cycle commits at `lastSeq + 1`), and enqueues an outbox `cycle_started` notification.
3. **Old-cycle cursor on reconnect**:
   - If `since >= oldestRetainedSeq - 1` and `since <= lastSeq`: Server replays all deliveries with `seq > since` in ascending `seq` order, including any cycle-boundary deliveries. Each delivery carries `cycleId` and `cycleNumber`; when `cycleNumber` increments on a replayed or live ball, the client resets its displayed innings/scorecard to the new cycle while keeping `lastAppliedSeq = seq`.
   - If `since < oldestRetainedSeq - 1`: History has been pruned past retention. Server rejects replay with `CURSOR_EXPIRED` (REST `409`, WebSocket close `4008`) instructing the client to fetch the current snapshot.
   - If `since > lastSeq` (or negative/non-integer): Server rejects with `INVALID_CURSOR` (REST `400`, WebSocket close `4002`).
4. **Additive contract compatibility**: Mandatory `/api/matches/:id/balls?since=<seq>` and `/ws?matchId=<id>&since=<seq>` retain their exact query parameters and required fields; `cycleId`, `cycleNumber`, and `streamEpoch` are additive fields on the delivery and snapshot representations.

---

## 2. Canonical delivery and extras model (F-02)

This exact representation is shared identically across PostgreSQL serialization, the pure cricket engine, REST API (`/api/matches/:id/balls`), WebSocket (`type: "ball"`), AI commentary inputs, scorecard calculations, historical replay, and test fixtures. No simplified `extraType`/`extraRuns` variant is permitted anywhere.

### Canonical JSON structure (`PROPOSED`)

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440106",
  "matchId": "demo",
  "cycleId": "550e8400-e29b-41d4-a716-446655440001",
  "cycleNumber": 1,
  "streamEpoch": 1,
  "innings": 1,
  "seq": 106,
  "over": 4,
  "position": 2,
  "legalBallInOver": 2,
  "batterId": "player-ind-1",
  "nonStrikerId": "player-ind-2",
  "bowlerId": "player-aus-7",
  "batterRuns": 4,
  "extras": {
    "wides": 0,
    "noBalls": 0,
    "byes": 0,
    "legByes": 0,
    "penalty": 0,
    "total": 0
  },
  "totalRuns": 4,
  "bowlerConcededRuns": 4,
  "legal": true,
  "isFreeHit": false,
  "wicket": null,
  "occurredAt": "2026-12-22T00:10:00.000Z"
}
```

When a dismissal occurs, `wicket` is non-null:

```json
{
  "dismissalType": "caught",
  "dismissedPlayerId": "player-ind-1",
  "fielderId": "player-aus-4",
  "bowlerCredited": true
}
```

### Field definitions, nullability and validation rules

| Field                      | Type            | Nullable | Validation / invariant                                                                                                                     |
| -------------------------- | --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ----- | --------- | ------------------------------------- | ----------- |
| `id`                       | UUID string     | No       | Internal persistent delivery primary key.                                                                                                  |
| `matchId`                  | string          | No       | Public match ID (e.g. `"demo"`).                                                                                                           |
| `cycleId`                  | UUID string     | No       | Owning `MatchCycle.id`.                                                                                                                    |
| `cycleNumber`              | integer         | No       | `>= 1`; identifies cycle for display resets.                                                                                               |
| `streamEpoch`              | integer         | No       | `>= 1`; identifies retention/stream epoch.                                                                                                 |
| `innings`                  | integer         | No       | `1` or `2` in V1.                                                                                                                          |
| `seq`                      | integer (int64) | No       | `>= 1`; strictly contiguous and unique per `(matchId, seq)`.                                                                               |
| `over`                     | integer         | No       | `>= 1` (1-indexed over number, matching PRD `{"innings":1,"over":5,"bucket":"6-10"}`).                                                     |
| `position`                 | integer         | No       | `>= 1` (1-indexed delivery sequence within `(cycleId, innings, over)` across both legal and illegal deliveries).                           |
| `legalBallInOver`          | integer         | No       | `0..6`; completed legal balls in `over` _after_ this delivery (`1..6` when `legal=true`, unchanged prior count `0..5` when `legal=false`). |
| `batterId`                 | string          | No       | Striker ID; must be in batting team's active pair and not dismissed.                                                                       |
| `nonStrikerId`             | string          | No       | Non-striker ID; `nonStrikerId !== batterId`; must not be dismissed.                                                                        |
| `bowlerId`                 | string          | No       | Bowling team player ID; `bowlerId !== batterId` and `!== nonStrikerId`.                                                                    |
| `batterRuns`               | integer         | No       | `>= 0` (V1 max 6 per ball unless overrun; `>= 0`).                                                                                         |
| `extras`                   | object          | No       | Always present with all six integer keys (`wides`, `noBalls`, `byes`, `legByes`, `penalty`, `total`), each `>= 0`.                         |
| `extras.total`             | integer         | No       | Must equal `wides + noBalls + byes + legByes + penalty`.                                                                                   |
| `totalRuns`                | integer         | No       | Must equal `batterRuns + extras.total`.                                                                                                    |
| `bowlerConcededRuns`       | integer         | No       | Must equal `batterRuns + extras.wides + extras.noBalls` (byes, leg-byes and penalty runs are never charged to the bowler).                 |
| `legal`                    | boolean         | No       | `false` when `extras.wides > 0` or `extras.noBalls > 0` or standalone administrative penalty; `true` otherwise.                            |
| `isFreeHit`                | boolean         | No       | `true` if this delivery is a free hit (immediately following a `noBalls > 0` delivery in the same innings).                                |
| `wicket`                   | object \| null  | Yes      | `null` when no wicket fell; otherwise `{ dismissalType, dismissedPlayerId, fielderId, bowlerCredited }`.                                   |
| `wicket.dismissalType`     | enum            | N/A      | V1 values: `"bowled"                                                                                                                       | "caught" | "lbw" | "stumped" | "hit_wicket"                          | "run_out"`. |
| `wicket.dismissedPlayerId` | string          | N/A      | Must equal `batterId` or `nonStrikerId`. Only `"run_out"` may equal `nonStrikerId`.                                                        |
| `wicket.fielderId`         | string \| null  | Yes      | Required (non-null) for `"caught"`, `"stumped"`, `"run_out"`; MUST be `null` for `"bowled"`, `"lbw"`, `"hit_wicket"`.                      |
| `wicket.bowlerCredited`    | boolean         | N/A      | `true` for `"bowled"                                                                                                                       | "caught" | "lbw" | "stumped" | "hit_wicket"`; `false`for`"run_out"`. |
| `occurredAt`               | ISO 8601 string | No       | Timezone-aware UTC timestamp (`Z` or explicit offset).                                                                                     |

### Mutual-exclusion validation rules for extras & dismissals

1. **Wides and no-balls are mutually exclusive**: `!(extras.wides > 0 && extras.noBalls > 0)`. (No-ball takes precedence under Law 21.13).
2. **Wide rules**: If `extras.wides > 0`: `batterRuns === 0`, `extras.byes === 0`, `extras.legByes === 0`, `legal === false`. Any additional runs completed on a wide are recorded inside `extras.wides` (`>= 1`).
3. **No-ball rules**: If `extras.noBalls > 0`: `extras.noBalls === 1`, `legal === false`, and `batterRuns` and `(extras.byes + extras.legByes)` cannot both be `> 0`.
4. **Byes and leg-byes are mutually exclusive**: `!(extras.byes > 0 && extras.legByes > 0)`.
5. **Bat runs exclude byes/leg-byes**: If `extras.byes > 0 || extras.legByes > 0`, `batterRuns === 0` and `extras.wides === 0`.
6. **Penalty runs**: `extras.penalty` (`0` or `5` in V1) may appear either on a normal delivery (e.g. ball strikes fielder's helmet: `legal` follows `wides`/`noBalls`) or as a standalone administrative penalty (`batterRuns === 0 && extras.wides === 0 && extras.noBalls === 0 && extras.byes === 0 && extras.legByes === 0 && wicket === null && legal === false`).
7. **Dismissal compatibility**:
   - On `extras.wides > 0`: only `"stumped"`, `"run_out"`, `"hit_wicket"` are permitted.
   - On `extras.noBalls > 0` or `isFreeHit === true`: ONLY `"run_out"` is permitted.

### Authoritative calculation rules

- **Team total**: `sum(delivery.totalRuns)` for the innings.
- **Extras total**: `sum(delivery.extras.total)`; breakdown sums `wides`, `noBalls`, `byes`, `legByes`, `penalty` independently.
- **Batter runs**: `sum(delivery.batterRuns)` where `delivery.batterId === playerId`.
- **Batter balls faced**: count of deliveries where `delivery.batterId === playerId` AND `delivery.extras.wides === 0` AND NOT standalone administrative penalty (`!(extras.penalty > 0 && !legal && extras.noBalls === 0)`). Note: **No-balls count as a ball faced by the batter; wides do NOT.**
- **Batter boundaries**: `fours = count(batterRuns === 4)`, `sixes = count(batterRuns === 6)`.
- **Batter strike rate**: `(batterRuns * 100) / ballsFaced` (exposed as `null` / `"unavailable"` when `ballsFaced === 0`).
- **Bowler legal balls**: `count(legal === true)` where `delivery.bowlerId === playerId`.
- **Bowler conceded runs**: `sum(delivery.bowlerConcededRuns)` where `delivery.bowlerId === playerId`.
- **Bowler wickets**: `count(wicket !== null && wicket.bowlerCredited === true)` where `delivery.bowlerId === playerId`.
- **Bowler economy**: `(bowlerConcededRuns * 6) / bowlerLegalBalls` (`null` / `"unavailable"` when `bowlerLegalBalls === 0`).
- **Maiden over**: A completed over (`6` legal balls bowled by the same bowler) where `sum(bowlerConcededRuns) === 0`. (Byes, leg-byes and penalty runs do not spoil a maiden; wides and no-balls do).
- **Overs display**: Given `totalLegalBalls`, `completedOvers = Math.floor(totalLegalBalls / 6)`, `balls = totalLegalBalls % 6`, display string `"${completedOvers}.${balls}"` (e.g. 26 legal balls = `"4.2"`).
- **Current run rate (CRR)**: `(teamRuns * 6) / totalLegalBalls` (`null` / `"unavailable"` when `totalLegalBalls === 0`).
- **Required run rate (RRR)** (2nd innings only): `((target - teamRuns) * 6) / remainingLegalBalls` (`null` when `innings !== 2`, `target` reached, or `remainingLegalBalls === 0`).
- **Over runs (for Prediction settlement)**: `sum(delivery.totalRuns)` across all deliveries belonging to `(inningsId, over)`, including all extras and illegal deliveries.

### Canonical delivery examples (11 required scenarios)

Each example below starts from a fresh over state (`Team: 0/0`, `Over 1`, `0.0 overs`, `Batter: 0 (0)`, `Bowler: 0.0-0-0-0`, `Extras: 0`):

| #   | Scenario                                                                | `batterRuns` | `extras` (`w,nb,b,lb,p \| total`) | `legal` | `wicket`                                         | Team total Δ | Batter Δ (R/B)             | Extras Δ     | Bowler Δ (O-R-W) | Legal balls Δ | Over display | Wickets Δ |
| --- | ----------------------------------------------------------------------- | ------------ | --------------------------------- | ------- | ------------------------------------------------ | ------------ | -------------------------- | ------------ | ---------------- | ------------- | ------------ | --------- |
| 1   | Dot ball                                                                | 0            | `0,0,0,0,0 \| 0`                  | `true`  | `null`                                           | +0 (`0/0`)   | +0 / +1b                   | +0           | +1b, +0r, +0w    | +1            | `0.1`        | +0        |
| 2   | Four                                                                    | 4            | `0,0,0,0,0 \| 0`                  | `true`  | `null`                                           | +4 (`4/0`)   | +4 / +1b (1×4)             | +0           | +1b, +4r, +0w    | +1            | `0.1`        | +0        |
| 3   | Six                                                                     | 6            | `0,0,0,0,0 \| 0`                  | `true`  | `null`                                           | +6 (`6/0`)   | +6 / +1b (1×6)             | +0           | +1b, +6r, +0w    | +1            | `0.1`        | +0        |
| 4   | Wide                                                                    | 0            | `1,0,0,0,0 \| 1`                  | `false` | `null`                                           | +1 (`1/0`)   | +0 / +0b                   | +1 (1w)      | +0b, +1r, +0w    | +0            | `0.0`        | +0        |
| 5   | No-ball + 4 bat runs                                                    | 4            | `0,1,0,0,0 \| 1`                  | `false` | `null`                                           | +5 (`5/0`)   | +4 / +1b (1×4)             | +1 (1nb)     | +0b, +5r, +0w    | +0            | `0.0`        | +0        |
| 6   | Bye (2 byes)                                                            | 0            | `0,0,2,0,0 \| 2`                  | `true`  | `null`                                           | +2 (`2/0`)   | +0 / +1b                   | +2 (2b)      | +1b, +0r, +0w    | +1            | `0.1`        | +0        |
| 7   | Leg-bye (1 leg-bye)                                                     | 0            | `0,0,0,1,0 \| 1`                  | `true`  | `null`                                           | +1 (`1/0`)   | +0 / +1b                   | +1 (1lb)     | +1b, +0r, +0w    | +1            | `0.1`        | +0        |
| 8   | Wicket on legal ball (caught)                                           | 0            | `0,0,0,0,0 \| 0`                  | `true`  | `caught` (striker, `bowlerCredited: true`)       | +0 (`0/1`)   | +0 / +1b (out)             | +0           | +1b, +0r, +1w    | +1            | `0.1`        | +1        |
| 9   | Run-out on non-legal ball (wide + 1 run completed, non-striker run out) | 0            | `2,0,0,0,0 \| 2`                  | `false` | `run_out` (non-striker, `bowlerCredited: false`) | +2 (`2/1`)   | +0 / +0b (non-striker out) | +2 (2w)      | +0b, +2r, +0w    | +0            | `0.0`        | +1        |
| 10  | Combined extras (no-ball + 2 byes)                                      | 0            | `0,1,2,0,0 \| 3`                  | `false` | `null`                                           | +3 (`3/0`)   | +0 / +1b                   | +3 (1nb, 2b) | +0b, +1r, +0w    | +0            | `0.0`        | +0        |
| 11  | Penalty runs (5 administrative penalty runs)                            | 0            | `0,0,0,0,5 \| 5`                  | `false` | `null`                                           | +5 (`5/0`)   | +0 / +0b                   | +5 (5p)      | +0b, +0r, +0w    | +0            | `0.0`        | +0        |

_(Note: For Example 11, an on-ball helmet penalty — e.g. 2 bat runs + 5 penalty — has `legal: true`, `batterRuns: 2`, `extras.penalty: 5`, `totalRuns: 7`, `bowlerConcededRuns: 2`, `legalBalls: +1`, `over: 0.1`.)_

---

## 3. Cricket rule completeness and scope (F-05)

**Primary format (`PROPOSED` pending cricket-owner sign-off)**: **T20** (20 overs per innings, 6 legal balls per over, 11 players per squad / 10 wickets per innings, max 4 overs per bowler; configurable demo simulator speed >= 1 delivery per 3s). The engine is NOT claimed to implement full MCC Laws of Cricket for Test/ODI/multi-day formats; unsupported rules are explicitly bounded below.

### Rule classification and impact matrix

| Rule / feature                                                                       | Status           | Score Δ                                                                       | Legal balls Δ                                                    | Batter stats                             | Bowler stats                                                                                            | Strike                                                                                                                                                                     | Wickets                                 | Over completion                                                                                                      |
| ------------------------------------------------------------------------------------ | ---------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Legal delivery (dot / 1–6 bat runs)**                                              | **Mandatory V1** | `+batterRuns`                                                                 | `+1`                                                             | `+runs`, `+1` ball, `4s`/`6s`            | `+1` legal ball, `+runs`                                                                                | Odd `batterRuns` swaps ends                                                                                                                                                | `0`                                     | Completes at `6` legal balls                                                                                         |
| **Wides (`wides >= 1`)**                                                             | **Mandatory V1** | `+wides`                                                                      | `0`                                                              | `+0` runs, `+0` balls                    | `+0` legal balls, `+wides`                                                                              | Even (`wides - 1`) keeps; odd (`wides - 1`) swaps ends (e.g. 1w keeps, 2w swaps)                                                                                           | `0` (unless stumped/run-out/hit-wicket) | Never completes over                                                                                                 |
| **No-balls (`noBalls = 1`)**                                                         | **Mandatory V1** | `+1 + batterRuns` (or `+byes`/`+legByes`)                                     | `0`                                                              | `+batterRuns`, `+1` ball faced           | `+0` legal balls, `+1 + batterRuns` (excludes byes/leg-byes)                                            | Odd `(batterRuns + byes + legByes)` swaps ends                                                                                                                             | `0` (unless run-out)                    | Never completes over; next ball has `isFreeHit = true`                                                               |
| **Byes & leg-byes**                                                                  | **Mandatory V1** | `+byes` or `+legByes`                                                         | `+1`                                                             | `+0` runs, `+1` ball faced               | `+1` legal ball, `+0` runs                                                                              | Odd `(byes + legByes)` swaps ends                                                                                                                                          | `0`                                     | Completes at `6` legal balls                                                                                         |
| **Free hit** (after no-ball)                                                         | **Mandatory V1** | Per delivery                                                                  | Per delivery (`isFreeHit` persists if delivery is wide/no-ball!) | Per delivery                             | Per delivery                                                                                            | Per delivery                                                                                                                                                               | Only `run_out` allowed                  | Per delivery; `isFreeHit` clears after a legal delivery                                                              |
| **Penalty runs (`5` runs)**                                                          | **Mandatory V1** | `+5 + any ball runs`                                                          | `+1` if on-ball; `0` if standalone                               | Per on-ball bat runs (`0` if standalone) | `+0` conceded for penalty                                                                               | Per on-ball runs (`0` change if standalone)                                                                                                                                | `0`                                     | Standalone does not advance over                                                                                     |
| **Strike rotation (mid-over & end-of-over)**                                         | **Mandatory V1** | —                                                                             | —                                                                | —                                        | —                                                                                                       | Odd runs ran (`batterRuns + byes + legByes + (wides > 0 ? wides - 1 : 0)`) swap; then at `legalBallInOver === 6` swap again                                                | —                                       | End-of-over swap applies _after_ run swap                                                                            |
| **Bowler-credited dismissals** (`bowled`, `caught`, `lbw`, `stumped`, `hit_wicket`)  | **Mandatory V1** | Per delivery (`0` bat runs on `bowled`/`caught`/`lbw`/`stumped`/`hit_wicket`) | `+1` (except `stumped`/`hit_wicket` on wide: `0`)                | Dismissed; `+1` ball (except on wide)    | `+1` wicket (`bowlerCredited=true`)                                                                     | Incoming batter takes striker's end (modern ICC rule; over-end swap still applies if 6th legal ball)                                                                       | `+1` (innings ends at `10`)             | Completes if `6`th legal ball                                                                                        |
| **Run-outs** (legal or illegal delivery, striker or non-striker)                     | **Mandatory V1** | Completed runs before run-out count (`batterRuns` or extras)                  | `+1` if legal; `0` if wide/no-ball                               | Dismissed player marked out              | `+0` wickets (`bowlerCredited=false`); runs still count                                                 | Incoming batter takes the end vacated by the dismissed batter (or non-dismissed batter's end per completed runs before dismissal), then end-of-over swap if 6th legal ball | `+1`                                    | Completes if `6`th legal ball                                                                                        |
| **Bowler over limits**                                                               | **Mandatory V1** | —                                                                             | —                                                                | —                                        | Max `4` overs (`24` legal balls) per bowler in 20-over match; same bowler cannot bowl consecutive overs | —                                                                                                                                                                          | —                                       | Enforced at start of each over                                                                                       |
| **Innings transitions**                                                              | **Mandatory V1** | —                                                                             | —                                                                | Non-dismissed batters remain `not_out`   | Current over stays partial if innings ends early                                                        | —                                                                                                                                                                          | `10` wickets ends innings               | Triggered by: (a) `10` wickets, (b) `20.0` overs (`120` legal balls), or (c) Innings 2 `totalRuns >= target`         |
| **Retired hurt**                                                                     | **Deferred**     | —                                                                             | —                                                                | —                                        | —                                                                                                       | —                                                                                                                                                                          | —                                       | Not generated by V1 simulator; deferred until manual scorer/provider support                                         |
| **Retired out**                                                                      | **Deferred**     | —                                                                             | —                                                                | —                                        | —                                                                                                       | —                                                                                                                                                                          | —                                       | Deferred; not in V1 `dismissalType` enum                                                                             |
| **Timed out**                                                                        | **Deferred**     | —                                                                             | —                                                                | —                                        | —                                                                                                       | —                                                                                                                                                                          | —                                       | Deferred; not in V1 `dismissalType` enum                                                                             |
| **Super Over** (tied T20 match)                                                      | **Deferred**     | —                                                                             | —                                                                | —                                        | —                                                                                                       | —                                                                                                                                                                          | —                                       | V1 records tied completed match (`result: "tied"`) without Super Over; Super Over deferred (`DEC-02` / future scope) |
| **DLS rain targets / concussion subs / obstructing field / hit ball twice / Mankad** | **Unsupported**  | —                                                                             | —                                                                | —                                        | —                                                                                                       | —                                                                                                                                                                          | —                                       | Out of scope for V1 engine; rejected by validation                                                                   |

---

## 4. Deterministic scoring & rule fixtures

| Fixture ID   | Initial state                                                       | Input delivery / sequence                                                                  | Expected authoritative outcome                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FIX-ENG-01` | Over 1, `0.5` overs (5 legal balls, 7 runs)                         | Wide (`extras.wides=1`) then legal dot (`batterRuns=0, legal=true`)                        | After wide: `0.5`, `8/0`, `over=1, position=6, legalBallInOver=5`. After dot: `1.0`, `8/0`, `over=1, position=7, legalBallInOver=6`; over 1 complete, strike swaps.                                                                                     |
| `FIX-ENG-02` | Over 2, `1.2` overs, Striker `A`, Non-striker `B`                   | No-ball + 4 bat runs (`batterRuns=4, extras.noBalls=1, legal=false`)                       | Score `+5`; `A` gets `+4` runs and `+1` ball faced; bowler concedes `+5`, `+0` legal balls; over remains `1.2`; strike does NOT swap (4 is even); `next.isFreeHit = true`.                                                                              |
| `FIX-ENG-03` | `isFreeHit = true` after `FIX-ENG-02`                               | Wide (`extras.wides=1`) followed by legal dot with `caught` attempt (invalid) vs `run_out` | Wide keeps `isFreeHit = true` for the next delivery! Submitting `caught` on `isFreeHit = true` returns validation error `INVALID_DISMISSAL_ON_FREE_HIT`; `run_out` succeeds (`bowlerCredited=false`).                                                   |
| `FIX-ENG-04` | Over 3, `2.5` overs, 22 runs, `bowlerRuns=22`                       | 2 leg-byes (`extras.legByes=2, legal=true`)                                                | Score `24/0` in `3.0` overs (`18` legal balls); CRR = `24 * 6 / 18 = 8.00`; bowler concedes `+0` runs; strike swaps on even? No (2 is even), then end-of-over swaps `A`/`B`.                                                                            |
| `FIX-ENG-05` | Over 4 completed: 5 legal dots + 2 byes (`extras.byes=2`) on ball 6 | All 6 legal balls by Bowler `X`                                                            | Bowler `X` concedes `0` runs (`byes` excluded) -> **Maiden over credited (`maidens + 1`)**; Team score `+2`; Over `4.0`.                                                                                                                                |
| `FIX-ENG-06` | Innings 2 chasing target `150`, currently `148/6` in `19.4` overs   | Wide + 1 additional wide (`extras.wides=2, legal=false`)                                   | Score reaches `150/6` in `19.4` overs (`target` reached). Innings 2 and `MatchCycle` immediately transition to `completed` (`winningTeam = battingTeam`) without requiring a legal ball; Over 20 predictions follow `DEC-02` (cancelled if incomplete). |
| `FIX-ENG-07` | Innings 1, `19.5` overs (`119` legal balls), `9` wickets down       | Legal ball with `run_out` of non-striker after 1 run completed                             | Score `+1`, `10` wickets lost, `120` legal balls (`20.0` overs). Delivery commits, partnership ends, over 20 completes, Innings 1 transitions to `innings_break` (emit each completion fact once).                                                      |

---

## 5. Simulator lifecycle and scheduling

- **Mandatory cadence (`CONFIRMED`)**: While `SimulatorState.desiredStatus === 'active'`, generate at least one valid delivery every `3000 ms` (`PROPOSED` default tick interval: `2000 ms`, giving headroom below the 3s requirement).
- **Single-producer lease**: Only one worker holds an active lease (`leaseOwner`, `ownershipGeneration`, `leaseExpiresAt`). Every delivery transaction checks `SimulatorState.ownershipGeneration === worker.ownershipGeneration` and `desiredStatus === 'active'`.
- **Idempotent tick key**: Each tick computes `producerKey = "sim:${cycleId}:${lastSeq + 1}"`. Retrying a tick after an unknown DB outcome deduplicates cleanly on `(matchId, producerKey)`.
- **Never directly mutate scores**: The simulator constructs a candidate delivery input and invokes the same `DeliveryService.processDelivery()` and pure cricket engine used by future real-world providers.

| Current `SimulatorState` | Admin / system event   | Resulting state and behaviour (`PROPOSED`)                                                                                                                                                                                                     |
| ------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idle` (not started)     | `start`                | Ensure active `MatchCycle` exists (creating cycle 1 if none), set `desiredStatus = 'active'`, acquire lease, begin ticks.                                                                                                                      |
| `active`                 | `start`                | Idempotent: return current active status (`200`), do NOT spawn a second producer or alter state.                                                                                                                                               |
| `active`                 | `pause`                | Set `desiredStatus = 'paused'`. Any already-committed tick remains in history; future ticks stop.                                                                                                                                              |
| `paused`                 | `resume`               | Set `desiredStatus = 'active'`, resume ticks from committed `MatchSnapshot.lastSeq`.                                                                                                                                                           |
| `paused`                 | `start`                | Return `409 INVALID_SIMULATOR_TRANSITION` (use `resume`) — or if `PROPOSED` idempotent, clearly documented in [API specification](API_SPECIFICATION.md): return `409 INVALID_STATE_TRANSITION` so `pause`/`resume` vs `start` remain distinct! |
| `active`                 | Worker crash / restart | New worker acquires lease (`ownershipGeneration + 1`, `leaseExpiresAt = now + 15s`), reads committed `MatchSnapshot`, resumes from `lastSeq + 1`.                                                                                              |
| `active`                 | Cycle completes        | Transition `MatchCycle` to `completed`, enter inter-cycle cool-down (15s), create `MatchCycle (cycleNumber + 1)`, continue active simulation.                                                                                                  |
| Any                      | Non-admin caller       | Reject at API boundary with `403 FORBIDDEN`.                                                                                                                                                                                                   |
