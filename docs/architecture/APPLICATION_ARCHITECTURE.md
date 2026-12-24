# Application architecture and data flows

This document is the authoritative specification for TypeScript module organization, boundary conventions and end-to-end cross-module data flows.

## 1. Unified TypeScript module organization (`RECOMMENDED`)

Organize shared domain modules under `src/domain/` inside the unified Next.js/TypeScript repository with zero browser-only or provider-SDK imports in core logic:

| Module                  | Owned data / responsibility                                                                                   | Dependencies                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `domain/cricket-engine` | Pure deterministic T20 state machine consuming/emitting canonical `Delivery` and `extras`                     | None (pure TypeScript; zero DB/HTTP/AI I/O) |
| `domain/matches`        | Match registry, `MatchCycle`, `Innings` and consistent `MatchSnapshot` queries                                | PostgreSQL repositories                     |
| `domain/delivery`       | Transactional `DeliveryService`: `MatchSnapshot` lock, `last_seq + 1` allocation, outbox & work-item enqueue  | `domain/cricket-engine`, PG repositories    |
| `domain/predictions`    | Over-start lock serialization, `Prediction` creation, over settlement (`10/3/0`) & leaderboard query          | PG repositories                             |
| `domain/chat`           | Rate-limit gate (`5/10s`), sync moderation gate (`422`/`503`), `ChatMessage` + `OutboxEvent` persistence      | Rate limiter, `domain/ai`, PG repositories  |
| `domain/ai`             | Grounded snapshot builder, prompt templates, output validators, `TextGenerationAdapter` & `ModerationAdapter` | Provider adapters behind interfaces         |
| `domain/auth`           | Argon2id password hashing, `HS256` JWT signing/verification, `UserSession` revocation & RBAC                  | PG repositories, Redis denylist (optional)  |
| `domain/realtime`       | Room hub, 12-step replay/live handoff, `OutboxEvent` publisher & PG tail reconciler                           | PG repositories, Redis Pub/Sub (optional)   |
| `domain/simulator`      | Lease acquisition (`ownershipGeneration`) & `<= 3s` tick generator calling `domain/delivery`                  | `domain/delivery`, PG repositories          |

## 2. Boundary rules & dependency graph

```mermaid
flowchart TD
  H[Next.js Route Handlers] --> S[Domain Services]
  W[Worker & Simulator Entry] --> S
  R[Realtime /ws Entry] --> Q[History & Snapshot Queries]
  S --> E[Pure Cricket Engine]
  S --> P[PostgreSQL Repositories]
  Q --> P
  S --> A[AI Adapter Interface]
  P --> D[(PostgreSQL)]
  R --> RD[(Redis PubSub Optional)]
```

- **HTTP Route Handlers (`Next.js`)** parse/validate JSON via strict Zod schemas, invoke `domain/auth` + domain services, and map typed domain errors to `{ "error": { "code", "message", "details" } }` in [API specification](../backend/API_SPECIFICATION.md).
- **Repositories** accept an explicit PostgreSQL transaction client (`tx`) so `DeliveryService`, `PredictionService`, and `ChatService` commit multi-table writes atomically. Repositories never call services.
- **Runtime entry points** (`web`, `realtime`, `worker`) import shared domain services cleanly and never share in-memory mutable state across processes.

## 3. End-to-end delivery, prediction & moderation flows

### Authoritative delivery & async commentary flow

1. Simulator (with valid `ownershipGeneration`) or future provider submits a canonical delivery input to `DeliveryService`.
2. Inside one PostgreSQL transaction (`SELECT ... FOR UPDATE` on `match_snapshots`), `domain/cricket-engine` validates players, `extras` (`wides`, `noBalls`, `byes`, `legByes`, `penalty`), dismissals and transitions, allocating `seq = last_seq + 1` for `(matchId, activeCycleId)`.
3. PostgreSQL commits `deliveries`, `match_snapshots`, cycle/innings transitions, `outbox_events` (`ball`), and `work_items` (`commentary`, plus `prediction_settle` when `legal_ball_in_over === 6`).
4. Post-commit, the outbox publisher emits `{ matchId, seq, eventType: "ball" }` via Redis Pub/Sub / realtime IPC; realtime delivers to `LIVE` sockets or buffers for `REPLAYING` sockets.
5. Independently, the AI worker claims `WorkItem(kind='commentary')`, generates one grounded line, persists `commentaries`, and enqueues `OutboxEvent('commentary')`. Ball delivery never waits for AI.

```mermaid
sequenceDiagram
  participant Sim as Simulator / Provider
  participant Del as DeliveryService
  participant DB as PostgreSQL
  participant Pub as Outbox / PubSub
  participant RT as Realtime (/ws)
  participant AI as AI Worker

  Sim->>Del: Submit canonical delivery + producerKey
  Del->>DB: Lock MatchSnapshot, validate, insert Delivery (seq=N), Snapshot, Outbox, WorkItem
  DB-->>Del: Commit succeeds
  Pub->>DB: Read pending OutboxEvent
  Pub-->>RT: Notify {matchId, seq: N}
  RT-->>RT: Replay/drain or broadcast ball N
  AI->>DB: Claim WorkItem(commentary)
  AI->>DB: Store Commentary(seq=N) + OutboxEvent
```

### Prediction & over-start locking flow

`PredictionService` acquires the same `match_snapshots` `FOR UPDATE` row lock as `DeliveryService`, verifies target `innings` belongs to `active_cycle_id` and target `over` has zero committed deliveries, and inserts `Prediction` (`UNIQUE (user_id, innings_id, over)`). Wall-clock arrival at HTTP does not decide the race; database lock order does.

### Synchronous chat moderation flow

```mermaid
sequenceDiagram
  participant F as Fan
  participant C as ChatService
  participant RL as Rate Limiter
  participant M as Moderation Adapter
  participant DB as PostgreSQL
  F->>C: POST /chat {text}
  C->>RL: Check 5/10s quota
  alt Quota exceeded
    RL-->>F: 429 RATE_LIMIT_EXCEEDED
  else Within quota
    C->>M: Evaluate text (2.5s timeout)
    alt Allowed
      C->>DB: Insert ChatMessage + ModerationResult + OutboxEvent
      C-->>F: 201 Accepted message
    else Policy violation
      C-->>F: 422 MODERATION_REJECTED (quota consumed)
    else Provider outage/timeout
      C-->>F: 503 MODERATION_UNAVAILABLE (quota preserved)
    end
  end
```

## 4. Read consistency

A match snapshot (`GET /api/matches/:id`) returns `state` and `lastSeq` from a single consistent database read. Clients open `/ws?matchId=<id>&since=<lastSeq>` and rely on the 12-step replay/live handoff in [events and reconnection](../realtime/EVENTS_AND_RECONNECTION.md) to bridge any commits occurring between HTTP snapshot read and WS subscription.
