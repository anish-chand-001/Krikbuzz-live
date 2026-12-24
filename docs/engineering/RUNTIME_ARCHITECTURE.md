# Krikbuzz Live - Runtime Architecture

## System Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                        CLIENT (React/Next.js)                        │
│  ┌─────────────┐  ┌──────────────┐  ┌───────────────────────────┐  │
│  │  Dashboard  │  │  Match View  │  │  Admin/Simulator Panel    │  │
│  │             │  │              │  │                           │  │
│  └──────┬──────┘  └──────┬───────┘  └─────────────┬─────────────┘  │
└─────────┼────────────────┼───────────────────────┼─────────────────┘
          │                │                       │
          │                │ WebSocket Connection │
          │                │     (WSS in prod)    │
          ▼                ▼                       │
┌─────────────────────────────────────────────────────────────────────┐
│                    Next.js API Routes (Serverless)                  │
│  ┌─────────────┐  ┌──────────────┐  ┌───────────────────────────┐  │
│  │  /api/*     │  │  /ws         │  │  /health                 │  │
│  │  (REST)     │  │  (Socket.IO)│  │                           │  │
│  └──────┬──────┘  └──────┬───────┘  └───────────────────────────┘  │
│          │                │                                    ▲  │
│          │                │         Event Broadcast              │  │
│          │                └────────────────────────────────────┘  │
└─────────┼─────────────────────────────────────────────────────────┘
          │
          │ PostgreSQL (Primary)
          ▼
┌─────────────────────────────────────────────────────────────────────┐
│                         DATABASE (PostgreSQL)                     │
│  ┌─────────────┐  ┌──────────────┐  ┌──────────────┬──────────────┐ │
│  │  matches    │  │  deliveries  │  │  outbox    │  players     │ │
│  │  teams      │  │  outboxEvent│  │             │  predictions │ │
│  │  innings    │  │  sequences   │  │             │              │ │
│  └──────┬──────┘  └──────┬───────┘  └──────┬───────┴──────────────┘ │
│         │                │                 │                        │
│         └────────────────┼─────────────────┼────────────────────────┘
│                          │                 │
│                   ┌──────▼─────────────────▼──────┐               │
│                   │         PUB/SUB (Redis)       │               │
│                   └───────────────────────────────┘               │
└─────────────────────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    REDIS (Rate Limiting & Cache)                    │
│  ┌─────────────┐  ┌──────────────┐  ┌───────────────────────────┐  │
│  │  Rate Limit │  │  WebSocket   │  │  Event Cache              │  │
│  │  Store      │  │  PubSub      │  │  (replay optimization)    │  │
│  └─────────────┘  └──────────────┘  └───────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

## Request Lifecycle

### HTTP Request Flow

```
1. Client Request
   ↓
2. Next.js Edge/Server Runtime
   ↓
3. Security Headers Applied (CSP, HSTS, X-Content-Type-Options)
   ↓
4. Rate Limiter Check (Redis-backed)
   │   ├─ 429: Too Many Requests (with Retry-After)
   │   └─ 200: Continue
   ↓
5. Input Validation (Zod Schema)
   │   ├─ 400: Invalid Input
   │   └─ 200: Continue
   ↓
6. Authentication (if required)
   │   ├─ 401: Unauthorized
   │   └─ 200: Continue with user context
   ↓
7. Business Logic (Pure Domain Functions)
   ↓
8. Database Transaction
   │   ├─ Outbox Event Insert
   │   └─ Data Persistence
   ↓
9. WebSocket Broadcast (if applicable)
   ↓
10. Response JSON
```

### WebSocket Connection Flow

```
Client Connect
   ↓
WebSocket Upgrade
   ↓
Authenticate (JWT in query or header)
   ↓
Join Match Room
   ↓
Send last seen sequence
   ↓
Replay missed events
   ↓
Subscribe to match events channel
   ↓
Real-time delivery updates
```

## Components Architecture

### 1. Next.js Application Server

**Entry Point:** `src/app/layout.tsx`

**Providers:**

- QueryClientProvider (TanStack Query)
- React Query Devtools (dev mode only)
- WebSocket Provider
- Theme Provider

**Middleware:**

- Authentication middleware
- Rate limiting middleware
- CORS headers

### 2. Database Layer

**Connection Pool:** Configured with:

```typescript
{
  max: 20,
  min: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
}
```

**Transaction Pattern:**

```typescript
export async function withTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return await db.transaction(fn);
}
```

### 3. Cricket Engine (Pure Functions)

**Architecture:**

- Located in `src/lib/cricket-engine.ts`
- Zero external dependencies
- 100% testable in isolation

**Key Functions:**

```typescript
// Scoring is stateless
function scoreDelivery(delivery: Delivery): ScoredDelivery;
function applyWicket(match: Match, delivery: Delivery): MatchResult;
function calculateInningsStats(deliveries: ScoredDelivery[]): InningsStats;
```

### 4. Simulator

**Purpose:** Generate demo deliveries for development/testing

**Architecture:**

```typescript
// src/lib/simulator.ts
class Simulator {
  private interval: NodeJS.Timeout | null = null;

  start(matchId: string, callback: (delivery: ScoredDelivery) => void) {
    this.interval = setInterval(() => {
      const delivery = generateRandomDelivery();
      const scored = scoreDelivery(delivery);
      callback(scored);
    }, 3000); // 3 seconds
  }

  stop() {
    if (this.interval) clearInterval(this.interval);
  }
}
```

### 5. WebSocket Server

**Implementation:** Built-in Next.js WebSocket route (`/api/ws/route.ts`)

**Features:**

- Room-based subscriptions
- Sequence number tracking
- Automatic reconnection
- Event replay on join

**Message Format:**

```typescript
interface WSEvent {
  type: 'ball' | 'wicket' | 'innings' | 'match';
  sequence: number;
  data: Delivery | Wicket | Innings | Match;
  timestamp: string; // ISO 8601
}
```

## Data Store Design

### Delivery Table (Canonical Source of Truth)

```sql
CREATE TABLE delivery (
  match_id UUID REFERENCES match(id) ON DELETE RESTRICT,
  innings_number SMALLINT,
  ball_number SMALLINT CHECK (ball_number BETWEEN 1 AND 120),
  sequence BIGSERIAL, -- Global sequence for replay

  batter VARCHAR(100) NOT NULL,
  bowler VARCHAR(100) NOT NULL,
  runs SMALLINT CHECK (runs IN (0, 1, 2, 3, 4, 5, 6)),

  -- Extras breakdown (REQUIRED - never aggregated)
  wides SMALLINT DEFAULT 0 CHECK (wides >= 0),
  no_balls SMALLINT DEFAULT 0 CHECK (no_balls >= 0),
  byes SMALLINT DEFAULT 0 CHECK (byes >= 0),
  leg_byes SMALLINT DEFAULT 0 CHECK (leg_byes >= 0),
  penalty_runs SMALLINT DEFAULT 0 CHECK (penalty_runs >= 0),

  wicket_type VARCHAR(50) CHECK (wicket_type IN ('bowled', 'caught', 'lbw', 'stumped', 'run_out', 'hit_wicket', 'handled_ball', 'obstructing_the_guidelines', 'timed_out')),
  wicket_player VARCHAR(100),

  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

  PRIMARY KEY (match_id, innings_number, ball_number)
);
```

### Outbox Event Table

```sql
CREATE TABLE outbox_event (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence BIGSERIAL UNIQUE, -- Global ordering
  match_id UUID NOT NULL,
  event_type VARCHAR(20) NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

### Indexes

```sql
-- For replay queries
CREATE INDEX idx_outbox_sequence ON outbox_event(sequence);
CREATE INDEX idx_outbox_match_seq ON outbox_event(match_id, sequence);

-- For real-time queries
CREATE INDEX idx_delivery_sequence ON delivery(sequence);
CREATE INDEX idx_delivery_match_innings ON delivery(match_id, innings_number);
```

## Security Architecture

### Authentication Flow

```
Login Request
   ↓
Rate Limit Check (10/15min)
   ↓
Validate Credentials
   ↓
Argon2id Password Hash
   ↓
JWT Create (HS256, 4h)
   ↓
HttpOnly, Secure, SameSite=Strict Cookie
   ↓
Response + Set-Cookie Header
```

### Session Validation

```typescript
// On each protected request
const token = request.cookies.get('auth_token')?.value;
const payload = jwt.verify(token, JWT_SECRET);
const user = await getUser(payload.userId); // From DB
```

### Rate Limiting

| Endpoint              | Limit | Window | Strategy       |
| --------------------- | ----- | ------ | -------------- |
| POST /api/auth/login  | 10    | 15 min | Sliding window |
| POST /api/auth/signup | 5     | 15 min | Sliding window |
| POST /api/chat        | 5     | 10 s   | Sliding window |
| All /api/\*           | 100   | 60 s   | Sliding window |

### Headers (Set via next.config.ts)

```typescript
{
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;",
  'X-XSS-Protection': '1; mode=block',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
}
```

## Performance Considerations

### Connection Pooling

- PostgreSQL: max 20 connections
- Redis: min 5 connections
- WebSocket: no limit (handled by server)

### Caching Strategy

| Cache Type | Key Pattern                  | TTL      | Use Case                       |
| ---------- | ---------------------------- | -------- | ------------------------------ |
| Redis      | `rate:${userId}:${endpoint}` | Variable | Rate limiting                  |
| In-Memory  | `match:${id}:deliveries`     | 30s      | Recent deliveries              |
| Browser    | —                            | 5min     | API responses (TanStack Query) |

### Broadcast Optimization

```typescript
// Batch events before broadcast
function broadcastEvents(events: OutboxEvent[]) {
  const message = {
    type: 'batch',
    deliveries: events.map(e => ({
      sequence: e.sequence,
      ...e.payload,
    })),
  };
  wss.to(`match:${matchId}`).send(JSON.stringify(message));
}
```

## Error Handling

### HTTP Errors

| Status | Code                  | Meaning                 |
| ------ | --------------------- | ----------------------- |
| 400    | `INVALID_INPUT`       | Zod validation failed   |
| 401    | `UNAUTHORIZED`        | Missing/invalid JWT     |
| 403    | `FORBIDDEN`           | RBAC check failed       |
| 429    | `RATE_LIMITED`        | Too many requests       |
| 503    | `SERVICE_UNAVAILABLE` | Rate limiter/Redis down |

### WebSocket Errors

```typescript
send({
  type: 'error',
  code: 'AUTH_FAILED',
  message: 'Invalid token',
});
```

## Monitoring & Observability

### Logs (Pino)

```typescript
logger.info(
  {
    reqId: request.id,
    userId: user?.id,
    endpoint: request.url,
    duration: Date.now() - startTime,
  },
  'Request completed'
);
```

### Audit Events

```typescript
auditLogger.info({
  event: 'LOGIN_ATTEMPT',
  ip: request.ip,
  userId: user?.id,
  success: true,
});
```

### Health Check

```
GET /api/health
{
  "status": "healthy",
  "database": {
    "connected": true,
    "latencyMs": 3
  },
  "redis": {
    "connected": true,
    "latencyMs": 1
  },
  "memory": {
    "usedMB": 125,
    "totalMB": 512
  }
}
```

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
