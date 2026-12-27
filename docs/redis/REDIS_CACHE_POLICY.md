# Krikbuzz Live — Redis Cache Policy

| Data Target | TTL | Stampede Protection | Invalidation Trigger | Authoritative Fallback |
| --- | ---: | --- | --- | --- |
| Match detail (`GET /api/matches/:id`) | `2s` | Single-flight + `SET NX PX` lock (`2s`) | Post-commit `recordDelivery()`, `PATCH /api/matches/:id`, demo `start`/`stop`/`restart` | `getMatchDetail()` (PostgreSQL) |
| Match scorecard (`GET /api/matches/:id/scorecard`) | `2s` | Single-flight + `SET NX PX` lock (`2s`) | Post-commit `recordDelivery()`, demo lifecycle | `getMatchScorecard()` (PostgreSQL) |
| Global leaderboard (`GET /api/leaderboard/global`) | `10s` | Single-flight + `SET NX PX` lock (`2s`) | `invalidateLeaderboardCaches({ isDemo: false })` | `getGlobalLeaderboard()` (`m.is_demo = false AND m.source = 'provider'`) |
| Match leaderboard (`GET /api/matches/:id/leaderboard`) | `5s` | Single-flight + `SET NX PX` lock (`2s`) | Prediction settlement / `invalidateLeaderboardCaches()` | `getMatchLeaderboard()` (PostgreSQL) |
| AI Intelligence L2 snapshot | `15s` live / `300s` completed | Versioned key includes `(matchUuid, cycleId, lastSeq, version)` | Naturally superseded on every `lastSeq` / `cycleId` bump | `getMatchIntelligenceSnapshot()` (PostgreSQL + L1 `Map`) |
| Demo active session (`getCurrentDemoSession`) | `3s` | Single-flight | Post-commit `startDemoSession`, `stopDemoSession`, `restartDemoSession` | PostgreSQL `demo_sessions` (ALWAYS authoritative for fencing/AI gate) |
| Ephemeral TTS Audio | `10min` | In-memory ONLY (capped at `40 MB`, user-scoped) | Never stored in Redis | Retry TTS endpoint |

## Envelope & Memory Safety

- Every Redis cached JSON entry is wrapped in `{ v, storedAt, data }`.
- Max cached entry size is strictly capped at **`256 KB`**. Oversized payloads are skipped cleanly instead of exhausting Upstash memory.
- Malformed JSON or mismatched schema version triggers asynchronous `DEL` and transparent PostgreSQL fallback.
- **No `KEYS` scans** are ever used on request paths.
