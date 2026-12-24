# System architecture

This document is the authoritative specification for runtime topology, codebase-vs-process separation, infrastructure boundaries, architectural decisions and failure domains.

## 1. Codebase vs runtime vs deployment distinction (`CONFIRMED`)

- **Codebase**: One unified **Next.js and TypeScript** repository sharing canonical domain types (`Delivery`, `MatchSnapshot`, `Prediction`, `User`), pure scoring functions, Zod validation schemas and repositories.
- **Runtime processes** (three distinct execution lifecycles sharing the codebase and PostgreSQL):
  1. **Next.js Web / API runtime**: Serves React pages, static assets and stateless HTTP Route Handlers (`/api/*`), plus synchronous Ask and chat moderation requests.
  2. **Persistent Realtime / WebSocket runtime**: A dedicated long-lived Node.js/TypeScript process owning `/ws` upgrades, in-memory match rooms, replay/live handoff (`REPLAYING` → `LIVE`), heartbeats and backpressure.
  3. **Simulator & Background Worker runtime**: A long-lived Node.js/TypeScript process owning the demo simulator tick loop (with DB lease fencing), outbox publication (`outbox_events`) and durable `work_items` (prediction settlement, AI commentary, innings summaries).
- **Why serverless Route Handlers are insufficient**: Serverless HTTP invocations have bounded execution timeouts and no durable WebSocket or infinite background loop lifecycle; therefore persistent `/ws` connections and the continuous `<= 3s` demo simulator MUST run in long-lived Node.js processes. Express or FastAPI split backends are `OUT OF SCOPE` because all domain, API and AI logic runs cleanly in unified TypeScript.

## 2. Runtime communication and infrastructure

```mermaid
flowchart LR
  B[Browser] --> W[Next.js Web/API Runtime]
  B <--> R[Persistent Realtime Runtime /ws]
  W --> PG[(PostgreSQL Authoritative Store)]
  R --> PG
  T[Simulator & Worker Runtime] --> PG
  T -- "Post-commit Outbox / Redis PubSub" --> R
  W -- "Rate limit / Session denylist" --> RD[(Redis Optional)]
  T -- "PubSub Hints" --> RD
  RD -- "Event Hints" --> R
  T --> AI[AI Provider Adapter]
  W --> AI
```

- **PostgreSQL (Authoritative)**: Owns `matches`, `match_cycles`, `innings`, `match_snapshots`, `deliveries`, `predictions`, `chat_messages`, `commentaries`, `summaries`, `outbox_events`, `work_items`, `simulator_states`, `users`, `user_sessions`, and `audit_records`.
- **Redis (`PROPOSED` / optional for single-instance, required for multi-instance)**: Used for low-latency Pub/Sub event hints (`match:*:events`), sliding-window rate limits (`5 msgs / 10s`), and revoked `jti` fast lookups. **Redis NEVER stores authoritative match history**; on Redis outage, realtime falls back to `2000 ms` PostgreSQL tail reconciliation (`degraded_polling` mode).

## 3. Runtime responsibilities & failure domains

| Runtime                   | Owns                                                                                       | Must NOT do                                                       | Failure outcome                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Web / API (`Next.js`)** | Pages, REST `/api/*`, auth/RBAC, prediction submit, Ask, sync chat moderation              | Hold `/ws` sockets or run infinite simulator loops                | HTTP unavailable; simulator & existing `/ws` continue                                           |
| **Realtime (`/ws`)**      | Socket lifecycle, room subscriptions, replay/live handoff, gap/reconcile                   | Mutate scores, settle predictions, or trust Redis over PostgreSQL | Sockets disconnect; clients reconnect with `since=lastAppliedSeq` and replay from PostgreSQL    |
| **Simulator / Worker**    | Lease-fenced demo ticks (`<= 3s`), outbox publisher, `work_items` (settlement, commentary) | Bypass `DeliveryService` or mutate scores directly                | Simulation pauses until worker restarts and reacquires `ownership_generation`                   |
| **PostgreSQL**            | ACID transactions, `last_seq` allocation, replay history                                   | Call external AI/Redis inside transactions                        | Authoritative writes stop (`503`); existing read-only state cannot diverge                      |
| **AI Providers**          | Text generation & moderation behind adapter                                                | Mutate state or block ball broadcast                              | Commentary queues retry; Ask uses deterministic fallback/`503`; moderation fails closed (`503`) |

## 4. Confirmed & proposed architectural decisions (ADRs)

| ID       | Status         | Decision                                                                | Rationale                                                                                                 |
| -------- | -------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ADR-01` | `CONFIRMED`    | Unified Next.js and TypeScript codebase                                 | Shared canonical types, Zod validators and pure cricket engine across all runtimes.                       |
| `ADR-02` | `CONFIRMED`    | One pure cricket engine for demo & future real feeds                    | Guarantees identical F-02/F-05 scoring semantics and testability.                                         |
| `ADR-03` | `CONFIRMED`    | Durable PostgreSQL history as authoritative event store                 | Enables exact sequence recovery, ACID prediction locking and auditability.                                |
| `ADR-04` | `RECOMMENDED`  | Separate `web`, `realtime`, and `worker` runtime entry points           | Persistent `/ws` connections and `<= 3s` simulator loops require long-lived processes.                    |
| `ADR-05` | `PROPOSED`     | Match-global monotonic `seq` + `MatchCycle` + `streamEpoch` (`DEC-01`)  | Preserves fixed `/ws` and `/balls` contracts cleanly across demo cycle rollovers.                         |
| `ADR-06` | `PROPOSED`     | Canonical `Delivery` + 6-field `extras` object (`DEC-11`)               | Single shared schema with DB `CHECK` constraints across DB, engine, REST, WS and AI.                      |
| `ADR-07` | `PROPOSED`     | Argon2id + `HS256` JWT (`4h` TTL) + `UserSession` revocation (`DEC-12`) | Balances mandatory single-token Bearer contract with secure hashing, `kid` rotation and server-side RBAC. |
| `ADR-08` | `RECOMMENDED`  | Transactional `OutboxEvent` & `WorkItem` tables (`DEC-04`)              | Commits state, replay events and background jobs atomically without dual-write loss.                      |
| `ADR-09` | `PROPOSED`     | Plain WebSocket `/ws` + optional Redis Pub/Sub hints (`DEC-07`)         | Wire-compatible with mandatory `/ws?matchId=&since=`; Redis is non-authoritative optimization.            |
| `ADR-10` | `PROPOSED`     | Fail-closed chat moderation (`422` abuse / `503` outage, `DEC-13`)      | Enforces safety before publication while preserving `422` strictly for policy violations.                 |
| `ADR-11` | `OUT OF SCOPE` | FastAPI / Express split backend                                         | No Python-specific workload exists; TypeScript unifies all runtimes.                                      |

Detailed open decision trade-offs and owner sign-off status are tracked in [open decisions](../planning/OPEN_DECISIONS_AND_RISKS.md).

## 5. Trust boundaries

Browser inputs and external provider payloads are untrusted. Web and realtime runtimes enforce authentication and validation independently at their boundaries. PostgreSQL transaction locks own state consistency. AI text is sanitized, grounded and never parsed as state commands. Provider secrets reside solely on server runtimes.
