# Realtime and WebSocket specification

This specification owns the `/ws` connection contract, authentication handshake, wire event envelopes, room ownership and backpressure limits. The step-by-step replay/live handoff protocol and failure recovery live in [events and reconnection](EVENTS_AND_RECONNECTION.md).

## 1. Mandatory connection contract (`CONFIRMED`)

- **Endpoint**: `WebSocket /ws?matchId=<id>&since=<seq>`
- **Query parameters**:
  - `matchId` (required string, e.g. `"demo"`).
  - `since` (optional/required integer `>= 0`; defaults to `0` if omitted? `PROPOSED`: require explicit integer `since` or default `0` only if absent, rejecting negative/non-numeric values with `4002 INVALID_CURSOR`).
- **Mandatory ball message (`CONFIRMED`)**:
  - `type`: `"ball"`
  - `seq`: strictly increasing integer (`Match.seq`)
  - Canonical delivery payload matching [cricket engine and simulator](../backend/CRICKET_ENGINE_AND_SIMULATOR.md) and [API specification](../backend/API_SPECIFICATION.md).

## 2. Authentication and authorization (F-03)

- **Public stream policy (`CONFIRMED`)**: Public match `ball` and `commentary` events on public matches (such as `demo`) are readable by visitors without login.
- **Authenticated features (`PROPOSED`)**: Clients subscribing to user-specific events or verifying identity on `/ws` supply their Bearer JWT via **either**:
  1. `Sec-WebSocket-Protocol` header containing `krikbuzz.v1, bearer.<jwt>`, OR
  2. An immediate first frame `{"type":"auth","token":"<jwt>"}` sent within `5000 ms` of connection.
- **Security rule**: JWTs MUST NEVER be placed in the `/ws` URL query string (e.g. `?token=...` is forbidden to prevent exposure in access logs and proxies).
- **Token expiry during connection**: If an authenticated socket's JWT expires mid-session, public match broadcasts continue if public access is enabled; otherwise the server emits `{"type":"error","code":"TOKEN_EXPIRED"}` and closes (`4001`) unless refreshed via `{"type":"auth","token":"<new_jwt>"}`.
- **Connection limits (`PROPOSED`)**: Max `5` concurrent WS connections per authenticated user, max `20` per IP, max `2000` per realtime instance, max inbound frame size `4 KiB`, inbound message rate limit `10 frames / 10s`.

## 3. Canonical WebSocket event envelopes

### Ball event (`CONFIRMED` type/seq + `PROPOSED` canonical fields)

```json
{
  "type": "ball",
  "matchId": "demo",
  "cycleId": "550e8400-e29b-41d4-a716-446655440001",
  "cycleNumber": 1,
  "streamEpoch": 1,
  "seq": 106,
  "delivery": {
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
}
```

### Additive non-ball event envelopes (`PROPOSED`)

Non-ball events NEVER advance `client.lastAppliedSeq`:

| `type`                  | Authoritative source                  | Payload summary                                                                     | Cursor impact                       |
| ----------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------- |
| `"commentary"`          | PostgreSQL `Commentary`               | `{ type, matchId, cycleId, deliveryId, seq, version, text, createdAt }`             | None (links to `seq`)               |
| `"chat"`                | PostgreSQL `ChatMessage`              | `{ type, matchId, message: { id, matchId, userId, displayName, text, createdAt } }` | None (uses `message.id`)            |
| `"leaderboard_updated"` | PostgreSQL `Prediction` settlement    | `{ type, matchId, cycleId, innings, over, updatedAt }`                              | None (client refreshes leaderboard) |
| `"cycle_started"`       | PostgreSQL `MatchCycle`               | `{ type, matchId, cycleId, cycleNumber, streamEpoch, lastSeq }`                     | None (`seq` stays monotonic)        |
| `"match_status"`        | PostgreSQL `Match` / `SimulatorState` | `{ type, matchId, cycleId, status, simulatorStatus }`                               | None                                |
| `"ping"` / `"pong"`     | Realtime transport                    | `{ type: "ping" \| "pong", ts }`                                                    | None                                |
| `"error"`               | Realtime transport                    | `{ type: "error", code, message }`                                                  | None                                |

## 4. Connection states, heartbeats and close codes

- **Connection lifecycle states**: `CONNECTING` → `REPLAYING` → `LIVE` → `CLOSED`.
- **Heartbeats (`PROPOSED`)**: Server sends WebSocket `ping` control frame every `25000 ms`; connections failing to respond with `pong` within `10000 ms` are terminated (`1001` / `4000`).
- **Backpressure (`PROPOSED`)**: Each socket maintains a bounded outbound queue (`128` frames or `256 KiB`). If exceeded (slow consumer), server drops the socket (`4010 SLOW_CONSUMER`) so the client reconnects and replays from `lastAppliedSeq`.
- **Graceful shutdown**: Stop accepting new upgrades, drain in-flight replay batches within `3000 ms`, close open sockets with `1001 Going Away` so clients reconnect with backoff.

### WebSocket close codes (`PROPOSED`)

| Close code      | Reason token                            | Client action                                                                        |
| --------------- | --------------------------------------- | ------------------------------------------------------------------------------------ |
| `1000` / `1001` | Normal / server restart                 | Reconnect with exponential backoff + jitter using `since=lastAppliedSeq`.            |
| `1013`          | `TRY_AGAIN_LATER` (overload)            | Reconnect with jittered backoff; use REST replay if persistent.                      |
| `4001`          | `UNAUTHORIZED`                          | Re-authenticate (login) before retrying authenticated WS handshake.                  |
| `4002`          | `INVALID_CURSOR`                        | Reset cursor only after fetching authoritative snapshot (`GET /api/matches/:id`).    |
| `4004`          | `MATCH_NOT_FOUND`                       | Stop reconnecting; surface missing match error.                                      |
| `4008`          | `CURSOR_EXPIRED`                        | Fetch fresh snapshot (`GET /api/matches/:id`) and resume from snapshot `lastSeq`.    |
| `4009`          | `SNAPSHOT_REQUIRED` / `REPLAY_OVERFLOW` | Paginate REST `GET /api/matches/:id/balls?since=` or fetch snapshot, then reconnect. |
| `4010`          | `SLOW_CONSUMER`                         | Reconnect from `lastAppliedSeq` after brief delay.                                   |

## 5. Runtime and scaling boundaries (`CONFIRMED` & `RECOMMENDED`)

- A **persistent Node.js/TypeScript realtime runtime** is REQUIRED; serverless Next.js Route Handlers cannot hold long-lived WebSocket connections.
- Single instance initially; when scaling horizontally across multiple realtime instances, **Redis Pub/Sub** distributes `{ matchId, seq, eventType }` notification hints across instances while PostgreSQL remains authoritative for replay and reconciliation. See [system architecture](../architecture/SYSTEM_ARCHITECTURE.md) and [events and reconnection](EVENTS_AND_RECONNECTION.md).
