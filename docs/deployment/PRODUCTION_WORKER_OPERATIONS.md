# Production Worker Operations

- **`krikbuzz-workers` (`desired_count = 1`)** runs `pnpm start:simulator` ([src/jobs/workers/main.ts](file:///media/anish/DEV/Krikbuzz-live/src/jobs/workers/main.ts)), which starts:
  1. `recoverInterruptedDemoSessions()` (safe startup reconciliation)
  2. `SimulatorWorker` (strictly requires `matches.is_demo = true AND demo_sessions.status = 'running' AND ownership_generation match`)
  3. `AiCommentaryWorker` (batching + centralized AI Execution Gate — Demo OFF => 0 Gnani calls)
  4. `AiAnalystWorker` (cooldown + state-hash dedupe + centralized AI Execution Gate)
- **Never run a second standalone `start:ai-commentary` service** while `krikbuzz-workers` is running.
- **`krikbuzz-realtime` (`desired_count = 1+`)** runs `pnpm start:realtime` ([src/realtime/server/main.ts](file:///media/anish/DEV/Krikbuzz-live/src/realtime/server/main.ts)) with `OutboxDispatcher` + `RedisRealtimeFanout` (Streams over Upstash REST, or TCP Pub/Sub if `REDIS_URL` is configured).
- Graceful shutdown handles `SIGTERM` by stopping poll loops, closing Redis clients, draining WebSockets (`deregistration_delay=60s`), and closing the PostgreSQL pool.
