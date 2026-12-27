# Krikbuzz Live — Redis Performance Report

## Test Environment

- **Date:** 2026-12-27
- **Database:** Local PostgreSQL 17 (`127.0.0.1:5433/krikbuzz_live_dev`, Docker container `krikbuzz-live-local-pg`)
- **Redis Benchmark Target:** Ephemeral local `redis:7-alpine` (`127.0.0.1:6380`, TCP loopback via `ioredis`)
- **Benchmark Script:** [redis-local-e2e.ts](file:///media/anish/DEV/Krikbuzz-live/tests/integration/redis-local-e2e.ts)

## Measured Latency Results

| Endpoint / Operation | Iterations | PostgreSQL-only `p50` | PostgreSQL-only `p95` | Redis Hit `p50` | Redis Hit `p95` | Observed Speedup |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `getMatchScorecard('upcoming-t20')` | `20` | `8.71 ms` | `82.31 ms` | `0.42 ms` | `0.77 ms` | **~20.7× p50 / ~106.9× p95** |
| `getGlobalLeaderboard({ limit: 50 })` | `15` | `0.69 ms` | `14.50 ms` | `0.11 ms` | `0.13 ms` | **~6.3× p50 / ~111.5× p95** |
| Redis `PING` | `1` | — | — | `11 ms` (incl. initial connect) | — | — |

## Honest Caveats & Limitations

- These numbers measure **local loopback TCP Redis (`127.0.0.1:6380`)**. Remote Upstash HTTPS REST adds network RTT (~10–40 ms in-region, higher cross-region), though it still eliminates expensive multi-join PostgreSQL scorecard/leaderboard queries during fan spikes.
- Upstash live HTTPS latency was **not** benchmarked because `UPSTASH_REDIS_REST_TOKEN` in `.env.local` returned `401 WRONGPASS`.
- No distributed load test claiming 100k concurrent users was executed.
