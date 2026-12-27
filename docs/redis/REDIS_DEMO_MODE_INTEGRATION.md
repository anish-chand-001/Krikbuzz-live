# Krikbuzz Live — Redis & Demo Mode Integration

## How Redis Works With Demo Session Management

| Lifecycle Event | PostgreSQL (Authoritative) | Redis (Acceleration & Coordination) |
| --- | --- | --- |
| **Read Status** (`GET /api/admin/demo-session`) | `demo_sessions` + `matches` + `innings` | Disposable `3s` cache (`{env}:demo:slot:{slot}:active`). Never trusted for authorization or simulator fencing. |
| **Demo Mode OFF** | No `running` row in `demo_sessions` for demo match/cycle | AI Execution Gate returns `demo_mode_off` → **0** automated Commentary/Analyst Gnani calls. |
| **Start Demo** | `pg_advisory_xact_lock`, new `match_cycles`, new `demo_sessions` (`running`), `ownership_generation + 1`, outbox event | Post-commit invalidates demo status cache & match detail/scorecard/overs caches. |
| **During Live Demo** | `SimulatorWorker` enforces `is_demo`, `status === 'running'`, `cycleId`, `ownershipGeneration` | Match/scorecard caches refresh every `2s` (and invalidate post-commit on every delivery); Streams fanout distributes events; presence tracks online tabs. |
| **Stop Demo** | Sets `desired_status = 'idle'`, increments `ownership_generation`, marks session `stopped`, preserves all history | Post-commit invalidates demo active cache & match caches; AI Execution Gate blocks all pending/retry background AI work. |
| **Restart Demo** | Stops prior session & creates new `match_cycles` + new `demo_sessions` (old cycle stays intact) | Invalidates active-session cache; new `cycleId` automatically isolates all AI context, presence, typing, and match leaderboard keys. **Never calls `FLUSHDB`.** |

Verified end-to-end against local PostgreSQL (`127.0.0.1:5433/krikbuzz_live_dev`) + local `redis:7-alpine` in [redis-local-e2e.ts](file:///media/anish/DEV/Krikbuzz-live/tests/integration/redis-local-e2e.ts) (`CHECK 7` & `CHECK 8`).
