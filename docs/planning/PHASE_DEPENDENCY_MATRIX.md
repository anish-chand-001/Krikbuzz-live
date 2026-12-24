# Phase Dependency Matrix

**Status:** CONFIRMED  
**Purpose:** Documents dependencies between implementation phases for Krikbuzz Live

---

## Matrix Overview

| Phase | Phase 1 Foundation | Phase 2 Engine | Phase 3 Realtime | Phase 4 Engage | Phase 5 AI |
|-------|-------------------|----------------|------------------|----------------|------------|
| **Phase 0 Decisions** | MUST | MUST | MUST | MUST | MUST |
| **Phase 1 Foundation** | — | MUST | MUST | MUST | MUST |
| **Phase 2 Engine** | MUST | — | MUST | MUST | MUST |
| **Phase 3 Realtime** | MUST | MUST | — | MUST | MUST |
| **Phase 4 Engage** | MUST | MUST | MUST | — | MUST |
| **Phase 5 AI** | MUST | MUST | MUST | MUST | — |

**Legend:**
- `MUST` = Hard prerequisite (phase cannot proceed without)
- `—` = Self (phase is its own dependency)

---

## Detailed Dependency Mapping

### Phase 0 → All Phases
Phase 0 owner approvals are required before any implementation begins:

| Decision | Affects | Approval Type |
|----------|---------|---------------|
| DEC-01: Match Cycle Identity | Phase 1, Phase 2 | Owner Sign-off |
| DEC-02: Canonical Delivery | Phase 2 | Owner Sign-off |
| DEC-03: Security Spec | Phase 1, Phase 3 | Owner Sign-off |
| DEC-04: T20 Ruleset | Phase 2 | Owner Sign-off |
| DEC-05: Hosting Topology | Phase 3 | Owner Sign-off |
| DEC-06: AI Providers | Phase 5 | Owner Sign-off |
| DEC-07-DEC-12 | All | Owner Sign-off |

### Phase 1 → Phase 2 (Hard Dependency)

Phase 1 provides essential infrastructure for Phase 2:

| Component | Dependency | Notes |
|-----------|------------|-------|
| Database schema | Phase 1 | PostgreSQL migrations and seed data required |
| JWT Auth context | Phase 1 | Simulator needs authenticated context |
| RBAC roles | Phase 1 | Admin role required for simulate endpoint |
| `/api/matches` | Phase 1 | Match listing needed for demo environment |
| Health endpoints | Phase 1 | System health validation before engine testing |

### Phase 1 → Phase 3 (Hard Dependency)

Phase 1 provides the foundation for real-time features:

| Component | Dependency | Notes |
|-----------|------------|-------|
| User sessions | Phase 1 | WebSocket authentication requires valid JWT |
| Match data | Phase 1 | Demo match required for replay testing |
| PostgreSQL connection | Phase 1 | Database connectivity for outbox pattern |

### Phase 2 → Phase 3 (Hard Dependency)

Phase 2 provides the cricket engine that Phase 3 broadcasts:

| Component | Dependency | Notes |
|-----------|------------|-------|
| Delivery persistence | Phase 2 | Sequence numbers derived from `lastSeq` |
| DeliveryService | Phase 2 | Atomic ball commits required |
| Scorecard data | Phase 2 | Live updates need valid delivery objects |

### Phase 2 → Phase 4 (Hard Dependency)

Phase 4 relies on cricket state for predictions:

| Component | Dependency | Notes |
|-----------|------------|-------|
| Ball sequence | Phase 2 | Predictions tied to ball context |
| Score updates | Phase 2 | Settlement requires run totals |

### Phase 3 → Phase 4 (Hard Dependency)

Phase 4 requires WebSocket infrastructure but operates independently on some paths:

| Component | Dependency | Notes |
|-----------|------------|-------|
| Chat events | Phase 3 | WebSocket broadcast for chat messages |
| Live status | Phase 3 | Users need connection for engagement |

### Phase 1-3 → Phase 5 (Hard Dependency)

Phase 5 requires all prior infrastructure:

| Component | Dependency | Notes |
|-----------|------------|-------|
| Ball stream | Phase 3 | Commentary needs delivery events |
| Match state | Phase 1-2 | Ask the Match needs factual grounding |
| Chat context | Phase 3 | Moderation needs chat infrastructure |
| Prediction context | Phase 2 | Leaderboard needs settled predictions |

---

## Cross-Phase Dependencies

### Redis Dependencies
- **Phase 3:** WebSocket rate limiting
- **Phase 4:** Chat rate limiting
- **Failure Mode:** PostgreSQL tail reconciliation handles Redis outages in Phase 3; Phase 4 fails closed on Redis errors

### Transaction Boundaries
```
Phase 1: User session transaction (signup/login)
Phase 2: Delivery transaction (seq assignment, score update)
Phase 3: Outbox transaction (event publishing)
Phase 4: Prediction/Chat transaction (rate limit, insert)
Phase 5: AI work item (commentary generation)
```

### Data Flow Pathways

```
User → Auth (P1) → Token → WS Conn (P3) → Live Events
       ↓
User → Match API (P1) → Cricket Engine (P2) → Simulator (P2)
                                        ↓
                              Delivery → Sequence (P2→P3)
                                        ↓
                             WS Replay/ID (P3) → Client
                                        ↓
                               Fan Engagement (P4)
                                        ↓
                               AI Commentary (P5)
```

### Database Schema Evolution

| Table | Phase Created | Phase Dependencies |
|-------|---------------|-------------------|
| `users` | Phase 1 | None |
| `matches` | Phase 1 | None |
| `teams` | Phase 1 | None |
| `players` | Phase 1 | None |
| `deliveries` | Phase 2 | matches, users |
| `outbox_events` | Phase 3 | deliveries |
| `predictions` | Phase 4 | matches, deliveries |
| `chat_messages` | Phase 4 | users, matches |
| `work_items` | Phase 5 | deliveries |

---

## Gate Dependencies

Each quality gate requires specific phase completions:

| Test Suite | Requires Phases | Blocking? |
|------------|-----------------|-----------|
| TC-AUTH-01..04 | Phase 1 | Yes |
| TC-ROLE-01..02 | Phase 1 | Yes |
| TC-SCORE-01..05 | Phase 2 | Yes |
| TC-SEQ-01..02 | Phase 2 | Yes |
| TC-SIM-01 | Phase 2 | Yes |
| TC-RT-01..04 | Phase 3 | Yes |
| TC-REDIS-01 | Phase 3 | Yes |
| TC-PRED-01..02 | Phase 4 | Yes |
| TC-CHAT-01 | Phase 4 | Yes |
| TC-AI-01 | Phase 5 | Yes |

---

## Risk: Circular Dependencies

None identified. All dependencies form a directed acyclic graph (DAG) from Phase 0 through Phase 5.

---

*This matrix references [MASTER_IMPLEMENTATION_PLAN.md](MASTER_IMPLEMENTATION_PLAN.md) for phase details and [docs/planning/OPEN_DECISIONS_AND_RISKS.md](OPEN_DECISIONS_AND_RISKS.md) for decision status.*
