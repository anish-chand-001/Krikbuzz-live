# Krikbuzz Live — Documentation Index

This is the central navigation index for `docs/`. Start at the root [README](../README.md) and [AGENTS.md](../AGENTS.md) before implementing or reviewing code.

## 1. How to use this documentation

1. **Product baseline**: Read [PRD](product/PRD.md) and [System Architecture](architecture/SYSTEM_ARCHITECTURE.md) first to understand product scope and runtime boundaries.
2. **Traceability**: Check [Features and Requirements](product/FEATURES_AND_REQUIREMENTS.md) to locate the exact API, database and test IDs for any requirement.
3. **Module implementation**: Load ONLY the authoritative specification(s) for the module you are implementing (plus its direct dependencies in the table below). Do not invent unapproved contracts when a decision is marked `PROPOSED` or `OPEN` — check [Open Decisions and Risks](planning/OPEN_DECISIONS_AND_RISKS.md).
4. **Single authority**: Detailed rules live in one authoritative document per subject. When updating an approved design, update the authoritative document and its consumers in the same review.

## 2. Final documentation authority & navigation map

| Subject / module                                                     | Authoritative document                                                        | Mandatory dependencies before implementing                                                                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Product scope, personas, journeys & requirements**                 | [PRD](product/PRD.md)                                                         | [Open Decisions](planning/OPEN_DECISIONS_AND_RISKS.md)                                                                                       |
| **Requirement traceability & acceptance matrix**                     | [Features & Requirements](product/FEATURES_AND_REQUIREMENTS.md)               | [PRD](product/PRD.md), [Test Strategy](engineering/TEST_STRATEGY.md)                                                                         |
| **System runtime topology, ADRs & failure domains**                  | [System Architecture](architecture/SYSTEM_ARCHITECTURE.md)                    | [PRD](product/PRD.md)                                                                                                                        |
| **TypeScript module boundaries & data flows**                        | [Application Architecture](architecture/APPLICATION_ARCHITECTURE.md)          | [System Architecture](architecture/SYSTEM_ARCHITECTURE.md)                                                                                   |
| **HTTP contracts, status codes & error envelope**                    | [API Specification](backend/API_SPECIFICATION.md)                             | [PRD](product/PRD.md), [Auth & Security](backend/AUTH_AND_SECURITY.md)                                                                       |
| **Authentication, RBAC, API/WS security & threats**                  | [Auth & Security](backend/AUTH_AND_SECURITY.md)                               | [API Specification](backend/API_SPECIFICATION.md), [Database Design](database/DATABASE_DESIGN.md)                                            |
| **Predictions, leaderboard & chat domain services**                  | [Backend Specification](backend/BACKEND_SPECIFICATION.md)                     | [Cricket Engine](backend/CRICKET_ENGINE_AND_SIMULATOR.md), [Data Integrity](database/DATA_INTEGRITY_AND_TRANSACTIONS.md)                     |
| **MatchCycle, `seq`, canonical Delivery, cricket rules & simulator** | [Cricket Engine & Simulator](backend/CRICKET_ENGINE_AND_SIMULATOR.md)         | [Database Design](database/DATABASE_DESIGN.md)                                                                                               |
| **PostgreSQL tables, constraints, indexes & retention**              | [Database Design](database/DATABASE_DESIGN.md)                                | [Cricket Engine](backend/CRICKET_ENGINE_AND_SIMULATOR.md)                                                                                    |
| **Lock order, ACID transactions `T1–T5` & outbox retries**           | [Data Integrity & Transactions](database/DATA_INTEGRITY_AND_TRANSACTIONS.md)  | [Database Design](database/DATABASE_DESIGN.md)                                                                                               |
| **`/ws` protocol, WS auth, envelopes & close codes**                 | [Realtime & WebSocket Spec](realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md) | [Auth & Security](backend/AUTH_AND_SECURITY.md), [Cricket Engine](backend/CRICKET_ENGINE_AND_SIMULATOR.md)                                   |
| **12-step replay/live handoff, pseudocode & outages**                | [Events & Reconnection](realtime/EVENTS_AND_RECONNECTION.md)                  | [Realtime & WebSocket Spec](realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md), [Data Integrity](database/DATA_INTEGRITY_AND_TRANSACTIONS.md) |
| **AI workflows, provider adapters, timeouts & moderation**           | [AI System Specification](ai/AI_SYSTEM_SPECIFICATION.md)                      | [API Specification](backend/API_SPECIFICATION.md), [AI Grounding](ai/AI_GROUNDING_AND_PROMPTS.md)                                            |
| **AI context construction, prompts & evaluation fixtures**           | [AI Grounding & Prompts](ai/AI_GROUNDING_AND_PROMPTS.md)                      | [Cricket Engine](backend/CRICKET_ENGINE_AND_SIMULATOR.md)                                                                                    |
| **Client data ownership, WS cursor & UI state matrix**               | [Frontend Data & Interaction](frontend/FRONTEND_DATA_AND_INTERACTION_SPEC.md) | [API Specification](backend/API_SPECIFICATION.md), [Realtime Spec](realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md)                         |
| **Executable test suites, fixtures & quality gates**                 | [Test Strategy](engineering/TEST_STRATEGY.md)                                 | [Features & Requirements](product/FEATURES_AND_REQUIREMENTS.md)                                                                              |
| **Structured logs, bounded metrics, health & readiness**             | [Logging & Observability](engineering/LOGGING_AND_OBSERVABILITY.md)           | [System Architecture](architecture/SYSTEM_ARCHITECTURE.md)                                                                                   |
| **Deployment topology, probes, backups & runbook**                   | [Infrastructure & Deployment](engineering/INFRASTRUCTURE_AND_DEPLOYMENT.md)   | [System Architecture](architecture/SYSTEM_ARCHITECTURE.md), [Logging & Observability](engineering/LOGGING_AND_OBSERVABILITY.md)              |
| **Phase 0–5 implementation plan & exit gates**                       | [Implementation Roadmap](planning/IMPLEMENTATION_ROADMAP.md)                  | [Open Decisions](planning/OPEN_DECISIONS_AND_RISKS.md)                                                                                       |
| **Decision & risk register (`DEC-01..DEC-13`)**                      | [Open Decisions & Risks](planning/OPEN_DECISIONS_AND_RISKS.md)                | All authoritative specs                                                                                                                      |
| **Documentation consolidation & evidence audit**                     | [Documentation Audit](DOCUMENTATION_AUDIT.md)                                 | Repository inspection                                                                                                                        |

## 3. Status labels

| Label          | Meaning                                                                             |
| -------------- | ----------------------------------------------------------------------------------- |
| `CONFIRMED`    | Explicit mandatory product requirement or approved architectural direction          |
| `RECOMMENDED`  | Technically justified architectural recommendation awaiting formal Phase 0 approval |
| `PROPOSED`     | Concrete, implementable candidate contract/parameter awaiting owner sign-off        |
| `OPEN`         | Selection requiring external evaluation, vendor choice or budget decision           |
| `DEFERRED`     | Intentionally postponed beyond V1 (`P0`/`P1`) scope                                 |
| `OUT OF SCOPE` | Explicitly excluded from the product                                                |
