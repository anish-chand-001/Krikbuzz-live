# Agent and Developer Guidelines

Follow this concise workflow whenever planning, implementing or reviewing changes in **Krikbuzz Live**. Do not duplicate specifications here; read the authoritative document before changing a domain.

## 1. Mandatory reading order

1. Read [README.md](README.md) for current repository state and setup boundaries.
2. Read [docs/README.md](docs/README.md) for the authority map and status labels (`CONFIRMED`, `RECOMMENDED`, `PROPOSED`, `OPEN`, `DEFERRED`, `OUT OF SCOPE`).
3. Read [docs/product/PRD.md](docs/product/PRD.md) before changing product scope, user flows or requirements.
4. Read [docs/product/FEATURES_AND_REQUIREMENTS.md](docs/product/FEATURES_AND_REQUIREMENTS.md) for requirement IDs and traceability.
5. Read [docs/backend/API_SPECIFICATION.md](docs/backend/API_SPECIFICATION.md) and [docs/database/DATABASE_DESIGN.md](docs/database/DATABASE_DESIGN.md) before changing HTTP routes, payloads or schemas.
6. Read [docs/backend/AUTH_AND_SECURITY.md](docs/backend/AUTH_AND_SECURITY.md) before touching authentication, RBAC, rate limits, CORS/CSP or WebSocket security.
7. Read [docs/realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md](docs/realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md) and [docs/realtime/EVENTS_AND_RECONNECTION.md](docs/realtime/EVENTS_AND_RECONNECTION.md) before modifying `/ws` or replay logic.
8. Read [docs/backend/CRICKET_ENGINE_AND_SIMULATOR.md](docs/backend/CRICKET_ENGINE_AND_SIMULATOR.md) before touching scoring, extras, wickets or simulator ticks.
9. Read [docs/ai/AI_SYSTEM_SPECIFICATION.md](docs/ai/AI_SYSTEM_SPECIFICATION.md) and [docs/ai/AI_GROUNDING_AND_PROMPTS.md](docs/ai/AI_GROUNDING_AND_PROMPTS.md) before modifying commentary, Ask or chat moderation.
10. Run all relevant tests from [docs/engineering/TEST_STRATEGY.md](docs/engineering/TEST_STRATEGY.md) and update affected authoritative docs whenever an approved contract changes.

## 2. Hard prohibitions

Agents and developers MUST NOT:

- Invent undocumented API endpoints, response fields or silent breaking changes to PRD §7.1 contracts.
- Treat `PROPOSED` or `OPEN` decisions in [docs/planning/OPEN_DECISIONS_AND_RISKS.md](docs/planning/OPEN_DECISIONS_AND_RISKS.md) as approved without recorded owner sign-off.
- Create duplicate specifications or overlapping Markdown files outside the documented authority map.
- Bypass server-side RBAC, rate limits, moderation checks (`422` / fail-closed `503`) or `MatchSnapshot` row locks.
- Modify database schemas without preserving canonical `Delivery` (`wides`, `no_balls`, `byes`, `leg_byes`, `penalty_runs`), `CHECK` constraints, `ON DELETE RESTRICT` integrity and `OutboxEvent` atomicity.
- Inject simulated deliveries into non-simulator matches or run continuous `/ws` / simulator loops inside serverless HTTP Route Handlers.
- Block ball persistence or WebSocket broadcast on AI commentary calls, or fabricate ungrounded match statistics.
- Claim tests passed, features work at runtime, or benchmarks succeeded without actual execution output.

## 3. Coding & review conventions (`RECOMMENDED`)

- Keep `domain/cricket-engine` 100% pure (zero I/O, DB, HTTP or AI SDK imports).
- Pass explicit PostgreSQL transaction contexts (`tx`) into multi-table repository operations.
- Validate all external inputs (HTTP bodies, query cursors, WS frames, AI provider JSON) with strict schemas at module boundaries.
- Link every PR and test case to its Requirement ID (`AUTH-*`, `SCORE-*`, etc.) and Test ID (`TC-*`, `T01–T17`).
