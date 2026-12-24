# Events and reconnection

This document is the authoritative specification for realtime delivery ordering, the replay-to-live handoff protocol, gap detection, duplicate suppression and failure recovery.

## 1. Core ordering invariants (`CONFIRMED` & `PROPOSED`)

1. **Persisted history is authoritative (`CONFIRMED`)**: PostgreSQL `Delivery` rows ordered by `(matchId, seq)` are the single source of truth. Redis Pub/Sub is strictly a low-latency notification optimization and NEVER the sole source of delivery history.
2. **Match-global monotonic sequence (`PROPOSED`, DEC-01)**: `seq` is contiguous (`1, 2, 3, ...`) across all `MatchCycle`s of a `matchId` within a `streamEpoch`. Cycle rollovers emit an additive `cycle_started` event and increment `cycleNumber` on subsequent deliveries without resetting `seq`.
3. **Cursor semantics**: `since` in `/ws?matchId=<id>&since=<seq>` and `GET /api/matches/:id/balls?since=<seq>` means the **last successfully applied sequence number** (`0` = client has no balls yet and requests all retained balls starting at `seq = 1`).
4. **Client cursor rule**: The server never advances a client's acknowledged cursor on socket write; the client advances `lastAppliedSeq` strictly after validating and applying `seq === lastAppliedSeq + 1`.

---

## 2. Exact 12-step reconnect and replay/live handoff protocol (F-04)

The protocol guarantees that for the canonical scenario — client receives `105`, disconnects, deliveries `106–110` commit, client reconnects with `since=105`, delivery `111` commits concurrently during replay — the client receives `106, 107, 108, 109, 110, 111` in exact order with zero gaps and zero duplicates.

### Step-by-step specification

1. **Connection establishment**: Client opens WebSocket upgrade to `/ws?matchId=<id>&since=<seq>`. Server enforces per-IP and global connection limits before accepting.
2. **Authentication**: Public read access to `ball` events on public matches (including `demo`) is permitted for visitors (`CONFIRMED`), OR an authenticated client supplies its Bearer JWT via `Sec-WebSocket-Protocol` (`bearer.<jwt>`) or first-frame `{"type":"auth","token":"<jwt>"}` within `5s` (`PROPOSED`, see [auth and security](../backend/AUTH_AND_SECURITY.md) — tokens MUST NOT be placed in the URL query string). Invalid/expired supplied tokens close the socket (`4001 UNAUTHORIZED`).
3. **Match subscription validation**: Validate `matchId` exists in PostgreSQL. If unknown, send error / close with `4004 MATCH_NOT_FOUND`.
4. **Cursor validation**:
   - Parse `since` as a non-negative integer (`>= 0`). Non-integer or negative values close with `4002 INVALID_CURSOR`.
   - Read `MatchSnapshot` (`lastSeq`, `oldestRetainedSeq`, `streamEpoch`, `activeCycleId`, `cycleNumber`).
   - If `since > lastSeq`: close with `4002 INVALID_CURSOR` ("Cursor ahead of authoritative state").
   - If `since < oldestRetainedSeq - 1`: close with `4008 CURSOR_EXPIRED` (client must fetch a fresh snapshot via REST before reconnecting).
   - If `lastSeq - since > MAX_WS_REPLAY_BACKLOG` (`PROPOSED`: `500` balls): close with `4009 SNAPSHOT_REQUIRED` (or instruct client to paginate `GET /api/matches/:id/balls?since=<seq>` + snapshot before switching to live WS).
5. **Subscription registration (BEFORE HWM read)**: Server registers the client connection in the in-memory room hub for `matchId` in `REPLAYING` state and allocates a bounded per-connection `liveBuffer` (`PROPOSED` max `256` events). **Critical invariant**: Registering the room subscription _before_ querying the database guarantees that any event committed _after_ the high-water mark query cannot slip past unobserved between the query and live mode.
6. **High-water mark (HWM) acquisition**: Server queries PostgreSQL for `hwm = MAX(seq)` committed for `matchId` (`MatchSnapshot.lastSeq` at read snapshot). In the 105 → 106–110 scenario, `hwm = 110`.
7. **Historical replay**: If `hwm > since`, server reads deliveries from PostgreSQL `WHERE match_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq ASC` in bounded chunks (`PROPOSED`: `100` rows per batch) and sends them as `type: "ball"` frames. For `since = 105, hwm = 110`, client receives `106, 107, 108, 109, 110`.
8. **Buffered event draining**: While Step 7 executes, any live notification arriving (e.g. `111`) is appended to `connection.liveBuffer` instead of being sent directly to the socket. When Step 7 finishes sending `hwm`:
   - Server fetches any remaining committed deliveries from PostgreSQL `WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC` up to the highest sequence seen in `liveBuffer` (or drains `liveBuffer` in ascending `seq` order, fetching from PostgreSQL if a notification only carried `{ matchId, seq }` or if a gap exists between `hwm` and `liveBuffer[0].seq`).
   - Any event with `seq <= lastSentSeq` is discarded (duplicate suppression).
   - If `liveBuffer` overflows `256` events during a slow replay, close socket with `4009 REPLAY_OVERFLOW` so client reconnects from its `lastAppliedSeq`.
9. **Transition to live mode**: Once `liveBuffer` is empty and `lastSentSeq` equals the latest contiguous sequence, atomically flip `connection.state = 'LIVE'` on the single-threaded Node.js event-loop tick for that connection. Subsequent room notifications write directly to the bounded outbound send queue.
10. **Gap detection**:
    - **Server-side**: Before sending any live notification `(matchId, seq)` on a `LIVE` connection, if `seq > connection.lastSentSeq + 1` (e.g. a Redis Pub/Sub message was dropped), the server queries PostgreSQL `WHERE match_id = $1 AND seq > connection.lastSentSeq AND seq <= $2 ORDER BY seq ASC` and sends the missing range in order before advancing.
    - **Client-side**: If a client receives `ball.seq > client.lastAppliedSeq + 1`, the client buffers/holds or discards the out-of-order ball, displays `RECOVERING` status, and either reconnects with `since=lastAppliedSeq` or calls `GET /api/matches/:id/balls?since=<lastAppliedSeq>`.
11. **Duplicate suppression**:
    - **Server-side**: Track `connection.lastSentSeq`; ignore any notification with `seq <= connection.lastSentSeq`.
    - **Client-side**: Track `client.lastAppliedSeq`; ignore any incoming `ball` with `seq <= client.lastAppliedSeq`.
12. **Process restart recovery**: On realtime server restart, all WebSocket connections drop. Clients reconnect with exponential backoff + jitter using their persisted/in-memory `lastAppliedSeq`. The new realtime instance re-runs Steps 1–9 from PostgreSQL without losing a single committed delivery.

### Why this handoff has no race window (atomicity explanation)

We do NOT claim an atomic transaction across PostgreSQL and Redis (which is impossible). Instead, completeness relies on two deterministic mechanisms:

1. **Register-before-HWM**: Subscribing to the room _before_ querying `hwm` from PostgreSQL ensures every commit after the PostgreSQL MVCC snapshot either is included in `[since+1 .. hwm]` OR triggers a post-registration notification into `liveBuffer`.
2. **PostgreSQL periodic tail reconciliation**: If a notification is lost completely (e.g. publisher crash or Redis Pub/Sub drop when no subsequent ball arrives), a lightweight per-room reconciler checks `MatchSnapshot.lastSeq` against `room.lastBroadcastSeq` every `2000 ms` (`PROPOSED`) and pulls missing deliveries from PostgreSQL.

---

## 3. Sequence diagram and pseudocode

```mermaid
sequenceDiagram
  participant C as Client (lastApplied=105)
  participant WS as Realtime Hub
  participant DB as PostgreSQL
  participant Pub as Outbox / Redis PubSub

  C->>WS: Connect /ws?matchId=demo&since=105
  WS->>WS: Validate matchId & cursor (>=0)
  WS->>DB: Read MatchSnapshot (oldestRetainedSeq, lastSeq)
  WS->>WS: Register connection in room (state=REPLAYING, init liveBuffer)
  Note over WS,Pub: Any commit after this point buffers in liveBuffer
  WS->>DB: Acquire HWM (lastSeq=110)
  Pub-->>WS: Live notification seq=111 (queued in liveBuffer)
  WS->>DB: SELECT deliveries WHERE seq > 105 AND seq <= 110 ORDER BY seq
  DB-->>WS: Deliveries 106..110
  WS-->>C: Send balls 106, 107, 108, 109, 110
  WS->>WS: Drain liveBuffer (discard <=110; detect gap if >111)
  WS->>DB: Fetch/verify 111 (if hint-only)
  WS-->>C: Send ball 111
  WS->>WS: state = LIVE, lastSentSeq = 111
  Pub-->>WS: Live notification seq=112
  WS-->>C: Send ball 112
```

### Reference server pseudocode

```ts
async function handleSubscribe(conn: WsConn, matchId: string, since: number) {
  const snap = await db.getMatchSnapshot(matchId);
  if (!snap) return conn.close(4004, 'MATCH_NOT_FOUND');
  if (!Number.isInteger(since) || since < 0 || since > snap.lastSeq) {
    return conn.close(4002, 'INVALID_CURSOR');
  }
  if (since < snap.oldestRetainedSeq - 1) {
    return conn.close(4008, 'CURSOR_EXPIRED');
  }
  if (snap.lastSeq - since > MAX_WS_REPLAY_BACKLOG) {
    return conn.close(4009, 'SNAPSHOT_REQUIRED');
  }

  // Step 5: Register BEFORE reading HWM so concurrent commits land in liveBuffer
  conn.state = 'REPLAYING';
  conn.lastSentSeq = since;
  conn.liveBuffer = [];
  roomHub.register(matchId, conn);

  // Step 6-7: Read HWM and replay committed history
  const hwm = await db.getLatestCommittedSeq(matchId);
  if (hwm > since) {
    for await (const batch of db.streamDeliveries(matchId, since, hwm, 100)) {
      for (const ball of batch) {
        if (ball.seq !== conn.lastSentSeq + 1) {
          throw new Error('CONTIGUITY_VIOLATION');
        }
        conn.send({ type: 'ball', seq: ball.seq, matchId, delivery: ball });
        conn.lastSentSeq = ball.seq;
      }
    }
  }

  // Step 8: Drain buffered notifications and reconcile any gap
  while (conn.liveBuffer.length > 0) {
    conn.liveBuffer.sort((a, b) => a.seq - b.seq);
    const nextEvent = conn.liveBuffer.shift()!;
    if (nextEvent.seq <= conn.lastSentSeq) continue; // Duplicate suppression
    if (nextEvent.seq > conn.lastSentSeq + 1) {
      const missed = await db.getDeliveriesRange(matchId, conn.lastSentSeq, nextEvent.seq);
      for (const ball of missed) {
        conn.send({ type: 'ball', seq: ball.seq, matchId, delivery: ball });
        conn.lastSentSeq = ball.seq;
      }
    } else {
      conn.send({ type: 'ball', seq: nextEvent.seq, matchId, delivery: nextEvent.delivery });
      conn.lastSentSeq = nextEvent.seq;
    }
  }

  // Step 9: Single event-loop tick transition to LIVE
  conn.state = 'LIVE';
}
```

---

## 4. Failure mode behaviour matrix

| Failure scenario                                       | System behaviour                                                                                                                                                                                                                          | Client behaviour                                                                                                                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Redis Pub/Sub outage**                               | Outbox publisher falls back or logs publish failure; realtime server switches affected rooms to `2000 ms` PostgreSQL tail polling (`degraded_polling` mode) and increments lag/degradation metrics. No events are dropped.                | Continues receiving balls (slightly higher latency, typically 1–2s); shows degraded/reconciling status only if gaps occur.                                          |
| **Redis reconnection**                                 | Realtime resubscribes to `match:*:events` channels, immediately runs a PostgreSQL catch-up query from `room.lastBroadcastSeq` to `MatchSnapshot.lastSeq` to bridge any events missed during reconnect, then resumes Pub/Sub fanout.       | Transparent; duplicate suppression drops any overlap.                                                                                                               |
| **PostgreSQL outage**                                  | Authoritative writes stop (`503` on HTTP, simulator pauses/fails ticks); realtime cannot serve new replays (`4503`/`1013` close for new replaying connections). Existing live connections stay open only until heartbeat/readiness fails. | Displays `UNAVAILABLE` / `STALE`; retains `lastAppliedSeq` and backs off reconnects.                                                                                |
| **Notification loss** (single dropped Pub/Sub frame)   | Detected either on the next arriving notification (`seq > lastSentSeq + 1`, triggering DB range fill) or within `2000 ms` by the periodic room reconciler querying `MatchSnapshot.lastSeq`.                                               | Sees zero gap; receives missing ball(s) in order.                                                                                                                   |
| **Realtime process restart**                           | All active sockets close cleanly (`1001 Going Away` on graceful shutdown) or drop on crash. New instance starts with empty rooms and replays from PostgreSQL on reconnect.                                                                | Reconnects with bounded exponential backoff (`1s, 2s, 4s, 8s, max 30s` + ±25% jitter) using `since=lastAppliedSeq`.                                                 |
| **Multiple simultaneous reconnects** (thundering herd) | Server enforces connection rate limit + bounded DB replay concurrency semaphore (`PROPOSED`: max `50` concurrent replay queries per instance) and rejects excess connections with `1013 Try Again Later`.                                 | Clients apply randomized jitter before reconnecting and fall back to REST `GET /api/matches/:id/balls?since=<seq>` if WS retry is throttled.                        |
| **Large replay backlogs** (`> 500` balls missed)       | Server refuses unbounded WS replay (`4009 SNAPSHOT_REQUIRED`).                                                                                                                                                                            | Client fetches `GET /api/matches/:id` (snapshot at `lastSeq`) or paginates `GET /api/matches/:id/balls?since=<seq>`, then opens `/ws?matchId=<id>&since=<lastSeq>`. |

## 5. REST replay capability

Clients may always retrieve missed deliveries independently of WebSockets via `GET /api/matches/:id/balls?since=<seq>` (see [API specification](../backend/API_SPECIFICATION.md)). Both REST and WebSocket query the exact same PostgreSQL `Delivery` table ordered by `seq ASC` and return the identical canonical delivery schema.
