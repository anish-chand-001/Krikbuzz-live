# Demo Session Management — Operations Runbook

## Normal Lifecycle

1. **Start Demo** — Admin opens top-right **Demo Mode** control (or calls `POST /api/admin/demo-session/start`).
   - Allocates a new `match_cycles` row (`cycle_number + 1`) and fresh innings `1` (`0/0`).
   - Increments `simulator_states.ownership_generation`.
   - Enqueues fenced `simulator_tick` work item with `demoSessionId` and `ownershipGeneration`.
   - Preserves all previous cycles, deliveries, predictions, chat, and AI history.
2. **Monitor** — Top-right button displays **DEMO LIVE** and refreshes via `demo.session.v1` WS events plus light polling (5s active / 15s idle).
3. **Stop Demo** — Admin confirms Stop (`POST /api/admin/demo-session/stop`).
   - Increments `ownership_generation`, sets `simulator_states.desired_status = 'idle'`, sets `match_cycles.cycle_status = 'interrupted'`, and marks `demo_sessions.status = 'stopped'`.
   - Any in-flight/stale worker wakes up, sees generation/status mismatch, completes its work item as `'skipped'`, and writes **zero** deliveries.
4. **Restart Demo** — Admin confirms Restart (`POST /api/admin/demo-session/restart`).
   - Atomically stops & fences the active session and starts a brand-new session/cycle under `pg_advisory_xact_lock`.

## Startup & Crash Recovery Policy

On `SimulatorWorker` boot ([main.ts](file:///media/anish/DEV5/Krikbuzz-live/src/jobs/workers/main.ts)), `recoverInterruptedDemoSessions()` inspects all rows in `('created','starting','running','stopping')`:

- `stopping` → finalized to `stopped` (`demo.session.stopped` emitted).
- `created` / `starting` → finalized to `failed` (`"Interrupted before entering running state"`, `demo.session.failed` emitted).
- Non-demo match (`is_demo = false` or `source != 'simulator'`) → finalized to `failed`.
- `running` with diverged `ownership_generation` or `cycle_id`:
  - If `match_status = 'completed'` → finalized to `completed`.
  - Otherwise → finalized to `failed` (`"Simulator lease or cycle diverged while worker was offline"`).
- `running` with valid match/generation/cycle and no pending/leased `simulator_tick` → re-enqueues one fenced tick using `session.configuration.intervalMs` & `seed`.

Never blindly creates a new session or duplicates an active simulator.

## Incident Troubleshooting

- **Stuck `DEMO LIVE` with no deliveries**: Check simulator worker process health and `simulator_states.last_tick_at`. If the worker crashed, restarting the worker runs `recoverInterruptedDemoSessions()`. If needed, click **Stop Demo** (or `POST /api/admin/demo-session/stop`) to fence cleanly.
- **422 `NOT_ELIGIBLE`**: Verify the target match row has `source = 'simulator' AND is_demo = true`. Never flip `is_demo = true` on real provider matches.
- **409 `CONFLICT`**: Another coordinator changed the active session while the dialog was open. Refresh status and retry.
- **429 `RATE_LIMIT_EXCEEDED`**: Admin exceeded `demo_control` limit (15 actions / 60s). Wait for `Retry-After` seconds.
- **Inspect audit trail**: Query `admin_audit_logs WHERE entity_type = 'demo_session' ORDER BY created_at DESC LIMIT 50`.
