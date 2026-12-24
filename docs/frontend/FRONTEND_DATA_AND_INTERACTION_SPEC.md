# Frontend data and interaction specification

## 1. Data ownership & canonical contract alignment

The frontend is a presentation and interaction consumer, never a scoring or authorization authority. All calculations, delivery objects and state transitions come from the server using the exact canonical F-02 `Delivery` (`batterRuns`, `extras: { wides, noBalls, byes, legByes, penalty, total }`, `totalRuns`, `bowlerConcededRuns`, `legal`, `isFreeHit`, `wicket`) and F-01 (`cycleId`, `cycleNumber`, `streamEpoch`, `seq`) schemas defined in [API specification](../backend/API_SPECIFICATION.md) and [cricket engine](../backend/CRICKET_ENGINE_AND_SIMULATOR.md).

## 2. Live state, cursor & cycle rollover

1. Fetch initial consistent state (`GET /api/matches/:id`, `PROPOSED` additive) capturing `lastSeq`, `cycleId`, `cycleNumber`, `streamEpoch` and `state`.
2. Open `/ws?matchId=<id>&since=<lastSeq>` (passing optional JWT via `Sec-WebSocket-Protocol` or first-frame `auth`, **never** in query string).
3. Apply incoming `type: "ball"` frames strictly when `ball.seq === lastAppliedSeq + 1`:
   - Ignore `ball.seq <= lastAppliedSeq` (idempotent duplicate suppression).
   - If `ball.seq > lastAppliedSeq + 1`, show `RECOVERING` status and either wait for server reconciliation or fetch `GET /api/matches/:id/balls?since=<lastAppliedSeq>`.
   - If `ball.delivery.cycleNumber > currentCycleNumber`, reset local innings/scorecard/over-prediction displays to the new cycle while advancing `lastAppliedSeq = ball.seq`.
   - If WS closes with `4008 CURSOR_EXPIRED` or `4009 SNAPSHOT_REQUIRED`, reload `GET /api/matches/:id` before reconnecting.
4. Commentary (`type: "commentary"`), chat (`type: "chat"`), and `leaderboard_updated` events NEVER advance `lastAppliedSeq`.

## 3. Interaction state matrix

| Feature             | Server transport                                                                        | Client state                                                                   | Failure & edge-case behaviour                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| **Account**         | `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout` (`PROPOSED`)   | In-memory Bearer token (`sessionStorage` optional), `user` public object       | Preserve non-sensitive form inputs on error; never store token in URL or `localStorage` if avoidable                 |
| **Discovery**       | `GET /api/matches`                                                                      | Selected `matchId`                                                             | Empty list distinct from failed fetch (`503`)                                                                        |
| **Scoreboard**      | `GET /api/matches/:id` + `WS /ws`                                                       | `lastAppliedSeq`, `cycleNumber`, connection status (`LIVE/RECONNECTING/STALE`) | Never advance past a gap; show stale indicator offline                                                               |
| **Scorecard**       | `GET /api/matches/:id/scorecard` (`PROPOSED`)                                           | Selected innings tab                                                           | Render `extras` breakdown (`w, nb, b, lb, p`) and unavailable (`—`) for `0`-ball rates                               |
| **Predictions**     | `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions/me` (`PROPOSED`) | Selected bucket, pending submit lock                                           | On `409 OVER_CLOSED`, refresh snapshot and lock over UI                                                              |
| **Leaderboard**     | `GET /api/matches/:id/leaderboard`                                                      | Ranked `entries` for active `cycleId`                                          | Refresh on `leaderboard_updated` WS hint                                                                             |
| **Chat**            | `POST /api/matches/:id/chat`, `GET /api/matches/:id/chat` (`PROPOSED`), WS `"chat"`     | Draft input, pending submit                                                    | Preserve draft on `503 MODERATION_UNAVAILABLE` or network error; show clear policy error on `422`, cooldown on `429` |
| **Ask**             | `POST /api/matches/:id/ask`                                                             | Question input, answer string                                                  | Distinct loading, grounded `answer` and `503` unavailable states                                                     |
| **Admin Simulator** | `POST /api/matches/:id/simulate`                                                        | Visible only when `user.role === "admin"`                                      | Server enforces `403` regardless of UI; refresh status on uncertain network response                                 |

## 4. Accessibility, security & optional features

- Support full keyboard navigation, explicit ARIA labels and polite live-region announcements for connection status and form errors (do not spam screen readers on every ball).
- Render all chat and AI text through React's default text escaping (`dangerouslySetInnerHTML` forbidden); enforce strict CSP.
- Bonus features (wicket push notifications, PWA install, offline cached read-only scorecard with clear `STALE` badge, voice-to-text Ask input) remain optional and strictly secondary to core live recovery.
