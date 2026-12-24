# Requirements Traceability Matrix

**Status:** CONFIRMED  
**Purpose:** Links requirement IDs to specifications, APIs, database tables, and test IDs

---

## Overview

This matrix provides full traceability from requirements through implementation to verification, enabling impact analysis and test coverage validation.

---

## Authentication Requirements (AUTH-001..003)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| AUTH-001 | User authentication with Argon2id password hashing | [AUTH_AND_SECURITY.md](../backend/AUTH_AND_SECURITY.md#argon2id) | `POST /api/auth/signup` | `users` (passwordHash) | TC-AUTH-01, TC-AUTH-03 |
| AUTH-002 | JWT token generation (HS256, 4h expiry) | [AUTH_AND_SECURITY.md](../backend/AUTH_AND_SECURITY.md#jwt) | `POST /api/auth/login` | (session) | TC-AUTH-01, TC-AUTH-03 |
| AUTH-003 | Role-based access control | [AUTH_AND_SECURITY.md](../backend/AUTH_AND_SECURITY.md#rbac) | All protected endpoints | `users.role` | TC-ROLE-01, TC-ROLE-02 |

---

## Match Management Requirements (MATCH-001, MATCH-002)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| MATCH-001 | Match listing and retrieval | [API_SPECIFICATION.md](../backend/API_SPECIFICATION.md#matches) | `GET /api/matches` | `matches` | TC-API-02 |
| MATCH-002 | Ball stream endpoint | [API_SPECIFICATION.md](../backend/API_SPECIFICATION.md#balls) | `GET /api/matches/:id/balls` | `deliveries` | TC-API-02, TC-RT-01 |

---

## Scoring Requirements (SCORE-001, SCORE-002)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| SCORE-001 | Delivery scoring with extras and wickets | [CRICKET_ENGINE_AND_SIMULATOR.md](../backend/CRICKET_ENGINE_AND_SIMULATOR.md) | `POST /api/matches/:id/simulate` | `deliveries` | TC-SCORE-01..05 |
| SCORE-002 | Scorecard generation | [API_SPECIFICATION.md](../backend/API_SPECIFICATION.md#scorecard) | `GET /api/matches/:id/scorecard` | `matches`, `deliveries` | TC-API-02 |

---

## Real-time Requirements (LIVE-001, LIVE-002)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| LIVE-001 | WebSocket delivery with sequence replay | [REALTIME_AND_WEBSOCKET_SPECIFICATION.md](../realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md) | `/ws?matchId=...&since=...` | `outbox_events` | TC-RT-01..04 |
| LIVE-002 | Replay/live handoff mechanism | [EVENTS_AND_RECONNECTION.md](../realtime/EVENTS_AND_RECONNECTION.md) | `/ws` | `match_snapshots` | TC-RT-01..04 |

---

## Predictions Requirements (PRED-001, PRED-002)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| PRED-001 | Prediction submission serialization | [FEATURES_AND_REQUIREMENTS.md](../product/FEATURES_AND_REQUIREMENTS.md) | `POST /api/matches/:id/predictions` | `predictions` | TC-PRED-01 |
| PRED-002 | Over-completion settlement | [FEATURES_AND_REQUIREMENTS.md](../product/FEATURES_AND_REQUIREMENTS.md) | (background worker) | `predictions`, `leaderboard` | TC-PRED-02 |

---

## Chat Requirements (CHAT-001)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| CHAT-001 | Rate-limited chat with AI moderation | [FEATURES_AND_REQUIREMENTS.md](../product/FEATURES_AND_REQUIREMENTS.md) | `POST /api/matches/:id/chat` | `chat_messages` | TC-CHAT-01 |

---

## AI Requirements (AI-001, AI-002, AI-003)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| AI-001 | Real-time commentary generation | [AI_SYSTEM_SPECIFICATION.md](../ai/AI_SYSTEM_SPECIFICATION.md) | (async worker) | `work_items` | TC-AI-01 |
| AI-002 | Ask the Match Q&A | [AI_SYSTEM_SPECIFICATION.md](../ai/AI_SYSTEM_SPECIFICATION.md) | `POST /api/matches/:id/ask` | (none - direct response) | (EVAL-AI-*) |
| AI-003 | AI moderation for chat | [AI_SYSTEM_SPECIFICATION.md](../ai/AI_SYSTEM_SPECIFICATION.md) | (internal) | (none - moderation layer) | TC-CHAT-01 |

---

## Profile Requirements (PROFILE-001)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| PROFILE-001 | User profile management | [FEATURES_AND_REQUIREMENTS.md](../product/FEATURES_AND_REQUIREMENTS.md) | `GET/POST /api/profile` | `users` | (to be defined) |

---

## Admin Requirements (ADMIN-001)

| Req ID | Description | Specification | API Endpoint | DB Table | Test ID |
|--------|-------------|---------------|--------------|----------|---------|
| ADMIN-001 | Admin simulation controls | [FEATURES_AND_REQUIREMENTS.md](../product/FEATURES_AND_REQUIREMENTS.md) | `POST /api/matches/:id/simulate` | `matches` | TC-ROLE-01 |

---

## Security Requirements (Derived from TC-SEC-*)

| Test ID | Security Concern | Reference | Mitigation |
|---------|------------------|-----------|------------|
| TC-SEC-01 | Brute force protection | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | Redis rate limiting |
| TC-SEC-02 | Unauthenticated JWT rejection | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | JWT validation middleware |
| TC-SEC-03 | WebSocket token rejection | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | WS handshake auth |
| TC-SEC-04 | Insecure deserialization | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | Schema validation |
| TC-SEC-05 | Event tampering | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | Event signatures |
| TC-SEC-06 | Session fixation | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | Secure cookie settings |
| TC-SEC-07 | Authorization bypass | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | RBAC enforcement |
| TC-SEC-08 | CSRF | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | Same-site cookies |
| TC-SEC-09 | XSS | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | Output encoding |
| TC-SEC-10 | Information disclosure | [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md) | pino redaction |

---

*Note: Test IDs `EVAL-AI-01` through `EVAL-AI-10` are defined in AI evaluation suite. Test IDs `TC-API-01` through `TC-API-04` are defined in API contract tests.*
