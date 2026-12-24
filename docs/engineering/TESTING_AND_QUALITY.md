# Krikbuzz Live - Testing and Quality Assurance

## Overview

Tests are organized by requirement ID following the test strategy defined in `docs/engineering/TEST_STRATEGY.md`. Each test case maps to specific requirements for traceability.

## Test Categories and IDs

### Authentication Tests (TC-AUTH-\*)

| Test ID    | Description                             | File                            |
| ---------- | --------------------------------------- | ------------------------------- |
| TC-AUTH-01 | Successful login with valid credentials | `tests/auth/TC-AUTH-01.test.ts` |
| TC-AUTH-02 | Login failure with invalid password     | `tests/auth/TC-AUTH-02.test.ts` |
| TC-AUTH-03 | Login failure with non-existent email   | `tests/auth/TC-AUTH-03.test.ts` |
| TC-AUTH-04 | Login rate limiting enforcement         | `tests/auth/TC-AUTH-04.test.ts` |

### Role-Based Access Control (TC-ROLE-\*)

| Test ID    | Description                          | File                             |
| ---------- | ------------------------------------ | -------------------------------- |
| TC-ROLE-01 | Admin can access all endpoints       | `tests/roles/TC-ROLE-01.test.ts` |
| TC-ROLE-02 | Viewer cannot access admin endpoints | `tests/roles/TC-ROLE-02.test.ts` |

### Scoring Engine Tests (TC-SCORE-\*)

| Test ID     | Description                              | File                                |
| ----------- | ---------------------------------------- | ----------------------------------- |
| TC-SCORE-01 | Single run scoring                       | `tests/scoring/TC-SCORE-01.test.ts` |
| TC-SCORE-02 | Boundary (4/6) runs                      | `tests/scoring/TC-SCORE-02.test.ts` |
| TC-SCORE-03 | Wicket types (bowled, caught, lbw, etc.) | `tests/scoring/TC-SCORE-03.test.ts` |
| TC-SCORE-04 | Extras (wides, no-balls, byes, leg-byes) | `tests/scoring/TC-SCORE-04.test.ts` |
| TC-SCORE-05 | Penalty runs handling                    | `tests/scoring/TC-SCORE-05.test.ts` |

### Sequence & Replay Tests (TC-SEQ-\*)

| Test ID   | Description                             | File                               |
| --------- | --------------------------------------- | ---------------------------------- |
| TC-SEQ-01 | Sequence number increments correctly    | `tests/sequence/TC-SEQ-01.test.ts` |
| TC-SEQ-02 | Replay reconstructs correct match state | `tests/sequence/TC-SEQ-02.test.ts` |

### Real-time Tests (TC-RT-\*)

| Test ID  | Description                             | File                              |
| -------- | --------------------------------------- | --------------------------------- |
| TC-RT-01 | WebSocket connection establishment      | `tests/realtime/TC-RT-01.test.ts` |
| TC-RT-02 | Delivery broadcast to connected clients | `tests/realtime/TC-RT-02.test.ts` |
| TC-RT-03 | Sequence numbers in WebSocket messages  | `tests/realtime/TC-RT-03.test.ts` |
| TC-RT-04 | Reconnection recovery with replay       | `tests/realtime/TC-RT-04.test.ts` |

### AI Tests (TC-AI-\*)

| Test ID  | Description                         | File                        |
| -------- | ----------------------------------- | --------------------------- |
| TC-AI-01 | Commentary generation response time | `tests/ai/TC-AI-01.test.ts` |

### Security Tests (TC-SEC-\*)

| Test ID   | Description                   | File                               |
| --------- | ----------------------------- | ---------------------------------- |
| TC-SEC-01 | SQL injection prevention      | `tests/security/TC-SEC-01.test.ts` |
| TC-SEC-02 | XSS header verification       | `tests/security/TC-SEC-02.test.ts` |
| TC-SEC-03 | CSRF token validation         | `tests/security/TC-SEC-03.test.ts` |
| TC-SEC-04 | Rate limiting enforcement     | `tests/security/TC-SEC-04.test.ts` |
| TC-SEC-05 | JWT token validation          | `tests/security/TC-SEC-05.test.ts` |
| TC-SEC-06 | Password hashing verification | `tests/security/TC-SEC-06.test.ts` |
| TC-SEC-07 | CSP header presence           | `tests/security/TC-SEC-07.test.ts` |
| TC-SEC-08 | HSTS header presence          | `tests/security/TC-SEC-08.test.ts` |
| TC-SEC-09 | CORS policy validation        | `tests/security/TC-SEC-09.test.ts` |
| TC-SEC-10 | Input sanitization            | `tests/security/TC-SEC-10.test.ts` |

### Load Tests (TC-LOAD-\*)

| Test ID    | Description                    | File                            |
| ---------- | ------------------------------ | ------------------------------- |
| TC-LOAD-01 | Connection handling under load | `tests/load/TC-LOAD-01.test.ts` |
| TC-LOAD-02 | Broadcast throughput           | `tests/load/TC-LOAD-02.test.ts` |
| TC-LOAD-03 | Memory usage stability         | `tests/load/TC-LOAD-03.test.ts` |

## Test Configuration

### Vitest (Unit Tests)

```typescript
// vitest.config.ts
export default defineConfig({
  test: {
    environment: 'happy-dom',
    coverage: {
      reporter: ['text', 'json', 'html'],
      exclude: ['src/app/**/*.ts', 'src/database/schema/**/*.ts'],
    },
    setupFiles: ['./src/test/setup.ts'],
  },
});
```

### Playwright (E2E Tests)

```typescript
// playwright.config.ts
export default defineConfig({
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'Chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'Firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'WebKit', use: { ...devices['Desktop Safari'] } },
  ],
});
```

## Test Structure

### Unit Test Example

```typescript
// tests/scoring/TC-SCORE-01.test.ts
import { describe, it, expect } from '@jest/globals';
import { scoreDelivery } from '../../src/lib/cricket-engine';

describe('TC-SCORE-01: Single run scoring', () => {
  it('should add 1 run to total when single is scored', () => {
    const match = createTestMatch();
    const delivery = { batter: 'Player A', bowler: 'Player B', runs: 1 };

    const result = scoreDelivery(match, delivery);

    expect(result.totalRuns).toBe(1);
    expect(result.extraRuns).toBe(0);
  });

  it('should increment ball count', () => {
    const result = scoreDelivery(match, delivery);

    expect(result.ballCount).toBe(1);
  });
});
```

### Integration Test Example

```typescript
// tests/auth/TC-AUTH-01.test.ts
import { describe, it, expect, beforeAll } from '@jest/globals';
import { apiRequest } from '../test-utils';

describe('TC-AUTH-01: Successful login with valid credentials', () => {
  let testUser: User;

  beforeAll(async () => {
    testUser = await createUser({ password: 'validPassword123' });
  });

  it('should return 200 with token on successful login', async () => {
    const response = await apiRequest().post('/api/auth/login', {
      body: { email: testUser.email, password: 'validPassword123' },
    });

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty('token');
  });
});
```

## Running Tests

### Unit Tests

```bash
# Run all tests
pnpm test

# Run specific test file
pnpm test -- tests/scoring/TC-SCORE-01.test.ts

# Run with coverage
pnpm test:coverage

# Watch mode
pnpm test:watch

# Open Vitest UI
pnpm test:ui
```

### E2E Tests

```bash
# Run all E2E tests
pnpm test:e2e

# Run specific test
pnpm test:e2e -- tests/login.spec.ts

# Debug mode
pnpm test:e2e:debug

# Open Playwright UI
pnpm test:e2e:ui
```

### API Tests

```bash
# Using npx prism for API testing
pnpm test:api
```

## Coverage Requirements

| Module            | Minimum Coverage |
| ----------------- | ---------------- |
| cricket-engine.ts | 100%             |
| auth/\*.ts        | 95%              |
| ws/\*.ts          | 90%              |
| api/\*/route.ts   | 85%              |
| lib/\*.ts         | 80%              |

## Test Utils

```typescript
// tests/test-utils.ts
export function createTestMatch(): Match {
  return {
    id: uuid(),
    homeTeamId: uuid(),
    awayTeamId: uuid(),
    venueId: uuid(),
    status: 'in_progress',
    scheduledFor: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Match;
}

export function apiRequest() {
  return request(app);
}
```

## CI/CD Integration

### GitHub Actions Workflow

```yaml
# .github/workflows/test.yml
name: Tests
on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:15
        env:
          POSTGRES_USER: test
          POSTGRES_PASSWORD: test
          POSTGRES_DB: test
        ports: ['5432:5432']
      redis:
        image: redis:7
        ports: ['6379:6379']

    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v2
      - uses: actions/setup-node@v4
        with: { node-version: '18' }

      - run: pnpm install --frozen-lockfile
      - run: pnpm test:coverage
      - run: pnpm test:e2e
```

## Mocking Strategy

### Unit Test Mocks

```typescript
// Mock database
jest.mock('../../src/database', () => ({
  db: {
    query: {
      delivery: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    },
  },
}));

// Mock Redis
jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => ({
    get: jest.fn(),
    set: jest.fn(),
  }));
});
```

## Performance Benchmarks

### Target Benchmarks

| Operation                         | Target  | Current |
| --------------------------------- | ------- | ------- |
| Score delivery                    | < 5ms   | TBD     |
| Login (password verify)           | < 100ms | TBD     |
| WebSocket broadcast (100 clients) | < 50ms  | TBD     |
| Database query (index)            | < 10ms  | TBD     |

### Benchmark Script

```bash
pnpm test:benchmark
```

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
