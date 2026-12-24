# MASTER IMPLEMENTATION PLAN

**Status:** CONFIRMED  
**Scope:** Comprehensive implementation roadmap covering the entire product from Phase 1 foundation to a fully functional, tested, deployable V1 hackathon product

---

## Executive Summary

This document provides the complete implementation roadmap for Krikbuzz Live, a unified Next.js + TypeScript cricket match centre with real-time WebSocket delivery, PostgreSQL persistence, and AI-powered features. The implementation follows a strict 5-phase approach with quality gates validated by executable test suites.

**Architecture Summary:**
- **Frontend:** Next.js App Router with TypeScript, React Server Components
- **Backend:** PostgreSQL (Drizzle ORM) + WebSocket (ws) + Redis (rate-limiting)
- **Security:** Argon2id passwords, HS256 JWT (4h expiry), RBAC, moderation fail-closed
- **Real-time:** Sequence-numbered deliveries with replay capability
- **AI:** Commentary, Ask the Match, moderation via provider adapters

---

## Phase 1 — Foundation, Auth & Schema

### Objective
Establish the foundational architecture, database schema, and authentication system.

### Key Deliverables
1. **Repository Structure**
   - Unified Next.js + TypeScript project structure
   - `web/` - Frontend application entry point
   - `realtime/` - WebSocket server entry point  
   - `worker/` - Background job entry point
   - `domain/*` - Shared pure TypeScript modules

2. **Database Layer**
   - PostgreSQL migrations implementing [DATABASE_DESIGN.md](../database/DATABASE_DESIGN.md)
   - Seed data for `"demo"` match environment (teams, players, initial match state)
   - 135+ CHECK constraints on `Delivery` table

3. **Authentication**
   - `POST /api/auth/signup` - User registration with Argon2id hashing
   - `POST /api/auth/login` - JWT token generation (HS256, 4h expiry)
   - `POST /api/auth/logout` - Token revocation
   - RBAC roles: `fan`, `admin`

4. **Health Endpoints**
   - `GET /api/health` - Basic health check
   - `GET /api/ready` - Readiness check
   - `GET /api/matches` - Match listing

### Quality Gates
- TC-AUTH-01 through TC-AUTH-04 (authentication flows)
- TC-ROLE-01 through TC-ROLE-02 (RBAC validation)
- TC-API-01 through TC-API-02 (health endpoints)
- TC-SEC-01 through TC-SEC-03 (security baseline)

---

## Phase 2 — Pure Cricket Engine & Demo Simulator

### Objective
Implement the core cricket domain engine and simulator infrastructure.

### Key Deliverables
1. **Domain Engine (`domain/cricket-engine`)**
   - Pure TypeScript functions (zero I/O)
   - `F-02` canonical delivery validation (135 CHECK constraints)
   - `F-05` T20 ruleset implementation
   - Extras handling: wides, no-balls, byes, leg-byes, penalty runs
   - Wicket types: bowled, caught, run-out, lbw, etc.

2. **Delivery Service**
   - Transactional delivery persistence
   - Sequence number assignment (`lastSeq`)
   - `MatchSnapshot` row locking

3. **Simulator Infrastructure**
   - Lease-based simulator worker orchestration
   - T5 test ID: `<= 3s` tick cadence
   - Cycle management for T20 overs

4. **API Endpoints**
   - `GET /api/matches/:id/balls` - Ball stream
   - `GET /api/matches/:id` - Match details
   - `GET /api/matches/:id/scorecard` - Scorecard view
   - `POST /api/matches/:id/simulate` - Simulator control

### Quality Gates
- TC-SCORE-01 through TC-SCORE-05
- TC-SEQ-01 through TC-SEQ-02
- TC-SIM-01
- TC-API-03

---

## Phase 3 — Realtime Replay & Live Handoff

### Objective
Implement WebSocket infrastructure with replay capability and Redis integration.

### Key Deliverables
1. **WebSocket Server (`/ws`)**
   - Authentication handshake with JWT validation
   - Event envelope format with sequence numbers
   - 12-step replay/live handoff (`REPLAYING` → `LIVE`)
   - Backpressure limits (128-frame queue, `4010 SLOW_CONSUMER`)

2. **Outbox Pattern**
   - PostgreSQL outbox for reliable event publishing
   - Redis Pub/Sub hints (optional)
   - `2000 ms` PostgreSQL tail reconciliation

3. **Replay Logic**
   - `since` parameter for replay from specific sequence
   - Validation for expired/invalid cursors
   - Zero-delta reconciliation across disconnects

4. **Redis Integration**
   - Rate limiting via `rate-limiter-flexible`
   - Session storage and pub/sub
   - Automatic recovery from Redis outages

### Quality Gates
- TC-RT-01 through TC-RT-04
- TC-REDIS-01
- TC-SEC-04 through TC-SEC-05
- TC-LOAD-01 through TC-LOAD-02

---

## Phase 4 — Predictions, Leaderboard & Moderated Chat

### Objective
Implement fan engagement features with proper serialization and moderation.

### Key Deliverables
1. **Predictions System**
   - Serialized prediction submission (over-level granularity)
   - Settlement worker for over completion (T3)
   - Race condition handling for ball 1 of over

2. **Leaderboard**
   - Cycle-scoped ranking (`RANK-001`)
   - Points calculation: 6-10 runs = 10 pts, 0-5/11+ = 3 pts

3. **Fan Chat**
   - Rate-limited post endpoint (T4)
   - AI moderation via provider adapters
   - Fail-closed behavior: `422` for moderation failures

4. **API Endpoints**
   - `POST /api/matches/:id/predictions` - Submit prediction
   - Chat message endpoints

### Quality Gates
- TC-PRED-01 through TC-PRED-02
- TC-CHAT-01
- TC-API-04
- TC-SEC-07 through TC-SEC-08, TC-SEC-10
- TC-LOAD-03

---

## Phase 5 — AI Commentary, Ask the Match & Operational Release

### Objective
Complete the AI capabilities and prepare for operational deployment.

### Key Deliverables
1. **AI Infrastructure**
   - `domain/ai` module with provider adapters
   - Asynchronous `WorkItem(commentary)` queue processing
   - Grounded `POST /api/matches/:id/ask` endpoint
   - Prompt injection protection

2. **Observability**
   - pino structured logging with sensitive data redaction
   - Metrics and alerting dashboards
   - Runbook documentation and drills

3. **Frontend Integration**
   - Live scoreboard with WebSocket updates
   - Commentary display and chat interface
   - Prediction submission UI

4. **Release Preparation**
   - Security audit completion
   - Performance benchmarking
   - Deployment pipeline configuration

### Quality Gates
- TC-AI-01
- EVAL-AI-01 through EVAL-AI-10
- Full regression suite (TC-SEC-01 through TC-SEC-10)

---

## Critical Path Dependencies

The implementation follows a strict dependency chain:

```
Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5
    ↓         ↓         ↓         ↓         ↓
  Auth + DB  Engine   Realtime  Engage   AI
```

Each phase must pass its quality gates before the next begins. Phase 0 requires owner sign-off on all `PROPOSED` decisions before any implementation starts.

---

## Risk Mitigations

1. **Database Constraints:** The 135+ CHECK constraints on `Delivery` table are immutable - any schema change requires migration validation
2. **WebSocket Security:** All connections require authenticated JWT; unauthenticated connections receive `4001 UNAUTHORIZED`
3. **Redis Outages:** PostgreSQL tail reconciliation ensures no balls are lost during Redis failures
4. **AI Failures:** Moderation/Ask fail-closed (`422`) for safety; commentary timeout allows balls through
5. **Race Conditions:** Database-level `MatchSnapshot.lastSeq` locks prevent duplicate deliveries

---

## Test Strategy Alignment

All deliverables align with [docs/engineering/TEST_STRATEGY.md](TEST_STRATEGY.md):
- Identity tests (TC-AUTH-01 through TC-AUTH-04)
- Cricket engine tests (TC-SCORE-01 through TC-SCORE-05)
- Sequence tests (TC-SEQ-01 through TC-SEQ-02)
- Realtime tests (TC-RT-01 through TC-RT-04)
- Redis outage tests (TC-REDIS-01)
- Simulator tests (TC-SIM-01)
- Prediction tests (TC-PRED-01 through TC-PRED-02)
- Chat tests (TC-CHAT-01)
- AI tests (TC-AI-01)
- Security tests (TC-SEC-01 through TC-SEC-10)
- API contract tests (TC-API-01 through TC-API-04)
- Load/performance targets (TC-LOAD-01 through TC-LOAD-03)

---

## Non-Goals (V2+ scope)

- Multiplayer concurrent matches
- Tournament brackets
- Video/streaming integration
- Mobile app (PWA only)
- Payment integrations
- Historical match archiving
- Advanced statistics (WARP, DRS)

---

*This document supersedes [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md) with full implementation details and test alignment.*