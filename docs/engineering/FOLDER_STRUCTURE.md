# Krikbuzz Live - Folder Structure

## Root Directory

```
/media/anish/DEV2/Krikbuzz-live/
├── .env.example                    # Environment variable template
├── .claude/                        # Claude-specific configuration
│   └── launch.json                 # Server launch configurations
├── docs/
│   ├── engineering/                # Technical documentation
│   ├── product/                    # Product requirements
│   ├── backend/                    # API specifications
│   ├── database/                   # Database design
│   ├── realtime/                   # WebSocket specs
│   ├── ai/                         # AI system docs
│   └── planning/                   # Open decisions
├── src/
│   ├── app/                        # Next.js App Router
│   ├── components/                 # UI components
│   ├── database/                   # Database layer
│   ├── lib/                        # Utility libraries
│   └── test/                       # Test setup
├── tests/                          # Integration and E2E tests
├── drizzle/                        # Database migrations
│   └── migrations/
├── public/                         # Static assets
│   └── favicon.ico
├── package.json                    # Dependencies and scripts
├── tsconfig.json                   # TypeScript configuration
├── next.config.ts                  # Next.js configuration
├── tailwind.config.ts              # Tailwind CSS configuration
├── postcss.config.mjs              # PostCSS configuration
├── eslint.config.mjs               # ESLint configuration
├── vitest.config.ts                # Vitest configuration
├── playwright.config.ts            # Playwright configuration
├── drizzle.config.ts               # Drizzle configuration
├── prettier.config.mjs             # Prettier configuration
└── jest.config.ts                  # Jest configuration
```

## Source Directory (`src/`)

### `src/app/` - Next.js App Router

```
src/app/
├── layout.tsx                      # Root layout (providers, fonts)
├── page.tsx                        # Home page
├── (auth)/                         # Auth routes group
│   └── login/
│       └── page.tsx                # Login page
├── api/
│   ├── health/
│   │   └── route.ts                # Health check endpoint
│   ├── auth/
│   │   └── login/
│   │       └── route.ts            # Login API handler
│   └── ws/
│       └── route.ts                # WebSocket handler
├── components/                     # App-level components
│   ├── ui/                         # Shadcn UI components
│   └── providers/                  # Context providers
├── dashboard/                      # Admin dashboard routes
└── matches/                        # Match viewing routes
```

### `src/components/` - UI Components

```
src/components/
├── ui/                             # Shadcn UI components
│   ├── button.tsx
│   ├── card.tsx
│   ├── input.tsx
│   └── ...
├── cricket/                        # Cricket-specific components
│   ├── Scoreboard.tsx
│   ├── Batsman.tsx
│   ├── Bowler.tsx
│   ├── Wicket.tsx
│   └── ExtrasDisplay.tsx
├── realtime/                       # Real-time components
│   ├── LiveScoreUpdater.tsx
│   ├── EventTimeline.tsx
│   └── ConnectionStatus.tsx
├── forms/                          # Form components
│   ├── LoginForm.tsx
│   └── PredictionForm.tsx
└── layout/                         # Layout components
    ├── Header.tsx
    ├── Footer.tsx
    └── Sidebar.tsx
```

### `src/database/` - Database Layer

```
src/database/
├── index.ts                        # Database connection pool
├── client.ts                       # Drizzle client instance
└── schema/
    ├── index.ts                    # Schema exports
    ├── match.ts                    # Match, team, venue, player schema
    ├── delivery.ts                 # Canonical delivery schema
    ├── prediction.ts               # Prediction schema
    └── outbox.ts                   # Event outbox schema
```

### `src/lib/` - Utility Libraries

```
src/lib/
├── env.ts                          # Environment validation (Zod)
├── logger.ts                       # Pino logger configuration
├── rate-limiter.ts                 # Redis rate limiter
├── auth/
│   ├── tokens.ts                   # JWT token utilities
│   ├── hash.ts                     # Password hashing
│   └── middleware.ts               # Auth middleware
├── cricket/
│   ├── engine.ts                   # Scoring engine (pure functions)
│   ├── simulator.ts                # Demo simulator
│   └── events.ts                   # Event types
├── realtime/
│   ├── websocket.ts                # WebSocket utilities
│   └── replay.ts                   # Event replay logic
└── ai/
    ├── commentary.ts               # Commentary generation
    └── moderation.ts               # Chat moderation
```

### `src/test/` - Test Setup

```
src/test/
└── setup.ts                        # Vitest global setup
```

## Tests Directory (`tests/`)

```
tests/
├── auth/                           # Authentication tests
│   ├── TC-AUTH-01.test.ts          # Login success
│   ├── TC-AUTH-02.test.ts          # Login failure
│   ├── TC-AUTH-03.test.ts          # Invalid credentials
│   └── TC-AUTH-04.test.ts          # Rate limiting
├── roles/                          # RBAC tests
│   ├── TC-ROLE-01.test.ts
│   └── TC-ROLE-02.test.ts
├── scoring/                        # Scoring engine tests
│   ├── TC-SCORE-01.test.ts         # Single run
│   ├── TC-SCORE-02.test.ts         # Boundary (4/6)
│   ├── TC-SCORE-03.test.ts         # Wicket types
│   ├── TC-SCORE-04.test.ts         # Extras (wide, no-ball)
│   └── TC-SCORE-05.test.ts         # Penalty runs
├── realtime/                       # Real-time tests
│   ├── TC-RT-01.test.ts            # WebSocket connection
│   ├── TC-RT-02.test.ts            # Delivery broadcast
│   ├── TC-RT-03.test.ts            # Sequence numbers
│   └── TC-RT-04.test.ts            # Reconnection recovery
├── ai/                             # AI tests
│   └── TC-AI-01.test.ts            # Commentary generation
├── security/                       # Security tests
│   ├── TC-SEC-01.test.ts           # SQL injection
│   ├── TC-SEC-02.test.ts           # XSS prevention
│   ├── TC-SEC-03.test.ts           # CSRF protection
│   ├── TC-SEC-04.test.ts           # Rate limiting
│   ├── TC-SEC-05.test.ts           # JWT validation
│   ├── TC-SEC-06.test.ts           # Password hashing
│   ├── TC-SEC-07.test.ts           # CSP headers
│   ├── TC-SEC-08.test.ts           # HSTS header
│   ├── TC-SEC-09.test.ts           # CORS policy
│   └── TC-SEC-10.test.ts           # Input sanitization
└── load/                           # Load tests
    ├── TC-LOAD-01.test.ts          # Connection handling
    ├── TC-LOAD-02.test.ts          # Broadcast throughput
    └── TC-LOAD-03.test.ts          # Memory usage
```

## Database Migrations

```
drizzle/
└── migrations/
    ├── 20240101000000_init.ts      # Initial schema
    ├── 20240101000001_teams.ts     # Teams tables
    ├── 20240101000002_matches.ts   # Matches tables
    └── 20240101000003_deliveries.ts # Deliveries tables
```

## Environment Configuration

### `.env.example` Structure

```
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/krikbuzz

# Authentication
JWT_SECRET=your-256-bit-secret-here
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Redis (Rate Limiting)
REDIS_URL=redis://localhost:6379

# AI Services
OPENAI_API_KEY=your-openai-api-key

# Environment
NODE_ENV=development
```

## Build Output

```
.next/                          # Next.js build output
├── server/                      # Serverless functions
├── static/                      # Static assets
└── cache/                       # Turbopack cache
```

## Key Design Decisions in Folder Structure

| Directory             | Purpose           | Key Decisions                         |
| --------------------- | ----------------- | ------------------------------------- |
| `src/app/`            | App Router routes | Route handlers colocated with pages   |
| `src/lib/`            | Pure functions    | Domain logic separated from framework |
| `src/database/`       | ORM layer         | Schema-first with Drizzle             |
| `tests/`              | Integration tests | Test IDs match TC-\* requirements     |
| `drizzle/migrations/` | DB migrations     | Timestamp-named, version-controlled   |

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
