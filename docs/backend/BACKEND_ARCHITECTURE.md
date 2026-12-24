# Krikbuzz Live — Backend Architecture

## Layering & Domain Boundaries
```text
Next.js Route Handler (src/app/api/**)
  └── Input Validation (Zod .strict()) + CSRF Origin Check
      └── Auth / RBAC (src/server/auth/jwt.ts — HS256 JWT + live DB user_roles)
          └── Domain Service (src/server/services/*)
              ├── Pure Cricket Engine (src/cricket/domain/*, src/cricket/engine/* — ZERO I/O)
              └── Transactional Drizzle Repositories (src/database/repositories/*)
                  └── Supabase PostgreSQL 17.12 (30 tables, RLS locked, verify-full TLS)
```

## Runtime Processes (Same Codebase, Separate Deployments)
1. **Next.js HTTP API Server**: Stateless REST handlers (`pnpm dev` / `pnpm start`).
2. **Realtime WebSocket + Outbox Dispatcher (`pnpm start:realtime`)**: Hosts `ws` server (`/ws`, `/health`, `/ready`), 12-step `RoomHub`, periodic room reconciler, and `OutboxDispatcher` (`FOR UPDATE SKIP LOCKED` → publish outside TX → lease-fenced ack).
3. **Demo Simulator Worker (`pnpm start:simulator`)**: Claims fenced `simulator_tick` work items (`DEFAULT_SIMULATOR_INTERVAL_MS = 3000ms`), generates *proposed* deliveries via pure `generateProposedDelivery`, and persists exclusively via `recordDeliveryTransaction`.

## Canonical Lock Order (Deadlock Prevention)
Every multi-table write transaction follows this strict order:
`simulator_states → matches → innings → deliveries / delivery_wickets → match_events → outbox_events → work_items`

## Transactional Outbox & Delivery Guarantees
- **At-least-once** publication: committed deliveries, chat messages, prediction settlements, innings transitions, and match completions insert `match_events` + `outbox_events` inside the **same DB transaction**.
- Network publishing always runs **after commit**; consumers deduplicate balls by `(matchId, seq)`.
- Reconnects use the **12-step register-before-HWM handoff** (`room-hub.ts`) to eliminate the gap between historical replay and live subscription.

## Zero-AI Boundary
No AI provider SDKs, commentary workers, Ask handlers, or AI moderation exist in this backend. Existing `ai_*` tables remain untouched in PostgreSQL strictly for schema compatibility so a future phase can attach read-only/async AI adapters without altering the authoritative cricket engine.
