# Krikbuzz Live - Module Boundaries

## Overview

This document defines the module boundaries and dependency rules that enforce separation of concerns, testability, and prevent circular dependencies in the krikbuzz-live codebase.

## Hard Rules

1. **Domain/cricket-engine** must remain 100% pure (zero I/O, DB, HTTP, or AI SDK imports)
2. All external inputs must be validated with strict schemas at module boundaries
3. PostgreSQL transactions must be passed explicitly into multi-table repository operations
4. Rate limits use fail-closed `503` responses, not bypassed
5. MatchSnapshot row locks must be preserved

## Core Modules

### 1. Database Schema Module

**Location:** `src/database/`

| Module                 | Exports                                                       | Dependencies | Rules                      |
| ---------------------- | ------------------------------------------------------------- | ------------ | -------------------------- |
| `schema/index.ts`      | All schema types                                              | None         | Re-exports only            |
| `schema/match.ts`      | Tables: team, venue, player, match, innings, playerMatchStats | None         | CHECK constraints enforced |
| `schema/delivery.ts`   | Tables: delivery, outboxEvent                                 | None         | 135+ CHECK constraints     |
| `schema/prediction.ts` | Tables: prediction                                            | None         | Status enum only           |
| `index.ts`             | pool, drizzle, withTransaction                                | schema/\*    | Connection management      |

**Boundary:** Schema module cannot import from `lib/`, `app/`, or `components/`. It defines the type system.

### 2. Environment Module

**Location:** `src/lib/env.ts`

| Function     | Input         | Output           | Rules                      |
| ------------ | ------------- | ---------------- | -------------------------- |
| `env` object | `process.env` | Validated config | Zod schema validation      |
| `safeParse`  | Raw env       | Result<T>        | Never throw, return result |

**Boundary:** Must be imported before any other module. All other modules get configuration from this object.

### 3. Logger Module

**Location:** `src/lib/logger.ts`

| Export        | Purpose         | Rules           |
| ------------- | --------------- | --------------- |
| `logger`      | General logging | JSON structured |
| `auditLogger` | Security audit  | Separate stream |

**Rules:**

- Never log sensitive data (password, token, apiKey, etc.)
- Audit events go to separate stream
- Request IDs must be included in all logs

### 4. Rate Limiter Module

**Location:** `src/lib/rate-limiter.ts`

```typescript
// Rate limits
export const loginLimiter: RateLimitLimiter; // 10/15min
export const signupLimiter: RateLimitLimiter; // 5/15min
export const chatLimiter: RateLimitLimiter; // 5/10s
export const apiLimiter: RateLimitLimiter; // 100/60s
```

**Boundary Rules:**

- Must be called at route handler entry
- Returns 429 with Retry-After header on limit
- Redis must be available (fail-closed)

## Application Modules

### 5. Auth Module

**Location:** `src/lib/auth/`

| File            | Purpose          | Input Validation    |
| --------------- | ---------------- | ------------------- |
| `hash.ts`       | Password hashing | N/A                 |
| `tokens.ts`     | JWT creation     | payload: zod object |
| `middleware.ts` | Auth guard       | token: Bearer JWT   |

**Boundary Rules:**

- Login route imports rate-limiter and hash
- Never store passwords in plain text
- JWT must be HS256 with 4h TTL

### 6. Cricket Engine Module

**Location:** `src/lib/cricket-engine.ts` (pure)

**CRITICAL:** This module must NOT import:

- `pg` or any database client
- `fs` or file system
- `http` or `ws`
- OpenAI or AI SDK
- Any logging or rate-limiting utilities

**Exports:**

```typescript
// Types
export type DeliveryInput = {
  batter: string;
  bowler: string;
  runs: 0 | 1 | 2 | 3 | 4 | 6;
  wicket?: WicketType;
  extras?: {
    wide?: boolean;
    no_ball?: boolean;
    bye?: number;
    leg_bye?: number;
    penalty?: number;
  };
};

// Pure functions
export function scoreDelivery(input: DeliveryInput): ScoredDelivery;
export function validateDelivery(input: unknown): DeliveryInput;
export function applyExtras(delivery: Delivery, extras: Extras): ScoredDelivery;
export function checkWicket(ball: number, wicketType: WicketType): Wicket;
export function calculateOverStats(deliveries: ScoredDelivery[]): OverStats;
export function isFour(delivery: ScoredDelivery): boolean;
export function isSix(delivery: ScoredDelivery): boolean;
```

**Boundary Rules:**

- All scoring logic must go through this module
- No side effects - returns new objects only
- Must handle all delivery types: runs, wickets, wides, no-balls, byes, leg-byes, penalty runs

### 7. Simulator Module

**Location:** `src/lib/simulator.ts`

| Function             | Purpose                   | Output           |
| -------------------- | ------------------------- | ---------------- |
| `generateDelivery()` | Random delivery generator | DeliveryInput    |
| `tick()`             | Match simulation tick     | ScoredDelivery[] |

**Boundary:** Uses cricket-engine for scoring, writes to database via repository pattern.

### 8. Repository Module

**Location:** `src/database/repositories/` (to be created)

| Repository              | Tables                    | Transaction |
| ----------------------- | ------------------------- | ----------- |
| `matchRepository.ts`    | matches, innings          | ✓           |
| `deliveryRepository.ts` | deliveries, outbox        | ✓           |
| `playerRepository.ts`   | players, playerMatchStats | ✓           |

**Boundary Rules:**

- All repository methods accept optional `tx` parameter
- Atomic operations wrap multiple tables in single transaction
- Use `withTransaction` helper from `index.ts`

### 9. WebSocket Module

**Location:** `src/lib/realtime/`

| File           | Purpose      | Input Validation |
| -------------- | ------------ | ---------------- |
| `websocket.ts` | Server setup | Upgrade header   |
| `events.ts`    | Event types  | Message schema   |
| `replay.ts`    | Event replay | Sequence numbers |

**Boundary Rules:**

- Events stored in outbox table for replay
- Sequence numbers mandatory for all deliveries
- Replay uses: `SELECT * FROM outbox WHERE sequence > :lastSeen ORDER BY sequence`

## API Layer Boundaries

### Route Handler Contract

Each route handler in `src/app/api/*` follows:

```typescript
export async function POST(request: Request): Promise<Response> {
  // 1. Validate input with Zod schema
  const body = await request.json();
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 });

  // 2. Check rate limiter
  const rateResult = await limiter.consume();
  if (rateResult.isRejected) {
    return NextResponse.json(
      { error: 'Too many requests' },
      {
        status: 429,
        headers: { 'Retry-After': String(rateResult.msBeforeNext) },
      }
    );
  }

  // 3. Authenticate (if required)
  const user = await getUserFromToken(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // 4. Call pure domain logic
  const result = cricketEngine.someOperation(parsed.data);

  // 5. Persist with transaction
  const saved = await withTransaction(async tx => {
    return deliveryRepository.save(result, { tx });
  });

  // 6. Return response
  return NextResponse.json(saved);
}
```

## React Component Boundaries

### UI Components vs Business Logic

```
components/
├── ui/           # Pure presentational (shadcn ui)
├── cricket/      # Cricket-specific display logic
├── forms/        # Form UX, validation display
├── realtime/     # WebSocket connection handling
└── layout/       # Page structure
```

**Rules:**

- Components receive data, don't fetch it
- Use TanStack Query or SWR for data fetching
- WebSocket state managed in providers

## Data Flow Diagrams

### Authentication Flow

```
Request → Rate Limiter → Validate Input → Hash Check
    ↓
JWT Create (4h) → Set Cookie (HttpOnly, Secure) → Response
```

### Delivery Flow (Simulator)

```
Simulator.tick() → cricket-engine.scoreDelivery()
    ↓
Repository.save(transaction) → Database
    ↓
Outbox.insert(sequence) → WebSocket.broadcast()
    ↓
Client receives → Cache update
```

### Event Replay Flow

```
Client Reconnect → Get lastSeen sequence
    ↓
Query: SELECT * FROM outbox WHERE sequence > :lastSeen
    ↓
Replay events in order
    ↓
Update local state
```

## Dependency Matrix

| Module            | Can Import From              | Cannot Import From                      |
| ----------------- | ---------------------------- | --------------------------------------- |
| schema/\*         | None                         | All other modules                       |
| env.ts            | process.env only             | All internal modules                    |
| logger.ts         | env.ts                       | Auth, database                          |
| rate-limiter.ts   | env.ts (redis)               | All else                                |
| cricket-engine.ts | None (pure)                  | All                                     |
| auth/\*           | logger, env, rate-limiter    | Database, websocket                     |
| repositories      | database schema, logger      | cricet-engine                           |
| ws/\*             | repositories, cricket-engine | auth (except tokens)                    |
| components/\*     | ui, types                    | Database, auth, cricket-engine directly |

## Testing Module Boundaries

Each test category mirrors the module structure:

```
tests/
├── auth/        → tests auth module
├── scoring/     → tests cricket-engine.ts
├── realtime/    → tests ws/*.ts
└── ...
```

**Rule:** Tests for a module should only mock its direct dependencies.

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
