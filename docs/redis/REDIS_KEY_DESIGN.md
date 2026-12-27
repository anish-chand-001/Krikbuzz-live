# Krikbuzz Live — Redis Key Design

All keys are built centrally by [redis-keys.ts](file:///media/anish/DEV/Krikbuzz-live/src/server/redis/redis-keys.ts) and prefixed by a trusted server-derived environment namespace:
- `krikbuzz:development:<namespace>:...`
- `krikbuzz:production:<namespace>:...`
- `krikbuzz:test:<namespace>:...`

Every dynamic segment passes `sanitizeKeySegment()` (strips colons, wildcards, whitespace, control characters; max `120` chars) to prevent key injection. **Never embed secrets, passwords, emails, JWTs, or raw audio in keys.**

| Logical Key Family | Pattern | Type | Default TTL |
| --- | --- | --- | --- |
| Match detail | `{env}:cache:match:{matchId}:detail` | String (JSON envelope) | `2s` |
| Match scorecard | `{env}:cache:match:{matchId}:{cycleId}:scorecard` | String (JSON envelope) | `2s` |
| Match overs | `{env}:cache:match:{matchId}:{cycleId}:overs` | String (JSON envelope) | `2s` |
| Global leaderboard (non-demo only) | `{env}:leaderboard:global:{limit}:{offset}` | String (JSON envelope) | `10s` |
| Match leaderboard | `{env}:leaderboard:match:{matchId}:{cycleId}:{limit}` | String (JSON envelope) | `5s` |
| Demo leaderboard | `{env}:leaderboard:demo:{sessionId}:{limit}` | String (JSON envelope) | `5s` |
| Prediction summary | `{env}:cache:predictions:{matchId}:{cycleId}:summary` | String (JSON envelope) | `5s` |
| Rate limiter | `{env}:ratelimit:{routeType}:{identifier}` | Sliding window / Counter | Route window (`10s–3600s`) |
| AI Context L2 | `{env}:ai:context:{matchId}:{cycleId}:{ver}:{lastSeq}` | String (JSON envelope) | `15s` live / `300s` completed |
| AI Ask safe cache | `{env}:ai:ask:{matchId}:{cycleId}:{lastSeq}:{queryHash}` | String (reserved) | Short snapshot TTL |
| AI Concurrency semaphore | `{env}:ai:concurrency:{llm\|stt\|tts}` | Sorted set (`token -> expiresAtMs`) | `2× leaseMs` (`30s–50s`) |
| Demo active read cache | `{env}:demo:slot:{slot}:active` | String (JSON envelope) | `3s` |
| Fan presence | `{env}:presence:match:{matchId}:{cycleId}` | Sorted set (`connId -> expiresAtMs`) | `90s` (`2× 45s` heartbeat) |
| Typing indicator | `{env}:presence:typing:{matchId}:{cycleId}` | Sorted set (`userId -> expiresAtMs`) | `12s` (`2× 6s` TTL) |
| Realtime Stream (REST fanout) | `{env}:realtime:events:stream` | Stream (`MAXLEN ~ 1000`) | Bounded by length |
| Realtime Pub/Sub (TCP fanout) | `{env}:realtime:pubsub:events` | Pub/Sub channel | Transient |
| Cache stampede lock | `{env}:coordination:lock:{sanitizedKey}` | String (`uuid`, `NX PX`) | `2000ms` |
