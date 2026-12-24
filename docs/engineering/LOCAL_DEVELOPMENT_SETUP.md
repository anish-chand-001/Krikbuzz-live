# Krikbuzz Live - Local Development Setup

## Prerequisites

Before starting, ensure you have the following installed:

| Tool              | Version | Purpose          |
| ----------------- | ------- | ---------------- |
| Node.js           | 18.17+  | Runtime          |
| pnpm              | 9.0+    | Package manager  |
| PostgreSQL        | 15.x    | Database         |
| Redis             | 7.x     | Rate limiting    |
| Docker (optional) | 24.x    | Containerization |

## Installation

### 1. Clone the Repository

```bash
git clone <repository-url>
cd krikbuzz-live
```

### 2. Install Dependencies

```bash
# Install pnpm if not already installed
npm install -g pnpm

# Install project dependencies
pnpm install
```

### 3. Set Up Environment Variables

```bash
# Copy example environment file
cp .env.example .env

# Edit .env with your values
nano .env
```

**Required Environment Variables:**

```env
# Database
DATABASE_URL=postgresql://username:password@localhost:5432/krikbuzz_dev

# Authentication
JWT_SECRET=your-256-bit-secret-key-here-generate-using-node-crypto

# Redis (Rate Limiting)
REDIS_URL=redis://localhost:6379

# OpenAI API (for AI features)
OPENAI_API_KEY=your-openai-api-key

# Application URL
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Environment
NODE_ENV=development
```

### 4. Create PostgreSQL Database

```bash
# Create database and user
psql -U postgres
CREATE USER krikbuzz WITH PASSWORD 'password';
CREATE DATABASE krikbuzz_dev OWNER krikbuzz;
\q

# Or using Docker
docker run --name krikbuzz-postgres -e POSTGRES_USER=krikbuzz -e POSTGRES_PASSWORD=password -e POSTGRES_DB=krikbuzz_dev -p 5432:5432 -d postgres:15
```

### 5. Set Up Redis

```bash
# Using Docker
docker run --name krikbuzz-redis -p 6379:6379 -d redis:7

# Or install locally
# macOS: brew install redis
# Ubuntu: sudo apt install redis
```

### 6. Run Database Migrations

```bash
# Apply migrations
pnpm db:push

# Or with migrations
pnpm db:migrate

# Open Prisma Studio to inspect
pnpm db:studio
```

## Available Scripts

### Development Scripts

```bash
pnpm dev              # Start development server (next dev)
pnpm dev:websocket    # Start with WebSocket debugging
pnpm dev:simulator    # Start with simulator console
```

### Build Scripts

```bash
pnpm build            # Build production bundles
pnpm start            # Start production server
```

### Database Scripts

```bash
pnpm db:push          # Push schema changes (Drizzle)
pnpm db:migrate       # Run migrations
pnpm db:studio        # Open Drizzle Studio
pnpm db:seed          # Seed development database
```

### Code Quality Scripts

```bash
pnpm type-check       # TypeScript type checking
pnpm lint             # ESLint checks
pnpm lint:fix         # Auto-fix ESLint errors
pnpm format           # Prettier formatting
pnpm format:check     # Check formatting
pnpm format:fix       # Auto-fix formatting
```

### Testing Scripts

```bash
pnpm test             # Run unit tests (Vitest)
pnpm test:ui          # Open Vitest UI
pnpm test:watch       # Watch mode
pnpm test:coverage    # Run tests with coverage

pnpm test:e2e         # Run E2E tests (Playwright)
pnpm test:e2e:ui      # Open Playwright UI
pnpm test:e2e:debug   # Debug E2E tests
```

## Development Workflow

### Starting the Application

```bash
# Terminal 1: Start Next.js dev server
pnpm dev

# Terminal 2: (Optional) Watch for DB changes
pnpm db:studio
```

The application will be available at `http://localhost:3000`.

### Running the Simulator

The simulator generates demo deliveries every 3 seconds:

```bash
# Start simulator from dashboard
# Or use the endpoint:
curl -X POST http://localhost:3000/api/simulator/start \
  -H "Content-Type: application/json" \
  -d '{"matchId": "your-match-id"}'
```

### Testing Authentication

1. Run the health check:

```bash
curl http://localhost:3000/api/health
```

2. Create a test user in database:

```sql
INSERT INTO "user" (id, email, password_hash, created_at)
VALUES (gen_random_uuid(), 'test@example.com', '$argum...', NOW());
```

3. Test login endpoint:

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "test@example.com", "password": "password"}'
```

## Debugging

### Check TypeScript Errors

```bash
pnpm type-check
```

### Run Linter

```bash
pnpm lint
```

### View Logs

Logs are structured JSON output. For pretty printing:

```bash
# Development: logs are pretty-printed automatically
# Production: pipe through jq
pnpm dev | jq '.level'
```

### Database Debugging

Open Drizzle Studio:

```bash
pnpm db:studio
```

This opens a browser interface at `http://localhost:4983` to inspect tables.

## IDE Setup

### VS Code Extensions

```
- ESLint
- Prettier - Code formatter
- TypeScript Error Mentor
- Tailwind CSS IntelliSense
- Prisma (if using Prisma)
- Drizzle (official extension)
```

### Recommended Settings (`.vscode/settings.json`)

```json
{
  "editor.formatOnSave": true,
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": true
  },
  "typescript.preferences.includePackageJsonAutoImports": "auto",
  "tailwindCSS.experimental.classRegex": ["className\\`([^`]*)`", ["^\\s*(className|class)=\\\"([^\"]*)\\\"", "1"]
}
```

## Production Build

### Building

```bash
pnpm build
```

This creates optimized bundles in `.next/`.

### Running Production

```bash
pnpm start
```

Note: Use a process manager like PM2 or Docker in production.

### Docker Setup (Optional)

```dockerfile
# Dockerfile
FROM node:18-alpine AS builder
WORKDIR /app
COPY . .
RUN npm install -g pnpm && pnpm install --frozen-lockfile
RUN pnpm build

FROM node:18-alpine AS runner
WORKDIR /app
ENV NODE_ENV production
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/node_modules ./node_modules
EXPOSE 3000
CMD ["node", "server.js"]
```

## Common Issues

### Port Already in Use

```bash
# Find process using port 3000
lsof -i :3000
# Kill process
kill -9 <PID>
```

### Database Connection Failed

1. Ensure PostgreSQL is running: `pg_isready`
2. Check `DATABASE_URL` format
3. Verify database exists: `\l` in psql

### Redis Connection Failed

1. Ensure Redis is running: `redis-cli ping`
2. Check `REDIS_URL` in `.env`

### WebSocket Not Connecting

1. Check WebSocket URL matches server protocol (ws:// vs wss://)
2. Verify port is not blocked by firewall
3. Check Next.js WebSocket configuration

## Project Structure Navigation

```bash
# View directory structure with sizes
tree -L 2 -h src/

# Count lines of code
pnpm code:stats

# Find files by pattern
find src -name "*.ts" | head -20
```

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
