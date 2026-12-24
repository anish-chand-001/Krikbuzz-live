# API specification

## 1. Contract policy and classification

- **Section A — Mandatory judge-facing contracts (`CONFIRMED`)**: Preserved verbatim from [PRD](../product/PRD.md) section 22. Paths, HTTP methods, mandatory request shapes and mandatory response shapes MUST NOT be silently renamed or broken.
- **Section B — Proposed additive contracts (`PROPOSED`)**: Required by product flows (match detail/snapshot, scorecard, chat history, personal predictions, commentary list, readiness, logout) and awaiting owner sign-off.
- **Section C — Deferred contracts (`DEFERRED`)**: Post-V1 or bonus endpoints.

All HTTP endpoints use `application/json` (UTF-8). Timestamps use timezone-aware ISO 8601 UTC strings (`2026-12-22T00:10:00.000Z`). All counters (`seq`, `runs`, `wickets`, `legalBalls`, `points`) are non-negative integers.

---

## 2. Error-response conventions (`PROPOSED`)

Every non-2xx HTTP response uses the canonical error envelope (without altering any 2xx fixed PRD payload):

```json
{
  "error": {
    "code": "OVER_CLOSED",
    "message": "The target over has already started.",
    "details": [{ "field": "over", "reason": "over_already_started" }]
  }
}
```

- `details` is optional (empty array `[]` or omitted when not field-specific) and MUST NEVER contain stack traces, SQL fragments, secrets or internal hostnames.

### Error code & status catalog

| HTTP status | Error `code`               | Meaning                                                                                   |
| ----------- | -------------------------- | ----------------------------------------------------------------------------------------- |
| `400`       | `VALIDATION_ERROR`         | Malformed JSON, missing/invalid field type, unknown field or negative/non-integer `since` |
| `400`       | `INVALID_CURSOR`           | `since > currentLastSeq` or malformed cursor                                              |
| `401`       | `UNAUTHORIZED`             | Missing, malformed, expired or revoked Bearer JWT                                         |
| `401`       | `INVALID_CREDENTIALS`      | Wrong email or password on login                                                          |
| `403`       | `FORBIDDEN`                | Authenticated principal lacks required role (e.g. non-admin calling `/simulate`)          |
| `404`       | `NOT_FOUND`                | Unknown `matchId` or requested resource                                                   |
| `409`       | `EMAIL_ALREADY_EXISTS`     | Duplicate email on signup                                                                 |
| `409`       | `OVER_CLOSED`              | Prediction submitted after first delivery of target over committed or innings finished    |
| `409`       | `DUPLICATE_PREDICTION`     | User already submitted a prediction for `(inningsId, over)`                               |
| `409`       | `CURSOR_EXPIRED`           | Requested `since < oldestRetainedSeq - 1`; client must reload snapshot                    |
| `409`       | `INVALID_STATE_TRANSITION` | Simulator or match state rejects requested transition                                     |
| `409`       | `IDEMPOTENCY_CONFLICT`     | `Idempotency-Key` reused with a different request payload                                 |
| `422`       | `MODERATION_REJECTED`      | **Mandatory PRD status**: Chat message violated moderation policy                         |
| `429`       | `RATE_LIMIT_EXCEEDED`      | Per-user or per-IP rate limit exceeded (includes `Retry-After` header in seconds)         |
| `503`       | `MODERATION_UNAVAILABLE`   | Moderation provider timed out or failed; fails closed (message not published)             |
| `503`       | `AI_UNAVAILABLE`           | Ask LLM provider unavailable and no deterministic answer applies                          |
| `503`       | `DEPENDENCY_UNAVAILABLE`   | PostgreSQL or critical dependency unavailable                                             |
| `500`       | `INTERNAL_ERROR`           | Unexpected failure (logged with `operationId`)                                            |

---

## 3. Canonical shared representations (F-01 & F-02)

### Canonical `Delivery` (`Ball`) object

Shared identically by `GET /api/matches/:id/balls`, WebSocket `/ws` (`type: "ball"`), cricket engine, database serialization and AI context. See [cricket engine](CRICKET_ENGINE_AND_SIMULATOR.md) for full invariants:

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

### Canonical `User` (public) object

```json
{
  "id": "u-uuid-1",
  "name": "Anish",
  "email": "anish@example.com",
  "role": "fan",
  "createdAt": "2026-12-22T00:00:00.000Z"
}
```

_(Never includes `passwordHash` or internal session tokens. Leaderboard/chat public items omit `email` and expose only `userId` and `displayName`.)_

---

## 4. Section A — Mandatory judge-facing contracts (`CONFIRMED`)

### A1. `GET /api/health`

- **HTTP method**: `GET`
- **Authentication**: None (public)
- **Authorization**: Public
- **Request parameters**: None
- **Request body / field types / validation**: None
- **Successful response (`200 OK`)**: `{"status":"ok"}`
- **Error responses / status codes**: `503` (`{"status":"error"}` or error envelope) if HTTP process cannot serve traffic
- **Rate limits**: Global IP ceiling (`120/60s`)
- **Idempotency**: Safe, idempotent read
- **Database effects**: None (pure liveness check; see `GET /api/ready` for DB/worker checks)
- **Acceptance tests**: `TC-API-01`

### A2. `POST /api/auth/signup`

- **HTTP method**: `POST`
- **Authentication**: None (public)
- **Authorization**: Public; server unconditionally assigns `role = "fan"` (rejects/ignores client `role` attempts)
- **Request parameters**: None
- **Request body & field types**: `{"name": string, "email": string, "password": string}`
- **Validation**: `name` trimmed `1..80` chars; `email` valid RFC email normalized lowercase `<= 254` chars; `password` `10..128` chars meeting [auth policy](AUTH_AND_SECURITY.md); reject unknown fields (`400`).
- **Successful response (`200 OK`)**: `{"token": "<jwt>", "user": { "id": "...", "name": "...", "email": "...", "role": "fan", "createdAt": "..." }}`
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `409 EMAIL_ALREADY_EXISTS`, `429 RATE_LIMIT_EXCEEDED`, `503 DEPENDENCY_UNAVAILABLE`
- **Rate limits**: `5 requests / 15 min / IP`
- **Idempotency**: Not idempotent (duplicate email returns `409`)
- **Database effects**: Inserts `User` (Argon2id hash, `role = 'fan'`) and `UserSession` in one transaction.
- **Acceptance tests**: `TC-AUTH-01`, `TC-AUTH-02`, `TC-SEC-03`

### A3. `POST /api/auth/login`

- **HTTP method**: `POST`
- **Authentication**: None (public)
- **Authorization**: Public (`User.status === 'active'`)
- **Request parameters**: None
- **Request body & field types**: `{"email": string, "password": string}`
- **Validation**: Non-empty valid `email` normalized lowercase, non-empty `password` `<= 128` chars; reject unknown fields.
- **Successful response (`200 OK`)**: `{"token": "<jwt>", "user": { "id": "...", "name": "...", "email": "...", "role": "fan"|"admin", "createdAt": "..." }}`
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS` (constant-time dummy verify if email unknown), `429 RATE_LIMIT_EXCEEDED`, `503 DEPENDENCY_UNAVAILABLE`
- **Rate limits**: `10 requests / 15 min / (IP + email)`; lockout after `10` consecutive failures
- **Idempotency**: Safe to retry; issues a new `sid`/`jti` session
- **Database effects**: Reads `User`, inserts `UserSession` on success
- **Acceptance tests**: `TC-AUTH-03`, `TC-AUTH-04`, `TC-SEC-01`

### A4. `GET /api/matches`

- **HTTP method**: `GET`
- **Authentication**: Optional (public)
- **Authorization**: Public
- **Request parameters**: Optional query `?status=live|scheduled|completed` (`PROPOSED`)
- **Request body / field types**: None
- **Validation**: If `status` supplied, must match allowed `Match.status` enum (`400`)
- **Successful response (`200 OK`)** (`PROPOSED` envelope matching PRD fields):
  ```json
  {
    "matches": [
      {
        "id": "demo",
        "cycleId": "550e8400-e29b-41d4-a716-446655440001",
        "cycleNumber": 1,
        "streamEpoch": 1,
        "lastSeq": 106,
        "format": "T20",
        "source": "simulator",
        "status": "live",
        "currentInnings": 1,
        "teams": [
          { "id": "team-ind", "name": "India", "shortName": "IND" },
          { "id": "team-aus", "name": "Australia", "shortName": "AUS" }
        ],
        "battingTeamId": "team-ind",
        "bowlingTeamId": "team-aus",
        "target": null,
        "score": {
          "runs": 84,
          "wickets": 2,
          "legalBalls": 62,
          "overs": "10.2",
          "runRate": 8.13
        },
        "updatedAt": "2026-12-22T00:10:00.000Z"
      }
    ]
  }
  ```
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `503 DEPENDENCY_UNAVAILABLE`
- **Rate limits**: Global IP ceiling (`120/60s`)
- **Idempotency**: Safe, idempotent read
- **Database effects**: Reads `Match`, `Team`, `MatchSnapshot`
- **Acceptance tests**: `TC-API-02` (`matches` always contains `"demo"`)

### A5. `GET /api/matches/:id/balls?since=:seq`

- **HTTP method**: `GET`
- **Authentication**: Optional (public)
- **Authorization**: Public
- **Request parameters**: Path `:id` (string matchId); Query `since` (optional integer `>= 0`, defaults to `0` if omitted; `PROPOSED` optional `limit` default `200`, max `500`)
- **Request body / field types**: None
- **Validation**: `since` must be an integer `>= 0` and `<= currentLastSeq` (`400 INVALID_CURSOR` if negative/non-integer/future). If `since < oldestRetainedSeq - 1`, return `409 CURSOR_EXPIRED`.
- **Successful response (`200 OK`)** (`CONFIRMED` `{"balls": [...]}`):
  ```json
  {
    "balls": [
      /* array of canonical Delivery objects where seq > since ORDER BY seq ASC */
    ],
    "lastSeq": 106,
    "hasMore": false
  }
  ```
  _(Note: `lastSeq` and `hasMore` are `PROPOSED` additive fields; `balls` is `CONFIRMED`.)_
- **Error responses / status codes**: `400 INVALID_CURSOR`, `404 NOT_FOUND`, `409 CURSOR_EXPIRED`, `503 DEPENDENCY_UNAVAILABLE`
- **Rate limits**: Global IP ceiling (`120/60s`)
- **Idempotency**: Safe, idempotent read
- **Database effects**: Reads `MatchSnapshot` and `Delivery WHERE match_id = :id AND seq > :since ORDER BY seq ASC`
- **Acceptance tests**: `TC-API-03`, `TC-RT-01`

### A6. `WebSocket /ws?matchId=<id>&since=<seq>`

- **Protocol**: WebSocket upgrade (`GET` upgrade)
- **Authentication**: Optional for public match `ball` stream; Bearer JWT via `Sec-WebSocket-Protocol` or first-frame `auth` for authenticated sessions (never in URL)
- **Authorization**: Public read for `ball`/`commentary` on public matches
- **Parameters / Validation / Replay / Error close codes**: Defined completely in [realtime specification](../realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md) and [events and reconnection](../realtime/EVENTS_AND_RECONNECTION.md)
- **Acceptance tests**: `TC-RT-01` through `TC-RT-07`

### A7. `POST /api/matches/:id/predictions`

- **HTTP method**: `POST`
- **Authentication**: Required (`Authorization: Bearer <token>`)
- **Authorization**: `fan` or `admin` (own `userId` from JWT `sub`)
- **Request parameters**: Path `:id` (matchId); Optional `Idempotency-Key` header (`PROPOSED`)
- **Request body & field types**: `{"innings": integer, "over": integer, "bucket": "0-5" | "6-10" | "11+"}` (`CONFIRMED`)
- **Validation**: `innings` in `1..2`; `over` in `1..20`; `bucket` exact enum `"0-5" | "6-10" | "11+"`; reject unknown fields; target `over` must not have started in active `MatchCycle`.
- **Successful response (`201 Created`)** (`PROPOSED` shape):
  ```json
  {
    "id": "pred-uuid-1",
    "matchId": "demo",
    "cycleId": "550e8400-e29b-41d4-a716-446655440001",
    "innings": 1,
    "over": 5,
    "bucket": "6-10",
    "status": "pending",
    "actualRuns": null,
    "actualBucket": null,
    "points": null,
    "createdAt": "2026-12-22T00:10:00.000Z"
  }
  ```
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND`, `409 OVER_CLOSED`, `409 DUPLICATE_PREDICTION`, `409 IDEMPOTENCY_CONFLICT`, `429 RATE_LIMIT_EXCEEDED`
- **Rate limits**: `20 requests / 60s / userId`
- **Idempotency**: Duplicate `(userId, inningsId, over)` without matching `Idempotency-Key` returns `409 DUPLICATE_PREDICTION`
- **Database effects**: Acquires `MatchSnapshot` `FOR UPDATE` lock, verifies over not started, inserts `Prediction`
- **Acceptance tests**: `TC-PRED-01`, `TC-PRED-02`, `TC-PRED-03`

### A8. `GET /api/matches/:id/leaderboard`

- **HTTP method**: `GET`
- **Authentication**: Optional (public)
- **Authorization**: Public
- **Request parameters**: Path `:id` (matchId); Optional query `?cycleId=<uuid>` and `?limit=50` (`PROPOSED`, default `50`, max `100`)
- **Request body / field types**: None
- **Validation**: `:id` exists; optional `cycleId` valid UUID belonging to `:id`
- **Successful response (`200 OK`)** (`PROPOSED` envelope preserving all PRD fields):
  ```json
  {
    "matchId": "demo",
    "cycleId": "550e8400-e29b-41d4-a716-446655440001",
    "cycleNumber": 1,
    "entries": [
      {
        "rank": 1,
        "userId": "u-uuid-1",
        "displayName": "Anish",
        "points": 23,
        "correctCount": 2,
        "settledCount": 3
      }
    ]
  }
  ```
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `503 DEPENDENCY_UNAVAILABLE`
- **Rate limits**: Global IP ceiling (`120/60s`)
- **Idempotency**: Safe, idempotent read
- **Database effects**: Reads aggregated settled `Prediction` rows joined with `User.name`
- **Acceptance tests**: `TC-PRED-04`, `TC-API-04`

### A9. `POST /api/matches/:id/chat`

- **HTTP method**: `POST`
- **Authentication**: Required (`Authorization: Bearer <token>`)
- **Authorization**: `fan` or `admin`
- **Request parameters**: Path `:id` (matchId); Optional `Idempotency-Key` header (`PROPOSED`)
- **Request body & field types**: `{"text": string}` (`CONFIRMED`)
- **Validation**: Trimmed `text` length `1..500` chars; strip control chars; reject unknown fields; check rate limit BEFORE moderation; check synchronous moderation before DB insert.
- **Successful response (`201 Created`)** (`PROPOSED` shape):
  ```json
  {
    "id": "chat-uuid-1",
    "matchId": "demo",
    "userId": "u-uuid-1",
    "displayName": "Anish",
    "text": "What a brilliant six!",
    "createdAt": "2026-12-22T00:10:00.000Z"
  }
  ```
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND`, `422 MODERATION_REJECTED` (`CONFIRMED` PRD status), `429 RATE_LIMIT_EXCEEDED`, `503 MODERATION_UNAVAILABLE` (`PROPOSED` fail-closed outage policy)
- **Rate limits**: `5 messages / 10s / userId` (`CONFIRMED`); `422` rejections consume quota, `503` outages do not (`PROPOSED`, DEC-08)
- **Idempotency**: Duplicate submission without `Idempotency-Key` is treated as a new message subject to rate limits; with `Idempotency-Key`, identical retry returns stored result
- **Database effects**: On `allow`, inserts `ChatMessage` + `ModerationResult` + `OutboxEvent` (`chat`) in one transaction; on `422` or `503`, inserts ZERO `ChatMessage` rows
- **Acceptance tests**: `TC-CHAT-01`, `TC-CHAT-02`, `TC-CHAT-03`, `TC-CHAT-04`

### A10. `POST /api/matches/:id/ask`

- **HTTP method**: `POST`
- **Authentication**: Required (`Authorization: Bearer <token>`)
- **Authorization**: `fan` or `admin`
- **Request parameters**: Path `:id` (matchId)
- **Request body & field types**: `{"question": string}` (`CONFIRMED`)
- **Validation**: Trimmed `question` length `1..500` chars; reject unknown fields
- **Successful response (`200 OK`)** (`CONFIRMED` `{"answer":"..."}` + `PROPOSED` additive metadata):
  ```json
  {
    "answer": "Batter A is the top scorer with 42 runs off 28 balls as of sequence 106.",
    "snapshotSeq": 106,
    "cycleId": "550e8400-e29b-41d4-a716-446655440001"
  }
  ```
  _(Note: `snapshotSeq` and `cycleId` are optional additive fields; `answer` string is mandatory and fixed.)_
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND`, `429 RATE_LIMIT_EXCEEDED`, `503 AI_UNAVAILABLE`
- **Rate limits**: `10 requests / 60s / userId`
- **Idempotency**: Read-only against match state; safe to repeat
- **Database effects**: Reads immutable snapshot + deliveries at `lastSeq` (no match mutation)
- **Acceptance tests**: `TC-AI-02`, `TC-AI-03`, `TC-AI-04`

### A11. `POST /api/matches/:id/simulate`

- **HTTP method**: `POST`
- **Authentication**: Required (`Authorization: Bearer <token>`)
- **Authorization**: `admin` ONLY (`403 FORBIDDEN` for `fan`, verified against JWT + DB `User.role` & `status`)
- **Request parameters**: Path `:id` (matchId, e.g. `"demo"`)
- **Request body & field types (`PROPOSED`)**: `{"action": "start" | "pause" | "resume" | "status"}`
- **Validation**: `action` must be one of `"start" | "pause" | "resume" | "status"`; `:id` must be a simulator-backed match (`source === "simulator"`).
- **Successful response (`200 OK`)** (`PROPOSED`):
  ```json
  {
    "matchId": "demo",
    "cycleId": "550e8400-e29b-41d4-a716-446655440001",
    "cycleNumber": 1,
    "simulatorStatus": "active",
    "lastSeq": 106,
    "ownershipGeneration": 3,
    "updatedAt": "2026-12-22T00:10:00.000Z"
  }
  ```
- **Error responses / status codes**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 INVALID_STATE_TRANSITION` (e.g. `start` while `paused` — use `resume`), `429 RATE_LIMIT_EXCEEDED`
- **Rate limits**: `30 requests / 60s / adminUserId`
- **Idempotency**: `status` is read-only; `start` while `active` is idempotent (`200`); `pause` while `paused` is idempotent (`200`); `resume` while `active` is idempotent (`200`)
- **Database effects**: Updates `SimulatorState.desiredStatus` (creating Cycle 1 if transitioning from `idle` on `start`) and inserts `AuditRecord`
- **Acceptance tests**: `TC-SIM-01`, `TC-SIM-02`, `TC-SEC-03`, `TC-SEC-09`

---

## 5. Section B — Proposed additive contracts (`PROPOSED`, awaiting approval)

| Method and path                       | Auth / role | Purpose & canonical payload summary                                                                                                                                                                                                                                 |
| ------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/ready`                      | Public      | Readiness check probing PostgreSQL (`SELECT 1`), optional Redis ping, and simulator heartbeat age; returns `200 {"status":"ready","dependencies":{...}}` or `503`.                                                                                                  |
| `POST /api/auth/logout`               | Fan / Admin | Revokes current `UserSession` (`sid`/`jti`); returns `204 No Content`.                                                                                                                                                                                              |
| `GET /api/auth/me`                    | Fan / Admin | Returns public `User` object for current JWT.                                                                                                                                                                                                                       |
| `GET /api/matches/:id`                | Public      | Returns full match snapshot at a single consistent `lastSeq`: match metadata, `cycleId`, `cycleNumber`, `streamEpoch`, `lastSeq`, `oldestRetainedSeq`, `status`, current innings scoreboard, active batters/bowler, and recent balls (`<= 12`).                     |
| `GET /api/matches/:id/scorecard`      | Public      | Returns complete derived batting, bowling, extras breakdown (`wides`, `noBalls`, `byes`, `legByes`, `penalty`, `total`), partnerships, fall of wickets, and over-by-over summary for `?cycleId=` (default active cycle) and `?innings=` (default all).              |
| `GET /api/matches/:id/chat`           | Public      | Cursor-paginated accepted `ChatMessage` history (`?before=<createdAt_id>&limit=50`, max `100`), ordered newest-first or chronological with explicit `nextCursor`.                                                                                                   |
| `GET /api/matches/:id/predictions/me` | Fan / Admin | Returns authenticated user's predictions (`id`, `innings`, `over`, `bucket`, `status`, `actualRuns`, `actualBucket`, `points`, `createdAt`) plus personal summary (`totalPoints`, `settledCount`, `exactCount`, `accuracy`) for `?cycleId=` (default active cycle). |
| `GET /api/matches/:id/commentary`     | Public      | Returns persisted `Commentary` lines (`deliveryId`, `seq`, `version`, `text`, `createdAt`) for `?since=<seq>&limit=50`.                                                                                                                                             |

---

## 6. Section C — Deferred contracts (`DEFERRED`)

- `POST /api/auth/refresh` (short-lived access token + rotating refresh token flow).
- `GET /api/matches/:id/summary` (Good-to-have AI innings 3-highlight summary retrieval).
- `GET /api/leaderboard/global` (Future global competition ranking).
- `POST /api/notifications/push-subscribe` (Bonus web push subscription).
- `PATCH /api/users/me` (Profile/preferences updates).
