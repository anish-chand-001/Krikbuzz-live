# Krikbuzz Live: a live cricket match centre with AI

> **Repository status (implemented locally; deployment and some database-backed flows remain unverified):** This repository contains a Next.js/TypeScript application, PostgreSQL/Drizzle schemas and migrations, cricket engine, delivery/outbox/work-item services, realtime server, admin AI Lab, and Gnani provider integration. See the implementation reports and `tasks/plan.md` for dated evidence. Do not treat a historical report as a current live verification.

---

## 1. What Krikbuzz Live is & the problem it solves

Krikbuzz Live is an interactive, real-time cricket match centre combining authoritative ball-by-ball scoring, resilient live replay, over-level predictions, competitive leaderboards, moderated fan discussion and grounded AI match intelligence.

Live cricket followers frequently suffer from fragmented scoreboards, noisy unmoderated chats, lost updates on mobile disconnects, and AI assistants that fabricate player statistics. Krikbuzz Live solves this by pairing a pure deterministic cricket engine and ACID PostgreSQL delivery history with race-free WebSocket replay and snapshot-grounded AI.

## 2. Planned core capabilities

- **Authoritative Cricket Engine & Demo Simulator (`P0`)**: Continuously simulated T20 match (`matchId = "demo"`, `<= 3s` tick cadence) flowing through one pure scoring engine shared with future licensed real-world data feeds.
- **Realtime Match Centre & Replay (`P0`)**: `/ws?matchId=<id>&since=<seq>` delivering ordered `type: "ball"` events (`<= 1000 ms` target) and recovering missed deliveries across network drops and cycle rollovers without gaps or duplicates.
- **Over Predictions & Leaderboard (`P0`)**: Fans predict upcoming overs (`0-5`, `6-10`, `11+`) before ball 1 commits (`10` exact / `3` adjacent / `0` opposite points), ranked per match cycle.
- **Moderated Fan Chat (`P0`)**: Match-scoped chat enforcing `5 messages / 10s / user`, HTTP `422` rejection for policy abuse and fail-closed `503` on moderation provider outage.
- **AI Match Companion (`P0`)**: Asynchronous ball-by-ball commentary (never blocking ball delivery) and grounded **Ask the Match** Q&A tied to verified match snapshots.
- **Scorecards & Admin Operations (`P0`/`P1`)**: Full batting/bowling/extras/FOW/partnership scorecards and server-enforced `admin` simulator controls (`start`, `pause`, `resume`, `status`).

## 3. Target technology stack (`CONFIRMED` / `PROPOSED` — not yet installed)

- **Unified Codebase (`CONFIRMED`)**: Next.js + TypeScript (React frontend, HTTP Route Handlers, shared pure cricket engine and domain services).
- **Persistent Runtimes (`RECOMMENDED`)**: Long-lived Node.js processes for the `/ws` Realtime server and Simulator/Background Worker alongside Next.js HTTP.
- **Database (`RECOMMENDED`)**: PostgreSQL 15+ (authoritative match state, deliveries, predictions, chat, outbox & work items).
- **Cache / Fanout (`PROPOSED`, optional)**: Redis 7+ for Pub/Sub multi-instance hints, sliding-window rate limits and revoked-JWT checks.
- **Security (`PROPOSED`)**: Argon2id password hashing, `HS256` JWTs with `kid` rotation and `UserSession` revocation, Bearer header auth.
- **AI (`OPEN` vendor)**: Provider-independent `TextGenerationAdapter` and `ModerationAdapter` (e.g. Gemini or Groq pending evaluation).

## 4. High-level architecture

```text
Browser ──(HTTP + Bearer JWT)──▶ Next.js Web/API Runtime ──▶ PostgreSQL (Authoritative Store)
   │                                       │                         ▲
   └──────(WebSocket /ws)──────▶ Persistent Realtime Runtime ────────┤
                                           ▲                         │
                                  (Outbox / Redis PubSub)            │
                                           │                         │
                                 Simulator & Worker Runtime ─────────┘
                                           │
                                           ▼
                                  AI Provider Adapters
```

## 5. Repository structure

```text
.
├── AGENTS.md                  # AI coding agent & developer rules
├── README.md                  # Project entry point (this file)
└── docs/
    ├── README.md              # Central documentation index & authority map
    ├── DOCUMENTATION_AUDIT.md # Readiness audit & cleanup record
    ├── product/               # PRD & requirement traceability matrix
    ├── architecture/          # System runtime & module/data-flow specs
    ├── backend/               # API contracts, Auth/Security, Backend & Cricket Engine
    ├── database/              # Relational schema & transaction/outbox integrity
    ├── realtime/              # /ws contract & 12-step replay/live handoff
    ├── ai/                    # AI workflows, provider policy, grounding & evaluation
    ├── frontend/              # Match centre client state & interaction spec
    ├── engineering/           # Test strategy, observability & deployment/runbook
    └── planning/              # Implementation roadmap & open decisions (DEC-01..13)
```

## 6. Local development, environment, test & build status

The project has a `package.json` and executable local test/type-check/build scripts. Runtime database validation still requires an isolated development database URL; do not run migrations against production.

### Planned environment variables (placeholders only — never commit real secrets)

```env
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/krikbuzz_live
REDIS_URL=redis://localhost:6379
JWT_ACTIVE_KID=k1
JWT_SIGNING_KEYS={"k1":"REPLACE_WITH_BASE64URL_32_BYTE_SECRET"}
AI_PROVIDER_API_KEY=REPLACE_WITH_SERVER_SIDE_PROVIDER_KEY
ALLOWED_ORIGINS=http://localhost:3000
```

### Local setup & commands

1. Provision PostgreSQL 15+ (and optional Redis 7+) and set `.env.local` using the placeholders above.
2. Install dependencies with `pnpm install`.
3. Run `pnpm type-check`, `pnpm test`, and `pnpm build`.
4. Configure an isolated development database before running migrations or database-backed integration tests. Start the Next.js app, realtime runtime, and worker processes as described in [deployment & runbook](docs/engineering/INFRASTRUCTURE_AND_DEPLOYMENT.md).

## 7. Key documentation links

- **Start here**: [Documentation Index](docs/README.md) & [Agent Rules](AGENTS.md)
- **Product & Acceptance**: [PRD](docs/product/PRD.md) | [Features & Traceability](docs/product/FEATURES_AND_REQUIREMENTS.md)
- **Contracts & Engine**: [API Specification](docs/backend/API_SPECIFICATION.md) | [Cricket Engine & Simulator](docs/backend/CRICKET_ENGINE_AND_SIMULATOR.md)
- **Realtime & DB**: [Events & Reconnection](docs/realtime/EVENTS_AND_RECONNECTION.md) | [Database Design](docs/database/DATABASE_DESIGN.md)
- **Security & AI**: [Auth & Security](docs/backend/AUTH_AND_SECURITY.md) | [AI System Specification](docs/ai/AI_SYSTEM_SPECIFICATION.md)
- **Decisions & Plan**: [Open Decisions & Risks](docs/planning/OPEN_DECISIONS_AND_RISKS.md) | [Implementation Roadmap](docs/planning/IMPLEMENTATION_ROADMAP.md)

## 8. Scope & known limitations

- **Implementation status**: application source, database schemas/migrations, and automated tests exist. Runtime database and deployment claims remain limited to the evidence recorded in the implementation reports.
- **Pending approvals**: Phase 0 owner sign-off is required for `PROPOSED`/`OPEN` decisions `DEC-01` through `DEC-13` (notably `DEC-05` hosting, `DEC-06` AI provider, `DEC-10` RPO/RTO & load budgets).
- **Explicit exclusions**: No betting/gambling/payments, no unlicensed cricket data feeds, no ungrounded AI statistics, and no Express/FastAPI split backend.
