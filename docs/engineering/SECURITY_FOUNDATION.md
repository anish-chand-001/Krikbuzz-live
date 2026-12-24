# Krikbuzz Live - Security Foundation

## Overview

Security is enforced at multiple layers: input validation, authentication, authorization, rate limiting, and output encoding. This document defines the security architecture and controls implemented in krikbuzz-live.

## Security Principles

1. **Defense in Depth**: Multiple layers of security controls
2. **Fail-Closed**: Errors and rate limit overflows return 503
3. **Least Privilege**: RBAC with minimal permissions
4. **Secure by Default**: CSP, HSTS, XSS protection enabled

## Authentication Architecture

### JWT Token System

```
User Login → Password Hash Verify → JWT (HS256, 4h) → HttpOnly Cookie
```

**Token Claims:**

```json
{
  "sub": "user-uuid",
  "iat": 1234567890,
  "exp": 1234567890,
  "role": "viewer|admin|moderator"
}
```

**Security Controls:**

- Algorithm: HS256 (HMAC-SHA256)
- Secret: 256-bit minimum, from `JWT_SECRET` env
- TTL: 4 hours
- Storage: HttpOnly, Secure, SameSite=Strict cookie
- Refresh: Implicit (on re-login)

### Password Storage

**Algorithm:** Argon2id (winner of PHC)

```typescript
const hash = await argon2.hash(password, {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MB
  timeCost: 3,
  hashLength: 32,
  parallelism: 1,
});
```

**Salt:** Auto-generated, embedded in hash

## Authorization (RBAC)

### Roles and Permissions

| Role      | Can View         | Can Edit      | Can Admin |
| --------- | ---------------- | ------------- | --------- |
| viewer    | ✓ match          |               |           |
| admin     | ✓ all            | ✓ all         | ✓ all     |
| moderator | ✓ matches, users | moderate chat |           |

### Permission Matrix

| Feature       | Viewer | Admin | Moderator |
| ------------- | ------ | ----- | --------- |
| View matches  | ✓      | ✓     | ✓         |
| Login         | ✓      | ✓     | ✓         |
| Create user   |        | ✓     |           |
| Simulate      |        | ✓     |           |
| Moderate chat |        |       | ✓         |
| View logs     |        | ✓     |           |

### Middleware Pattern

```typescript
// src/lib/auth/middleware.ts
export function requireRole(role: UserRole) {
  return async (request: NextRequest) => {
    const token = getAuthToken(request);
    if (!token) throw new UnauthorizedError();

    const payload = verifyJWT(token);
    if (!hasPermission(payload.role, role)) {
      throw new ForbiddenError();
    }

    return { userId: payload.sub, role: payload.role };
  };
}
```

## Rate Limiting

### Configuration

| Endpoint              | Limit | Window | Strategy | Redis Key          |
| --------------------- | ----- | ------ | -------- | ------------------ |
| POST /api/auth/login  | 10    | 15 min | Sliding  | `rate:login:{ip}`  |
| POST /api/auth/signup | 5     | 15 min | Sliding  | `rate:signup:{ip}` |
| POST /api/chat        | 5     | 10 s   | Sliding  | `rate:chat:{room}` |
| All /api/\*           | 100   | 60 s   | Sliding  | `rate:api:{ip}`    |

### Implementation

```typescript
// src/lib/rate-limiter.ts
const loginLimiter = new RateLimiterRedis({
  storeClient: redis,
  points: 10,
  duration: 900, // 15 minutes
  keyPrefix: 'rlk:login',
});
```

### Response Headers on Limit Exceeded

```
HTTP/1.1 429 Too Many Requests
Retry-After: 300
X-RateLimit-Limit: 10
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1699900000
```

### Fail-Closed Behavior

If Redis is unavailable:

```typescript
// Return 503 Service Unavailable
return NextResponse.json({ error: 'Rate limiting service unavailable' }, { status: 503 });
```

Never bypass rate limiting.

## Input Validation

### Schema Validation at Boundaries

All external inputs validated with Zod:

```typescript
// HTTP Body
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

// WebSocket Message
const deliverySchema = z.object({
  type: z.enum(['ball', 'wicket', 'innings', 'match']),
  sequence: z.number().int().positive(),
  data: z.unknown(),
});
```

### Validation Rules

| Input Type | Validation    | Sanitization       |
| ---------- | ------------- | ------------------ |
| Email      | Email regex   | Lowercase          |
| Password   | 8-128 chars   | No whitespace trim |
| UUID       | RFC 4122      | None               |
| JSON       | Schema parse  | Reject on error    |
| SQL        | Parameterized | Never interpolate  |

## Security Headers

Configured in `next.config.ts`:

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; upgrade-insecure-requests
X-XSS-Protection: 1; mode=block
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: geolocation=(), microphone=(), camera=()
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
```

### CSP Details

```
default-src 'self'
script-src 'self' 'unsafe-inline'  /* inline scripts for dev tools */
style-src 'self' 'unsafe-inline'   /* Tailwind CSS variables */
img-src 'self' data:                 /* self + base64 images */
connect-src 'self'                   /* API/WebSocket connections */
font-src 'self'                      /* Font files */
object-src 'none'                    /* No <object> tags */
frame-src 'none'                     /* No iframes */
```

## CSRF Protection

For state-changing operations:

```typescript
// SameSite=Strict cookies prevent CSRF
// Explicit CSRF token for API endpoints
const csrf = new CSRF({
  cookieName: '_csrf',
  headerName: 'X-CSRF-Token',
  secret: process.env.CSRF_SECRET,
});
```

## SQL Injection Prevention

### Parameterized Queries Only

```typescript
// ✅ CORRECT
await db.query.delivery.findMany({
  where: eq(delivery.match_id, matchId),
});

// ❌ NEVER
await db.execute(`SELECT * FROM delivery WHERE match_id = '${matchId}'`);
```

### ORM Usage

Always use Drizzle ORM query builders:

```typescript
// Use eq, and, inArray helpers
const deliveries = await db.query.delivery.findMany({
  where: and(
    eq(delivery.match_id, matchId),
    eq(delivery.innings_number, innings),
    gt(delivery.sequence, lastSeen)
  ),
  orderBy: asc(delivery.sequence),
});
```

## WebSocket Security

### Connection Authentication

```typescript
// JWT in query parameter or Authorization header
const token = request.query.token || request.headers.get('authorization')?.split(' ')[1];

if (!token || !verifyJWT(token)) {
  reject(); // Close connection immediately
}
```

### Message Validation

```typescript
// Validate every incoming message
const parsed = deliverySchema.safeParse(message);
if (!parsed.success) {
  send({ type: 'error', code: 'INVALID_MESSAGE' });
  return;
}
```

### Room Authorization

```typescript
// Users can only join rooms for matches they have access to
if (!(await canAccessMatch(userId, matchId))) {
  reject();
}
```

## Data Protection

### Sensitive Data Redaction

In `src/lib/logger.ts`:

```typescript
const logger = pino({
  redact: {
    paths: ['password', 'token', 'apiKey', 'creditCard'],
    censor: '[REDACTED]',
  },
});
```

### Audit Logging

Security events logged to separate stream:

```typescript
auditLogger.info({
  event: 'LOGIN_SUCCESS',
  userId: user.id,
  ip: request.ip,
  userAgent: request.headers.get('user-agent'),
});
```

## Security Checklist

### AUTH-SEC-01: Login Rate Limiting

- [x] 10 requests per 15 minutes
- [x] Sliding window counter
- [x] 429 response with Retry-After

### AUTH-SEC-02: Password Hashing

- [x] Argon2id algorithm
- [x] Proper memory/time parameters
- [x] Auto salt generation

### AUTH-SEC-03: Token Security

- [x] HS256 algorithm
- [x] HttpOnly cookie storage
- [x] 4h TTL
- [x] SameSite=Strict

### AUTH-SEC-04: Input Validation

- [x] Zod schemas at all boundaries
- [x] Reject invalid JSON
- [x] Type coercion prevention

### AUTH-SEC-05: SQL Injection Prevention

- [x] Parameterized queries only
- [x] ORM usage enforced
- [x] No raw SQL interpolation

### AUTH-SEC-06: XSS Prevention

- [x] CSP headers deployed
- [x] React auto-escaping
- [x] No dangerouslySetInnerHTML

### AUTH-SEC-07: Security Headers

- [x] HSTS enabled
- [x] X-XSS-Protection enabled
- [x] X-Content-Type-Options set

### AUTH-SEC-08: CORS Policy

- [x] Origins validated
- [x] Credentials handling
- [x] Preflight handling

### AUTH-SEC-09: Error Handling

- [x] No stack traces in prod
- [x] Generic error messages
- [x] Logging of errors

### AUTH-SEC-10: Secrets Management

- [x] Env vars for secrets
- [x] .env not committed
- [x] .gitignore entries

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
