# Krikbuzz Live — Backend API Reference

All endpoints are implemented under `src/app/api/` with strict Zod input validation, standardized error envelopes (`{ error: { code, message, details } }`), and zero AI integrations.

## Health & Readiness
| Method | Path | Auth | Success | Notes |
|---|---|---|---|---|
| `GET` | `/api/health` | Public | `200 { status: "ok" }` | Pure liveness probe |
| `GET` | `/api/ready` | Public | `200 { status: "ready", checks: { database } }` / `503` | Probes PostgreSQL (`SELECT 1`) |

## Authentication & Identity
| Method | Path | Auth | Rate Limit | Body / Response |
|---|---|---|---|---|
| `POST` | `/api/auth/signup` | Public | `5/15m` IP | `{ name, email, password }` (`.strict()`, blocks `role`) → `200 { token, user }` + `HttpOnly` cookie; `409 EMAIL_ALREADY_EXISTS` |
| `POST` | `/api/auth/login` | Public | `10/15m` IP | `{ email, password }` → `200 { token, user }` + `HttpOnly` cookie; `401 INVALID_CREDENTIALS` |
| `POST` | `/api/auth/logout` | Public (CSRF checked) | — | Clears `auth-token` `HttpOnly` cookie → `204` |
| `GET` | `/api/auth/me` | Fan / Admin | — | Returns `200 { user: { id, name, email, role } }` (never exposes `passwordHash`) |

## Teams & Players
| Method | Path | Auth | Body / Query | Response |
|---|---|---|---|---|
| `GET` | `/api/teams` | Public | — | `200 { teams: [...] }` |
| `POST` | `/api/teams` | Admin (CSRF) | `{ name, shortName, teamType?, logoUrl?, colorPrimary?, colorSecondary? }` | `201 Team`; `409` duplicate `shortName` |
| `GET` | `/api/players` | Public | `?teamId=<uuid>` | `200 { players: [...] }` |
| `POST` | `/api/players` | Admin (CSRF) | `{ fullName, teamId?, playingRole, battingStyle?, bowlingStyle?, jerseyNumber? }` | `201 Player` |

## Match Management, Scoring & Replay
| Method | Path | Auth | Body / Query | Response |
|---|---|---|---|---|
| `GET` | `/api/matches` | Public | `?status=&format=t10\|t20\|odi\|t50\|test&sort=&order=&page=&pageSize=1..50` | `200 { matches, pagination }` (batched, N+1-free) |
| `POST` | `/api/matches` | Admin (CSRF) | `{ publicId, matchName, matchFormat, source, team1Id, team2Id, venueId?, scheduledStartAt? }` | `201` created match + Cycle 1 + Innings 1 (+ `simulator_states` if `source='simulator'`) |
| `GET` | `/api/matches/[id]` | Public | — | `200` match detail, teams, venue, toss, result, innings summaries |
| `PATCH` | `/api/matches/[id]` | Admin (CSRF) | `{ matchName?, matchFormat?, venueId?, scheduledStartAt? }` | `200`; `409` once play has begun |
| `POST` | `/api/matches/[id]/toss` | Admin (CSRF) | `{ winnerTeamId, decision: "bat_first"\|"field_first" }` | `201`; updates opening innings teams; `409` if started/duplicate |
| `POST` | `/api/matches/[id]/status` | Admin (CSRF) | `{ status, reason? }` | `200`; validated via `canTransitionMatchStatus` |
| `GET` | `/api/matches/[id]/scorecard` | Public | — | `200` authoritative derived batting/bowling/maidens/extras/FOW/partnerships/overs |
| `GET` | `/api/matches/[id]/innings` | Public | — | `200 { matchId, status, innings }` |
| `GET` | `/api/matches/[id]/overs` | Public | — | `200 { matchId, innings: [{ inningsId, inningsNumber, overs }] }` |
| `GET` | `/api/matches/[id]/balls` | Public | `?since=<seq>&limit=<1..500>` | `200 { balls, lastSeq, nextCursor, hasMore }` |
| `GET` | `/api/matches/[id]/timeline` | Public | `?limit=<1..200>` | `200 { matchId, lastSeq, events }` |
| `POST` | `/api/matches/[id]/deliveries` | Admin (CSRF) | Canonical delivery payload + `idempotencyKey` | `201` (or `200` deduplicated) via `recordDelivery` |
| `POST` | `/api/matches/[id]/simulate` | Admin | `{ action: "start"\|"pause"\|"resume"\|"stop"\|"status"\|"configure", intervalMs?: 500..60000, seed? }` | `200` fenced state (`30/60s` rate limit); `409` on provider matches |

## Predictions (Free-to-Play, Rule-Based — Zero AI)
| Method | Path | Auth | Body / Query | Response |
|---|---|---|---|---|
| `POST` | `/api/matches/[id]/predictions` | Fan / Admin (CSRF) | `{ innings, over, bucket: "0-5"\|"6-10"\|"11+", idempotencyKey? }` | `201` (or `200` dedup); `409 OVER_CLOSED` / `DUPLICATE_PREDICTION` |
| `GET` | `/api/matches/[id]/predictions/me` | Fan / Admin | — | `200 { matchId, summary, predictions }` |
| `POST` | `/api/matches/[id]/predictions/settle` | Admin (CSRF) | `{ innings, over }` | `200` atomic settlement (`10` exact, `3` adjacent, `0` miss) + `points_ledger` |

## Points Ledger & Leaderboards
| Method | Path | Auth | Query | Response |
|---|---|---|---|---|
| `GET` | `/api/matches/[id]/leaderboard` | Public | `?limit=1..100` | `200 { matchId, cycleId, entries }` (tie-broken: points DESC, exact DESC, settled ASC, userId ASC) |
| `GET` | `/api/leaderboard/global` | Public | `?limit=1..100&offset=0` | `200 { entries, pagination }` |
| `GET` | `/api/users/me/points` | Fan / Admin | `?limit=1..100` | `200 { totalPoints, entries }` (append-only `points_ledger`) |

## Chat & Deterministic Rule-Based Moderation (Zero AI)
| Method | Path | Auth | Body / Query | Response |
|---|---|---|---|---|
| `GET` | `/api/matches/[id]/chat` | Public | `?limit=1..100&before=<iso>` | `200 { matchId, messages, nextCursor, hasMore }` |
| `POST` | `/api/matches/[id]/chat` | Fan / Admin (CSRF) | `{ text, idempotencyKey? }` (`5/10s` rate limit) | `201` allowed message; `422 MODERATION_REJECTED` (zero DB chat row inserted) |
| `DELETE` | `/api/matches/[id]/chat/[messageId]` | Admin (CSRF) | `?reason=` | `200 { removed: true, id }` + audit records |
| `POST` | `/api/matches/[id]/chat/[messageId]/report` | Fan / Admin (CSRF) | `{ reason }` | `201 { reportId, createdAt }` |

## WebSocket Endpoint (Standalone EC2 Runtime)
- `WS /ws?matchId=<id>&since=<seq>` (auth via `Sec-WebSocket-Protocol: krikbuzz.v1, bearer.<jwt>` or first-frame `{"type":"auth","token":"..."}` — `?token=` query param rejected).
- Inbound frames: `auth`, `ping`, `unsubscribe`.
- Outbound frames: `ball`, `chat`, `leaderboard_updated`, `match_status`, `pong`, `error`.
