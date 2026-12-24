# Krikbuzz Live: a live cricket match centre with AI

# Product Requirements Document (PRD)

**Status:** `CONFIRMED` mandatory hackathon scope (`P0`) with `PROPOSED` design refinements awaiting Phase 0 owner sign-off (see [open decisions](../planning/OPEN_DECISIONS_AND_RISKS.md)).
**Authority:** This document is the single authoritative source for product vision, personas, functional/non-functional requirements, prioritisation and mandatory API contracts.

---

## 1. Product definition

### 1.1 Product vision & overview

An all-time live cricket match centre that any fan wants to keep open throughout a match — uniting authoritative ball-by-ball scoring, resilient live replay, over-level predictions, competitive leaderboards, moderated fan discussion and grounded AI cricket intelligence in one mobile-first web experience.

The platform launches with a continuously running automated demonstration match (`id = "demo"`) exercising the exact same internal scoring engine, persistence and realtime pipeline required for future licensed real-world cricket data feeds.

### 1.2 Problem statement & target audience

- **Problem**: Live cricket followers typically split across disconnected scoreboards, noisy unmoderated chats and generic chatbots that hallucinate statistics or fall out of sync with live play on temporary disconnects.
- **Target audience**:
  - **Cricket fans & followers** seeking a responsive, reliable ball-by-ball scoreboard, live scorecard, over predictions and match chat.
  - **Platform operators / administrators** managing the automated demo match and platform health.
  - **Hackathon judges & engineering reviewers** evaluating end-to-end correctness, contract fidelity, realtime recovery and grounded AI.

### 1.3 Primary product objectives & measurable success criteria

1. Deliver every simulated ball through an authoritative pure cricket engine (`<= 3000 ms` generation interval while active; `PROPOSED` `2000 ms` default).
2. Broadcast committed deliveries to connected WebSocket subscribers within `<= 1000 ms` (`CONFIRMED` target; measured under documented load in `TC-LOAD-01` — **0 load tests executed yet**).
3. Recover 100% of missed deliveries in strict sequence order across disconnects and cycle rollovers via `/ws` and `GET /api/matches/:id/balls`.
4. Settle over predictions (`10 / 3 / 0` points) deterministically with zero double-settlement and exact over-start locking.
5. Enforce server-side chat rate limiting (`5 msgs / 10s / user`) and synchronous moderation (`422` rejection for abuse, fail-closed `503` on provider outage).
6. Ground AI commentary asynchronously (zero ball-feed blocking) and ground Ask the Match answers exclusively to committed snapshot facts (`0%` fabricated statistics on `EVAL-AI-01..10`).

### 1.4 Explicit non-goals (`OUT OF SCOPE`)

- Real-money betting, gambling, wagering, paid subscriptions or payment processing.
- Unlicensed commercial cricket data scraping or unsupported historical cricket databases.
- Fabricated win-probability percentages or momentum scores without a defensible model.
- Multi-match/Test/ODI law completeness beyond the explicitly specified V1 T20 ruleset.

---

## 2. User personas and end-to-end journeys

| Persona                    | Auth state                      | Primary goals                                                                                                                   |
| -------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Anonymous Visitor**      | Unauthenticated                 | Discover `"demo"`, read live scoreboard, ball feed, scorecard and leaderboard; sign up or log in when ready to participate.     |
| **Registered Fan**         | Authenticated (`fan`)           | Maintain account session, submit over predictions, chat, and ask grounded AI match questions.                                   |
| **Active Match Follower**  | Visitor or Fan                  | Keep match centre open across network drops; recover missed balls in order without duplicate state; track cycle resets cleanly. |
| **Prediction Participant** | Authenticated (`fan` / `admin`) | Predict next unstarted over (`0-5`, `6-10`, `11+`), see server lock state, track settled runs/points and leaderboard rank.      |
| **Chat Participant**       | Authenticated (`fan` / `admin`) | Post commentary/banter within `5 / 10s`, see clear `422` policy feedback or `503` outage status without losing drafts.          |
| **Administrator**          | Authenticated (`admin`)         | Inspect simulator status and issue `start` / `pause` / `resume` commands verified server-side; diagnose stalled progression.    |

### 2.1 End-to-end journeys

1. **Onboarding & authentication**: Visitor opens signup/login, submits credentials (`name`, `email`, `password` or `email`, `password`), receives `{ "token": "...", "user": {...} }`, stores Bearer token in memory/session state, and returns to the active match.
2. **Match follow & interruption recovery**:

```mermaid
sequenceDiagram
  participant U as Visitor / Fan
  participant UI as Match Centre UI
  participant API as REST Snapshot
  participant WS as Realtime /ws
  U->>UI: Open match "demo"
  UI->>API: GET /api/matches/:id (state + lastSeq N, cycle C)
  API-->>UI: Consistent snapshot at seq N
  UI->>WS: Connect /ws?matchId=demo&since=N
  WS-->>UI: Replay (N+1..HWM) then LIVE balls
  Note over UI,WS: Network drops at seq 105 -> UI shows RECONNECTING
  UI->>WS: Reconnect /ws?matchId=demo&since=105
  WS-->>UI: Ordered balls 106..110 + live 111
```

- Duplicate `(matchId, seq)` frames are ignored; if `ball.delivery.cycleNumber` increments, UI resets scoreboard/innings/prediction displays to the new cycle while preserving monotonic `lastAppliedSeq`.
- Delayed AI commentary arrives as `type: "commentary"` linked to `delivery.seq` without altering scoreboard totals or `lastAppliedSeq`.

3. **Over prediction & settlement**: Fan selects next unstarted over and bucket (`0-5`, `6-10`, `11+`). UI shows pending until `201` confirms lock-before-ball-1; if ball 1 commits first, UI receives `409 OVER_CLOSED` and refreshes eligible over. After 6 legal balls complete, settlement awards `10`/`3`/`0` points and emits `leaderboard_updated`.
4. **Chat & Ask**: Fan sends chat text; UI stays pending during synchronous moderation (`201` publishes to room; `422` rejects abuse; `429` enforces cooldown; `503` preserves draft and displays temporary unavailability). Ask sends a natural-language question and renders the grounded `answer` or `503` unavailable state.
5. **Simulator administration**: Admin inspects status (`POST /api/matches/demo/simulate` `{"action":"status"}`), starts/pauses/resumes the demo producer, and verifies `lastSeq` advances every `<= 3s`. Non-admin calls fail with `403`.

---

## 3. Product brainstorming & prioritisation matrix

All candidate capabilities across Match Centre, Fan Engagement, AI Intelligence, Personalisation, Product Experience and Future Expansion are classified below:

| Capability                                                                                                                    | Priority         | User problem                                         | User benefit                                      | Technical dependency                              | Complexity | Mandatory API impact                  | Decision                          |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------- | ---------- | ------------------------------------- | --------------------------------- |
| Demo match discovery & live scoreboard                                                                                        | **P0**           | Fans need instant score & match entry                | Public scoreboard & state at a glance             | Match registry, cricket engine, snapshot          | Medium     | Fixes `GET /api/matches`              | **Build now**                     |
| Pure T20 scoring engine & canonical delivery                                                                                  | **P0**           | Inconsistent stats break trust                       | Authoritative runs, extras, wickets, overs, rates | PostgreSQL `deliveries` + `match_snapshots`       | High       | Fixes `/balls` & `/ws` shapes         | **Build now**                     |
| Automated demo simulator (`<= 3s`) & admin control                                                                            | **P0**           | Needs live play without paid feed                    | Continuous realistic demo match                   | Cricket engine, lease-fenced worker, RBAC         | Medium     | Fixes `/simulate`                     | **Build now**                     |
| Ordered WS broadcast & `since` replay recovery                                                                                | **P0**           | Mobile disconnects lose balls                        | Seamless catch-up with zero gaps/dupes            | Persistent WS runtime, PostgreSQL history         | High       | Fixes `/ws` & `/balls`                | **Build now**                     |
| Over predictions (`0-5`/`6-10`/`11+`), lock & leaderboard                                                                     | **P0**           | Passive viewing lacks stakes                         | Friendly competition with fair over-start lock    | `MatchSnapshot` row lock, settlement worker       | Medium     | Fixes `/predictions` & `/leaderboard` | **Build now**                     |
| Match chat (`5/10s` limit, `422` moderation)                                                                                  | **P0**           | Unmoderated chat becomes toxic spam                  | Safe, responsive match room                       | Sync moderation adapter, rate limiter             | Medium     | Fixes `/chat`                         | **Build now**                     |
| Async AI commentary & grounded Ask the Match                                                                                  | **P0**           | Fans want context without hallucination              | Timely ball flavor & factual Q&A                  | `WorkItem` queue, snapshot grounding, LLM adapter | Medium     | Fixes `/ask`                          | **Build now**                     |
| Auth (`signup`/`login` Bearer JWT) & RBAC (`fan`/`admin`)                                                                     | **P0**           | Protected actions need identity                      | Secure accounts & protected admin controls        | Argon2id, HS256 JWT, `UserSession`                | Medium     | Fixes `/signup` & `/login`            | **Build now**                     |
| Full batting/bowling scorecard, partnerships, FOW, over totals (`GET /scorecard`, `/matches/:id`, `/chat`, `/predictions/me`) | **P1**           | Fans need deeper match inspection & personal history | Complete cricket match centre UX                  | Derived engine projections, Section B routes      | Low        | Additive Section B only               | **Build now (Phase 1–4)**         |
| Redis Pub/Sub multi-instance WS fanout                                                                                        | **P1 / P2**      | Single WS node limits horizontal scale               | Multi-instance live fanout                        | Redis Pub/Sub + PG tail reconciler                | Medium     | None                                  | **Build when scaling >1 WS node** |
| AI Innings Summary (exactly 3 grounded highlights)                                                                            | **P2**           | Fans joining late want quick recap                   | Concise verified innings highlights               | `WorkItem(innings_summary)`, LLM adapter          | Low        | Additive `DEFERRED` `/summary`        | **Defer until post-P0**           |
| User profile customization, streaks, achievements, timelines                                                                  | **P2**           | Repeat users want progression                        | Richer engagement & analytics                     | Settled predictions aggregation                   | Low        | Additive `DEFERRED`                   | **Defer until post-P0**           |
| PWA install, offline cached scorecard, wicket push, voice Ask                                                                 | **P2 (Bonus)**   | Flaky mobile networks & hands-free use               | Continuity & accessibility                        | Service worker, Web Push, Web Speech API          | Medium     | Additive `DEFERRED`                   | **Defer (Bonus)**                 |
| Licensed real-world cricket feeds & multi-match global league                                                                 | **FUTURE**       | Beyond single simulated demo                         | Real live matches & global rank                   | External provider adapter                         | High       | Future additive                       | **Future**                        |
| Betting, payments, ungrounded win-probability                                                                                 | **OUT OF SCOPE** | Regulatory/scope risk                                | Excluded cleanly                                  | —                                                 | —          | None                                  | **Excluded**                      |

---

## 4. Functional requirements

Each requirement specifies **Description**, **User value**, **Priority**, **Preconditions**, **Expected behaviour**, **Validation rules**, **Failure behaviour**, **Acceptance criteria** and **Dependencies**.

### AUTH-001 — Fan registration

- **Priority**: `P0`
- **Description & user value**: Allow visitors to create a registered fan account using name, email and password to unlock predictions, chat and Ask.
- **Preconditions**: Email not already registered (`users` table reachable).
- **Expected behaviour**: Normalize email lowercase, hash password with Argon2id, assign `role = "fan"` server-side, create `User` + `UserSession`, return `200 {"token":"...","user":{...}}` without `passwordHash`.
- **Validation rules**: `name` 1–80 chars; valid email <= 254 chars; password 10–128 chars; reject unknown fields (including client-supplied `role`).
- **Failure behaviour**: Duplicate email → `409 EMAIL_ALREADY_EXISTS`; invalid input → `400 VALIDATION_ERROR`; rate limit (`5/15m/IP`) → `429`.
- **Acceptance criteria**: Given valid unregistered payload, `POST /api/auth/signup` returns `200` with non-empty JWT and `user.role === "fan"` with no `passwordHash`; duplicate normalized email returns `409`.
- **Dependencies**: PostgreSQL `users`, `user_sessions`, Argon2id, JWT signer.

### AUTH-002 — User login & session lifecycle

- **Priority**: `P0`
- **Description & user value**: Authenticate existing users and issue a verifiable Bearer JWT (`4h` TTL `PROPOSED`).
- **Preconditions**: Active user exists in `users`.
- **Expected behaviour**: Verify Argon2id hash (running dummy verify if email absent to prevent timing enumeration), create `UserSession` (`sid`, `jti`), return `200 {"token":"...","user":{...}}`. Proposed `POST /api/auth/logout` revokes `sid`/`jti`.
- **Validation rules**: Non-empty email and password <= 128 chars.
- **Failure behaviour**: Wrong credentials or suspended account → `401 INVALID_CREDENTIALS`; 10 consecutive failures → `429 RATE_LIMIT_EXCEEDED`.
- **Acceptance criteria**: Valid credentials return `200` `{token, user}`; wrong password returns `401`; calling a protected route after `POST /api/auth/logout` returns `401`.
- **Dependencies**: `users`, `user_sessions`, rate limiter.

### AUTH-003 — Server-side Role-Based Access Control (RBAC)

- **Priority**: `P0`
- **Description & user value**: Enforce `fan` and `admin` permissions strictly on the server across REST and WS boundaries.
- **Preconditions**: Request targets a protected route.
- **Expected behaviour**: Validate Bearer JWT signature, expiry, `UserSession.revokedAt IS NULL`, and `User.status === 'active'`. Restrict `POST /api/matches/:id/simulate` strictly to `role === 'admin'` verified against DB.
- **Validation rules**: Missing/invalid token → `401`; non-admin on admin route → `403`.
- **Failure behaviour**: Reject unauthorized callers before executing business logic; log admin attempts in `audit_records`.
- **Acceptance criteria**: Unauthenticated calls to `/predictions`, `/chat`, `/ask`, `/simulate` return `401`; `fan` token on `/simulate` returns `403 FORBIDDEN`.
- **Dependencies**: `AUTH-002`, `audit_records`.

### MATCH-001 — Match registry & discovery

- **Priority**: `P0`
- **Description & user value**: Maintain central match registry always exposing `"demo"` and its live scoreboard summary.
- **Preconditions**: PostgreSQL seeded with `"demo"` match, teams and active `MatchCycle`.
- **Expected behaviour**: `GET /api/matches` returns match metadata, `cycleId`, `cycleNumber`, `streamEpoch`, `lastSeq`, teams, format (`T20`), status (`scheduled | live | innings_break | completed | abandoned | interrupted`), `currentInnings`, and current score.
- **Validation rules**: Optional `?status=` filter must match allowed status enum.
- **Failure behaviour**: Invalid filter → `400`; DB unavailable → `503 DEPENDENCY_UNAVAILABLE`.
- **Acceptance criteria**: `GET /api/matches` returns `200` containing `"demo"` with matching `lastSeq` and consistent score summary.
- **Dependencies**: `matches`, `teams`, `match_cycles`, `match_snapshots`.

### MATCH-002 — Detailed match snapshot & scorecard (`P1`)

- **Priority**: `P1`
- **Description & user value**: Provide consistent initial snapshot (`GET /api/matches/:id`) and full batting/bowling/extras/FOW/partnership scorecard (`GET /api/matches/:id/scorecard`) derived from deliveries.
- **Preconditions**: Match `:id` exists.
- **Expected behaviour**: Single read-consistent snapshot pairs state and `lastSeq` (`GET /api/matches/:id`); scorecard derives all statistics from committed `deliveries`.
- **Validation rules**: Valid `matchId`; optional `?cycleId=` UUID and `?innings=` `1|2`.
- **Failure behaviour**: Unknown match → `404 NOT_FOUND`.
- **Acceptance criteria**: Replaying all `deliveries` of the active cycle produces totals, batting, bowling and extras identical to `GET /api/matches/:id/scorecard`.
- **Dependencies**: `SCORE-001`, `deliveries`, `match_snapshots`.

### SCORE-001 — Canonical delivery processing & cricket scoring engine

- **Priority**: `P0`
- **Description & user value**: Process every delivery through one pure deterministic T20 cricket engine using the canonical F-02 `Delivery` & 6-field `extras` representation.
- **Preconditions**: Active live innings; valid `MatchSnapshot` lock; valid striker, non-striker and bowler.
- **Expected behaviour**: Validate rules (dot, 1–6, wides, no-balls, byes, leg-byes, free hits, penalty runs, bowled/caught/lbw/stumped/hit-wicket/run-out, strike rotation, over limits, innings transitions), compute `totalRuns`, `bowlerConcededRuns`, `legal`, `legalBallInOver`, allocate `last_seq + 1`, and persist atomically with `MatchSnapshot` & `OutboxEvent`.
- **Validation rules**: Enforces all F-02 mutual exclusions (e.g., `!(wides > 0 && noBalls > 0)`, `wides > 0 ⇒ batterRuns === 0`, only `run_out` on free hit/no-ball, no negative counters).
- **Failure behaviour**: Invalid combinations roll back with zero partial state (`NFR-02`); duplicate `producerKey` returns existing committed sequence idempotently.
- **Acceptance criteria**: Passes all 11 canonical F-02 examples (`TC-SCORE-05`) and fixtures `FIX-ENG-01..07` (`TC-SCORE-01..04`); concurrent producer key commits once (`TC-SEQ-01`).
- **Dependencies**: `deliveries`, `match_snapshots`, `outbox_events`.

### SCORE-002 — Automated demo simulator (`<= 3s` cadence)

- **Priority**: `P0`
- **Description & user value**: Generate continuous, realistic cricket deliveries for `"demo"` without external feeds or direct score mutation.
- **Preconditions**: `simulator_states.desired_status === 'active'` and worker holds valid `ownershipGeneration` lease.
- **Expected behaviour**: Emit >= 1 valid delivery every `3000 ms` (`PROPOSED` `2000 ms` tick) through `DeliveryService`, handle over/innings transitions, and roll into `MatchCycle (cycleNumber + 1)` after `15s` inter-cycle cool-down while keeping `seq` monotonic.
- **Validation rules**: Every delivery TX verifies `ownershipGeneration` and `desired_status = 'active'`; never writes to non-simulator matches.
- **Failure behaviour**: Stale worker lease fails `409`; worker restart reacquires lease and resumes at `lastSeq + 1` without duplicating ticks.
- **Acceptance criteria**: Active demo emits consecutive persisted balls `<= 3000 ms` apart (`TC-SIM-01`); worker kill + restart resumes cleanly at `lastSeq + 1`; cycle rollover increments `cycleNumber` and continues `seq` (`TC-SEQ-02`).
- **Dependencies**: `SCORE-001`, `simulator_states`, `match_cycles`.

### LIVE-001 — Real-time WebSocket broadcasting & race-free replay

- **Priority**: `P0`
- **Description & user value**: Deliver live balls within `<= 1000 ms` and recover every missed ball in order on reconnect via `/ws?matchId=<id>&since=<seq>`.
- **Preconditions**: Match exists; client supplies non-negative integer `since`.
- **Expected behaviour**: Execute 12-step `Register-before-HWM` handoff: register room subscription (`REPLAYING` + `liveBuffer`) → read `HWM` → replay `since+1..HWM` → drain `liveBuffer` deduplicating `(matchId, seq)` → transition to `LIVE` → run `2000 ms` PG tail reconciliation if Pub/Sub hints drop.
- **Validation rules**: `0 <= since <= lastSeq` and `since >= oldestRetainedSeq - 1`; reject tokens in URL query string.
- **Failure behaviour**: `since < 0` or `since > lastSeq` → close `4002 INVALID_CURSOR`; expired history → `4008 CURSOR_EXPIRED`; backlog > 500 → `4009 SNAPSHOT_REQUIRED`; slow consumer (> 128 frames) → `4010 SLOW_CONSUMER`; Redis outage → `degraded_polling` from PostgreSQL.
- **Acceptance criteria**: Client disconnected at `105` reconnecting during `106–110` while `111` commits receives `[106,107,108,109,110,111]` in order with zero duplicates (`TC-RT-01`); Redis kill test still delivers balls via PG reconciliation (`TC-REDIS-01`).
- **Dependencies**: `deliveries`, `outbox_events`, optional Redis Pub/Sub.

### LIVE-002 — REST historical ball retrieval

- **Priority**: `P0`
- **Description & user value**: Allow independent HTTP replay via `GET /api/matches/:id/balls?since=<seq>`.
- **Preconditions**: Match exists.
- **Expected behaviour**: Return `{"balls": [...]}` containing every committed canonical delivery with `seq > since` ordered by `seq ASC`.
- **Validation rules**: `since` non-negative integer `<= lastSeq` and `>= oldestRetainedSeq - 1`.
- **Failure behaviour**: Invalid/future `since` → `400 INVALID_CURSOR`; pruned history → `409 CURSOR_EXPIRED`; unknown match → `404`.
- **Acceptance criteria**: `GET /api/matches/demo/balls?since=105` returns exact ordered deliveries `106..lastSeq` matching canonical F-02 schema (`TC-API-03`).
- **Dependencies**: `deliveries`, `match_snapshots`.

### PRED-001 — Over prediction submission & locking

- **Priority**: `P0`
- **Description & user value**: Allow fans to submit one prediction (`0-5`, `6-10`, `11+`) for an upcoming unstarted over.
- **Preconditions**: Authenticated fan/admin; target innings in active `MatchCycle` is not completed; target over has 0 committed deliveries.
- **Expected behaviour**: `POST /api/matches/:id/predictions` acquires `MatchSnapshot` `FOR UPDATE` lock (shared with `DeliveryService`), validates over has not started, inserts `Prediction` (`status = 'pending'`), returns `201`.
- **Validation rules**: `innings` in `1..2`, `over` in `1..20`, `bucket` in `["0-5","6-10","11+"]`; unique `(userId, inningsId, over)`.
- **Failure behaviour**: Over already started → `409 OVER_CLOSED`; duplicate prediction → `409 DUPLICATE_PREDICTION`; unauthenticated → `401`.
- **Acceptance criteria**: Concurrent submission racing ball 1 produces deterministic single outcome (`201` before ball 1 OR `409 OVER_CLOSED` after ball 1); second submission for same user/innings/over returns `409` (`TC-PRED-01`).
- **Dependencies**: `AUTH-002`, `match_snapshots`, `predictions`.

### PRED-002 — Deterministic over settlement & match leaderboard

- **Priority**: `P0`
- **Description & user value**: Settle predictions when an over completes (`10` exact, `3` adjacent, `0` opposite) and rank fans on `GET /api/matches/:id/leaderboard`.
- **Preconditions**: Over completes 6 legal balls (or innings ends early).
- **Expected behaviour**: Sum `deliveries.totalRuns` for `(inningsId, over)`, compute `actualBucket`, update `status = 'settled'` once, emit `leaderboard_updated`. Incomplete/abandoned overs mark pending predictions `status = 'cancelled'` (`0` pts). Leaderboard ranks settled predictions for active `cycleId` by `points DESC, exactCount DESC, userId ASC`.
- **Validation rules**: Adjacent pairs: `0-5 ↔ 6-10` and `6-10 ↔ 11+`.
- **Failure behaviour**: Settlement retries never double-award points; empty settled results return `entries: []`.
- **Acceptance criteria**: Over scoring 8 (`6-10`) awards `10` to `6-10`, `3` to `0-5`/`11+` exactly once even under concurrent worker runs (`TC-PRED-02`); `GET /api/matches/:id/leaderboard` matches `SUM(points)` (`TC-API-04`).
- **Dependencies**: `PRED-001`, `work_items`, `predictions`.

### CHAT-001 — Match chat with rate limiting & fail-closed moderation

- **Priority**: `P0`
- **Description & user value**: Allow authenticated fans to exchange live chat messages safely within `POST /api/matches/:id/chat`.
- **Preconditions**: Authenticated user; match exists.
- **Expected behaviour**: Check `5 messages / 10s / userId` rate limit **first**; run synchronous moderation (`2500 ms` timeout); if allowed, persist `ChatMessage` + `ModerationResult` + `OutboxEvent('chat')` and return `201`.
- **Validation rules**: Trimmed `text` 1–500 chars; strip control chars; ordinary cricket banter allowed.
- **Failure behaviour**: > 5 in 10s → `429 RATE_LIMIT_EXCEEDED`; abusive content → `422 MODERATION_REJECTED` (persists 0 messages, consumes 1 quota slot); provider timeout/error/invalid JSON → **fail closed `503 MODERATION_UNAVAILABLE`** (persists 0 messages, preserves quota).
- **Acceptance criteria**: 6th message in 10s returns `429`; abusive text returns `422` and zero WS/DB output; injected moderation outage returns `503` and zero WS/DB output (`TC-CHAT-01`).
- **Dependencies**: `AUTH-002`, rate limiter, moderation adapter, `chat_messages`.

### AI-001 — Asynchronous AI ball commentary

- **Priority**: `P0`
- **Description & user value**: Generate concise, grounded delivery commentary asynchronously without ever slowing live ball delivery.
- **Preconditions**: Delivery committed to `deliveries` and `WorkItem(kind='commentary')` enqueued.
- **Expected behaviour**: Worker claims job, sends canonical F-02 delivery + player names to `TextGenerationAdapter`, validates entities/runs, stores in `commentaries` keyed by `(deliveryId, version)`, and broadcasts `type: "commentary"` linked to `seq`.
- **Validation rules**: Output <= 200 chars; no fabricated wickets/runs.
- **Failure behaviour**: Timeout/outage retries up to 5 times with backoff; ball stays visible on feed with zero delay.
- **Acceptance criteria**: Injected commentary timeout leaves ball delivery latency `< 1000 ms` and fabricates zero text (`TC-AI-01`, `EVAL-AI-10`).
- **Dependencies**: `SCORE-001`, `work_items`, `commentaries`, `TextGenerationAdapter`.

### AI-002 — Grounded Ask the Match

- **Priority**: `P0`
- **Description & user value**: Answer natural-language fan questions strictly from verified match snapshot facts via `POST /api/matches/:id/ask`.
- **Preconditions**: Authenticated user; match exists.
- **Expected behaviour**: Read consistent `MatchSnapshot` + derived figures (including ties and `null` zero-ball rates), isolate question as untrusted data, validate output entities against context, return `200 {"answer":"..."}` (+ optional `snapshotSeq`, `cycleId`).
- **Validation rules**: `question` trimmed 1–500 chars; resist prompt injection.
- **Failure behaviour**: Missing facts (e.g. external tournament history) → `200` explicit abstention string; LLM outage → deterministic fallback if factual query matches, else `503 AI_UNAVAILABLE`.
- **Acceptance criteria**: Passes `EVAL-AI-01..04` (tied top scorers, `0`-ball rate unavailable, missing history abstention, prompt injection resistance) (`TC-AI-01`).
- **Dependencies**: `AUTH-002`, `match_snapshots`, `TextGenerationAdapter`.

### AI-003 — AI innings summary (`P2`)

- **Priority**: `P2` (Good-to-have)
- **Description & user value**: Generate exactly 3 grounded highlights after innings completion via async `WorkItem(innings_summary)`.
- **Acceptance criteria**: Produces `highlights.length === 3` grounded in innings deliveries; retries idempotently without duplicating `(inningsId, version)`.

### PROFILE-001 & ADMIN-001 — Profiles (`P2`) & Simulator / Health Operations (`P0`)

- **Priority**: `ADMIN-001` = `P0`; `PROFILE-001` = `P2`
- **ADMIN-001**: `GET /api/health` returns `200 {"status":"ok"}` (liveness); `GET /api/ready` (`P1`) checks DB/worker readiness; `POST /api/matches/:id/simulate` (`admin` only) executes `{"action":"start"|"pause"|"resume"|"status"}` with `audit_records` logging.
- **PROFILE-001**: Separates public stats from private `email`; personal prediction history exposed via `GET /api/matches/:id/predictions/me` (`P1`).

---

## 5. Non-functional requirements

| Category                            | Requirement & target (`PROPOSED` unless `CONFIRMED`)                                                                                                              | Verification method                                | Status                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------- |
| **Realtime delivery**               | `CONFIRMED` target: committed ball reaches connected WS clients in `<= 1000 ms` (`PROPOSED` pass: `p99 <= 1000 ms`, `p95 <= 500 ms` at `500` concurrent clients). | `TC-LOAD-01`, `krikbuzz_ws_delivery_lag_ms`        | Documented; **not yet measured** |
| **Simulator cadence**               | `CONFIRMED`: `>= 1` delivery every `3000 ms` while active (`PROPOSED` `2000 ms` tick).                                                                            | `TC-SIM-01`, `krikbuzz_simulator_tick_age_seconds` | Documented; **not yet measured** |
| **Performance (API)**               | `PROPOSED`: non-AI REST routes `p95 <= 250 ms`; Ask `<= 8000 ms`; moderation `<= 3000 ms`.                                                                        | `krikbuzz_http_request_duration_ms`                | Documented; **not yet measured** |
| **Availability & fault isolation**  | AI/Redis outages MUST NOT interrupt scoring, delivery persistence, or PG-backed WS recovery.                                                                      | `TC-REDIS-01`, `TC-AI-01`, `TC-CHAT-01`            | Documented; **not yet measured** |
| **Data integrity**                  | `100%` contiguous `(matchId, seq)`, zero duplicate deliveries, zero double-settled predictions.                                                                   | `TC-SEQ-01`, `TC-PRED-01..02`, DB `CHECK`s         | Documented; **not yet measured** |
| **Security & privacy**              | Argon2id (`64 MiB`), `HS256` JWT + `UserSession` revocation, RBAC, CSP/CORS, zero secrets/PII in logs/URLs.                                                       | `TC-SEC-01..10`                                    | Documented; **not yet measured** |
| **Accessibility**                   | WCAG 2.2 AA keyboard navigation, ARIA labels, live status regions without per-ball screen-reader spam.                                                            | Manual & axe-core UI audit                         | Documented; **not yet measured** |
| **Maintainability & observability** | Pure engine decoupled from HTTP/DB/AI SDKs; structured JSON logs with `operationId`; bounded-cardinality Prometheus metrics.                                      | Code review + `LOGGING_AND_OBSERVABILITY.md`       | Documented                       |

---

## 6. Product boundaries

- **Included in V1 (`P0` + `P1`)**: Single unified Next.js/TypeScript codebase (`web`, `realtime`, `worker` processes), PostgreSQL authoritative persistence, `"demo"` T20 simulator, full F-02/F-05 V1 scoring & scorecards, race-free WS replay/live handoff, over predictions & leaderboard, rate-limited fail-closed moderated chat, async AI commentary & grounded Ask, Argon2id/JWT auth & admin controls.
- **Deferred (`P2` / Bonus)**: Redis multi-instance Pub/Sub (deferred until > 1 WS instance), AI 3-highlight innings summaries, profile customization/streaks/badges, PWA offline scorecard, wicket push notifications, voice-based Ask, Super Over/retired hurt/timed out rules.
- **Excluded (`OUT OF SCOPE`)**: Gambling/betting/payments, unlicensed feeds, ungrounded probability models, Express/FastAPI split backend.
- **Simulated vs Real vs Admin**: `"demo"` (`source = "simulator"`) generates automated deliveries isolated from future `source = "provider"` matches; only `admin` principals may invoke `/simulate`.

---

## 7. Mandatory API contract & P0 acceptance criteria

### 7.1 Mandatory fixed endpoints (`CONFIRMED` — never rename or break)

| Method | Endpoint                            | Fixed requirement                                                                |
| ------ | ----------------------------------- | -------------------------------------------------------------------------------- |
| `GET`  | `/api/health`                       | `200 {"status":"ok"}`                                                            |
| `POST` | `/api/auth/signup`                  | Returns `{"token":"...","user":{...}}`; assigns `role="fan"`                     |
| `POST` | `/api/auth/login`                   | Returns `{"token":"...","user":{...}}`                                           |
| `GET`  | `/api/matches`                      | Lists available matches including `"demo"`                                       |
| `GET`  | `/api/matches/:id/balls?since=:seq` | Returns `{"balls":[...]}` with all deliveries after `since` in order             |
| `WS`   | `/ws?matchId=<id>&since=<seq>`      | Emits `type:"ball"`, increasing `seq`, canonical delivery; ordered replay + live |
| `POST` | `/api/matches/:id/predictions`      | Request `{"innings":1,"over":5,"bucket":"6-10"}`; over-start locked              |
| `GET`  | `/api/matches/:id/leaderboard`      | Ranked public match totals (`rank, userId, displayName, points, correctCount`)   |
| `POST` | `/api/matches/:id/chat`             | Request `{"text":"..."}`; `5/10s` limit; `422` on moderation violation           |
| `POST` | `/api/matches/:id/ask`              | Request `{"question":"..."}` → `{"answer":"..."}` grounded to match data         |
| `POST` | `/api/matches/:id/simulate`         | Admin-only (`403` for fans); controls `start`, `pause`, `resume`, `status`       |

Full 14-point contract schemas, status codes and error envelopes live in [API specification](../backend/API_SPECIFICATION.md).

### 7.2 P0 release acceptance checklist

1. `TC-AUTH-01..04`, `TC-ROLE-01..02`, `TC-SEC-01..10`: Auth returns exact `{token, user}`, no `passwordHash` leaks, admin RBAC enforced on `/simulate`, `?token=` on `/ws` rejected.
2. `TC-SCORE-01..05`, `TC-SEQ-01..02`: All 11 F-02 canonical examples and `FIX-ENG-01..07` pass deterministically; DB rollback leaves zero sequence gaps.
3. `TC-SIM-01`: Demo simulator generates balls every `<= 3000 ms`, survives worker restart without duplicate producers, and rolls cycles cleanly.
4. `TC-RT-01..04`, `TC-REDIS-01`, `TC-LOAD-01`: Reconnect `105 → 106–110 + live 111` delivers zero gaps/duplicates; Redis outage falls back to PG reconciliation; `p99 <= 1000 ms` verified under load.
5. `TC-PRED-01..02`: Over-boundary race serializes deterministically; settlement awards `10`/`3`/`0` once; leaderboard equals `SUM(points)`.
6. `TC-CHAT-01`: 6th message in 10s returns `429`; abusive message returns `422`; moderation outage returns `503` without publishing.
7. `TC-AI-01`, `EVAL-AI-01..10`: Commentary outage never delays ball feed; Ask answers accurately or abstains without fabricating stats.
