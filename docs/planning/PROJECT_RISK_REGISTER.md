# Project Risk Register

**Status:** CONFIRMED  
**Purpose:** Register of project risks and mitigations for Krikbuzz Live

---

## Risk Register Overview

| Risk ID | Category | Risk | Likelihood | Impact | Severity | Mitigation | Owner | Status |
|---------|--------|------|------------|--------|----------|------------|-------|--------|
| RISK-001 | Tech | Database constraint violations (135 CHECKs) | Medium | High | High | Comprehensive test suite (TC-SCORE-05); migration validation | Engineering | Open |
| RISK-002 | Tech | WebSocket connection storms | Medium | High | High | 128-frame backpressure; `4010 SLOW_CONSUMER`; connection limiting | Engineering | Open |
| RISK-003 | Tech | Redis outage causing message loss | Low | High | Medium | PostgreSQL tail reconciliation; 2000ms fallback | DevOps | Open |
| RISK-004 | Tech | AI provider failure | Medium | Medium | Medium | Fail-closed (`422`) for moderation; fail-open (`503`) for commentary | ML | Open |
| RISK-005 | Tech | Race conditions in predictions | High | High | High | Database locks via `MatchSnapshot.lastSeq`; serialized submission | Engineering | Open |
| RISK-006 | Tech | Cricket engine edge cases | Medium | High | High | Canonical F-02 delivery tests (11 examples); `FIX-ENG-01-07` validation | Engineering | Open |
| RISK-007 | Sec | JWT token replay after revocation | Low | High | Medium | 4h expiry window; token blacklists in Redis | Security | Open |
| RISK-008 | Sec | WebSocket hijacking | Low | High | Medium | Authenticated handshake; subprotocol validation | Security | Open |
| RISK-009 | Sec | Chat moderation bypass | Low | High | Medium | Fail-closed moderation; content scanning at API boundary | ML/Security | Open |
| RISK-010 | Ops | Hosting misconfiguration | Medium | Medium | Medium | Health checks (`GET /api/health`, `/ready`); runbook drills | DevOps | Open |
| RISK-011 | Ops | Cold start latency | Medium | Low | Low | Pre-warming; edge deployments; connection pooling | DevOps | Open |
| RISK-012 | Ops | CI/CD pipeline failure | Low | Medium | Low | Multi-stage pipeline; rollback procedures | DevOps | Open |
| RISK-013 | Plan | Open decisions remaining | High | Medium | Medium | Phase 0 owner sign-offs required before implementation | PM | Open |

---

## Detailed Risk Analysis

### RISK-001: Database CONSTRAINT Violations

**Category:** Technical - Data Integrity  
**Description:** The `deliveries` table has 135+ CHECK constraints. Invalid combinations (e.g., wides + batterRuns > 0, caught on free hit) will cause transaction failures.  
**Mitigation:**
- TC-SCORE-05 tests all 11 canonical F-02 delivery examples plus FIX-ENG-01..07
- Migration scripts validate constraints before deployment
- Cricket domain engine handles validation before DB write
**Detection:** Transaction rollback logs, validation error traces

### RISK-002: WebSocket Connection Storms

**Category:** Technical - Performance  
**Description:** Sudden influx of WebSocket connections could overwhelm the server, causing OOM or connection queue exhaustion.  
**Mitigation:**
- 128-frame backpressure queue per client
- `4010 SLOW_CONSUMER` close code for slow consumers
- Connection limiting at load balancer level
- Horizontal scaling via multiple server instances
**Detection:** Memory usage alerts; connection count monitoring

### RISK-003: Redis Outage

**Category:** Technical - Availability  
**Description:** Redis failure could disrupt rate limiting and pub/sub, potentially causing chat/message loss.  
**Mitigation:**
- `TC-REDIS-01` validates PostgreSQL tail reconciliation
- Fallback to PostgreSQL polling within 2000ms
- Rate limiting falls back to in-memory (per-instance)
**Detection:** Redis health check failures; message lag monitoring

### RISK-004: AI Provider Failure

**Category:** Technical - AI/ML  
**Description:** AI commentary or moderation provider timeouts or errors could degrade user experience.  
**Mitigation:**
- TC-AI-01: Commentary timeout allows delivery through (<1000ms)
- TC-CHAT-01: Moderation failures return `422` (fail-closed)
- Ask the Match resists prompt injection and abstains on missing facts
- Multiple provider fallback with circuit breaker pattern
**Detection:** AI timeout metrics; moderation rejection rate

### RISK-005: Race Conditions in Predictions

**Category:** Technical - Concurrency  
**Description:** Concurrent prediction requests for same over could cause double-counting or inconsistent leaderboard.  
**Mitigation:**
- `TC-PRED-01`: Race between prediction and ball 1 handling
- Database-level serialization via `MatchSnapshot.lastSeq` locks
- Deterministic resolution with `201` or `409` responses
**Detection:** Duplicate prediction detection; leaderboard audit

### RISK-006: Cricket Engine Edge Cases

**Category:** Technical - Domain  
**Description:** T20 rules and extras handling may have edge cases not covered by canonical tests.  
**Mitigation:**
- Complete F-02 canonical delivery table (11 examples)
- Additional FIX-ENG-01..07 edge case validations
- Property-based testing for exhaustive coverage
**Detection:** Test failures; manual spot-checking

---

## Security Risks

### WebSocket Security (TC-SEC-04, TC-SEC-05)

**Risk:** Event tampering, message injection  
**Mitigation:** 
- Message signature verification
- Sequence number validation
- Auth token validation on each message

### Moderation Failures (TC-SEC-09, TC-SEC-10)

**Risk:** Inappropriate content, information disclosure  
**Mitigation:**
- Fail-closed moderation with `422` response
- pino logging with sensitive data redaction
- Content scanning at API boundary

---

## Operational Risks

### Redis Outage Impact

**Risk:** Rate limiting failure, chat spam  
**Mitigation:**
- PostgreSQL tail reconciliation for critical data
- Per-instance in-memory rate limiting fallback
- Redis clustering with automatic failover

### Deployment Risks

**Risk:** Breaking changes to existing contracts  
**Mitigation:**
- API versioning strategy
- Backward compatibility requirements
- Staging environment testing before production deployment

---

## Resolution Timeline

| Risk ID | Target Resolution | Milestone |
|---------|-------------------|-----------|
| RISK-001 | Phase 2 | TC-SCORE-05 validation |
| RISK-002 | Phase 3 | Load testing (TC-LOAD-01) |
| RISK-003 | Phase 3 | Redis outage test (TC-REDIS-01) |
| RISK-004 | Phase 5 | AI evaluation (EVAL-AI-*) |
| RISK-005 | Phase 4 | Race condition test (TC-PRED-01) |
| RISK-006 | Phase 2 | Engine validation |
| RISK-007-09 | Phase 1-3 | Security tests (TC-SEC-*) |
| RISK-010-12 | Phase 5 | Operational readiness |

---

## Risk Appetite Thresholds

| Severity | Response Time | Escalation |
|----------|---------------|------------|
| High | < 1 hour | Engineering lead |
| Medium | < 24 hours | Team manager |
| Low | < 72 hours | Individual owner |

---

*This register is updated during sprint planning and risk review meetings. All high-severity risks require explicit mitigation validation before phase gates.*
