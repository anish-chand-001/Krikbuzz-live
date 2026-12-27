# Demo Session Management — Test & Verification Report

## Summary Matrix

| Layer | Status | Scope / Target | Exact Result |
| --- | --- | --- | --- |
| Schema & Migration `0008` | **Local PostgreSQL tested** | `127.0.0.1:5433/krikbuzz_live_dev` | 19 statements applied; `demo` `is_demo=true`, `upcoming-t20` `is_demo=false`; RLS enabled; `demo_sessions_one_active_slot_idx` created; 6 `demo.session.*` enum labels added |
| Type Check | **Passed** | `pnpm type-check` | `0` errors |
| Unit Tests | **Passed** | `pnpm test` (`vitest run`) | `39/39` test files, `379/379` tests passed (incl. `demo-session.test.ts` `8/8`) |
| Production Build | **Passed** | `pnpm build` (`next build`) | `22/22` static pages generated; all 5 `/api/admin/demo-session/**` dynamic routes compiled |
| Local PG + Simulator + AI Isolation | **Passed** | `tests/integration/demo-session-local-e2e.ts` | `11/11` checks passed (`DEMO_SESSION_LOCAL_E2E_PASSED`) |
| Browser E2E (Multi-context) | **Passed** | `tests/e2e/demo-session.e2e.ts` (`@playwright/test`) | `2/2` passed in `15.7s` (guest `401`, fan `403`/hidden UI, admin start/concurrent dedup/Match Centre/restart/history/stop/`422` non-demo/390px zero overflow) |
| Visual Inspection | **Passed** | `docs/frontend/screenshots/demo-mode-*.png` | 5 screenshots inspected visually (idle, start modal, active panel, history, 390px mobile) |
| Real Gnani Provider | **Not re-run for demo task** | Previously verified in `docs/ai/` reports | No provider credits spent during demo lifecycle tests |
| Production Supabase Migration / Deploy | **NOT executed** | Production `eu-central-1` | Requires explicit owner approval per production safety rules |

## Local PostgreSQL + Simulator Integration Checks (`11/11`)

1. Non-demo match (`upcoming-t20`, `is_demo = false`) rejected with `422`.
2. Start created fresh session `D-2` (`cycle=3`, `gen=4`).
3. Concurrent duplicate `startDemoSession` calls safely returned `deduplicated: true` on the same session ID.
4. Direct DB insert of a second active session failed against partial unique index `demo_sessions_one_active_slot_idx` (`23505`).
5. Existing `SimulatorWorker.runOnce()` generated delivery on `session1`'s fresh cycle; `getMatchIntelligenceSnapshot('demo', db, { bypassCache: true })` matched `session1.cycleId`.
6. Stop fenced old generation; force-inserted stale `simulator_tick` was skipped with zero new deliveries committed.
7. Restart created fresh `D-3` (`cycle=4`), blocked stale cross-session tick, and preserved `D-2` history & `match_cycles` row intact.
8. `recoverInterruptedDemoSessions()` re-enqueued a missing fenced tick for a running session (`resumed=1`).
9. `6` `demo.session.*` events persisted in transactional `match_events` + `outbox_events`.
10. `getGlobalLeaderboard(50)` executed cleanly with `m.is_demo = false AND m.source = 'provider'` filter (`entries=0`).
11. Untouched control match `upcoming-t20` preserved identical `match_status`, `last_event_sequence`, and delivery count.

## Defect Found & Fixed During E2E

- **Infinite polling loop in `DemoModeControl.tsx`**: `useEffect` depended on `status.active` (object reference) instead of a boolean primitive. Each fetch updated `status` with a new object reference, causing immediate re-fetching while a session was active and preventing Playwright `networkidle`. Fixed by extracting `const hasActiveSession = Boolean(status.active)` and depending on `hasActiveSession` (`5s` active / `15s` idle). Re-verified with `pnpm type-check`, `pnpm test`, and Playwright (`2/2` passed in `15.7s`).

## Screenshots

- [demo-mode-idle-1366.png](file:///media/anish/DEV5/Krikbuzz-live/docs/frontend/screenshots/demo-mode-idle-1366.png)
- [demo-mode-start-dialog.png](file:///media/anish/DEV5/Krikbuzz-live/docs/frontend/screenshots/demo-mode-start-dialog.png)
- [demo-mode-active-panel.png](file:///media/anish/DEV5/Krikbuzz-live/docs/frontend/screenshots/demo-mode-active-panel.png)
- [demo-mode-history-1366.png](file:///media/anish/DEV5/Krikbuzz-live/docs/frontend/screenshots/demo-mode-history-1366.png)
- [demo-mode-mobile-390.png](file:///media/anish/DEV5/Krikbuzz-live/docs/frontend/screenshots/demo-mode-mobile-390.png)

## Notes & Remaining Risks

- Live WebSocket broadcast delivery (`demo.session.v1`) is wired end-to-end in `OutboxDispatcher` and `useMatchStream`, and `match_events`/`outbox_events` persistence is verified against local PostgreSQL; a running standalone WS server process was not spawned alongside `pnpm dev` during Playwright UI testing (UI synced seamlessly via API + polling).
- Physical iOS/Android devices and production Supabase deployment remain untested/unexecuted pending owner approval.
