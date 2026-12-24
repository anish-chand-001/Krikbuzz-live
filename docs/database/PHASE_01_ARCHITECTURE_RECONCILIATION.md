# Phase 1 — Architecture Reconciliation & Database Design Specification

**Date:** 2026-12-23
**Status:** Complete — Ready for Phase 2 Implementation (pending non-blocking confirmations noted in §16)
**Mode:** Read-only reconciliation against actual repository state (zero application code, schema, migration, or config changes made)
**Source inputs:**
- [PHASE_00_DATABASE_DISCOVERY.md](PHASE_00_DATABASE_DISCOVERY.md) (`REPO_EVIDENCE`)
- Complete Database & Cloud Architecture V3 + Phase 1 Approval (`APPROVED`)
- [PRD](../product/PRD.md) & [API Specification](../backend/API_SPECIFICATION.md) (`PRD`)

---

## 1. Final Architecture Decisions & Traceability

| # | Decision | Status / Source | Rationale |
|---|---|---|---|
| D-01 | **Primary DB & ORM**: Supabase PostgreSQL + Drizzle ORM + Drizzle Kit | `APPROVED` (`V3`) | Preserves existing `drizzle-orm@0.39.2` / `pg@8.13.0` investment; no migration to RDS. |
| D-02 | **Backend & Runtimes**: Next.js Route Handlers/services + AWS EC2 (Docker Compose) for persistent `/ws`, simulator, outbox & workers + S3 + CloudWatch | `APPROVED` (`V3`) | Avoids serverless timeouts for persistent sockets/loops without introducing microservices, EKS, Kafka, or RDS. |
| D-03 | **Match Identifiers**: Retain `matches.id` as `UUID PRIMARY KEY`; add `matches.public_id TEXT UNIQUE NOT NULL` (e.g. `'demo'`) | `APPROVED` (`Phase 1 #1`) | Preserves all UUID internal foreign keys while fulfilling fixed public route IDs (`/matches/demo/...`). |
| D-04 | **External Supabase DB State**: Marked **`UNKNOWN`**; `.env` currently holds placeholder `DATABASE_URL` and `src/database/migrations/` is empty | `REPO_EVIDENCE` (`Phase 1 #2`) | Never execute `db:push`, migrations, or destructive SQL until target DB is positively identified as an isolated dev DB. |
| D-05 | **Format Identifiers**: Canonical lowercase `'t10'`, `'t20'`, `'odi'`, `'t50'`, `'test'` matching `FormatConfig.ts` | `APPROVED` (`Phase 1 #4`) | Single source of truth; zero second format enum. |
| D-06 | **Extras Representation**: Canonical snake_case keys `wides`, `no_balls`, `byes`, `leg_byes`, `penalty_runs` (+ `total` derived in domain) | `APPROVED` (`Phase 1 #4`) | Matches existing `src/cricket/domain/Delivery.ts` and avoids duplicating scalar columns + JSONB blindly. |
| D-07 | **Canonical `match_status` Enum**: `scheduled`, `ready`, `toss_completed`, `live`, `innings_break`, `super_over_pending`, `super_over_in_progress`, `interrupted`, `completed`, `abandoned`, `no_result` | `RECOMMENDED` (`Phase 1 #4`) | Reconciles `Match.ts` lifecycle states (`SCHEDULED`..`NO_RESULT`) and PRD statuses (`scheduled`, `live`, `innings_break`, `interrupted`, `completed`, `abandoned`) into one lowercase snake_case DB enum mapped 1:1 from the domain layer. |
| D-08 | **Match-Global Sequence Allocator**: `matches.last_event_sequence BIGINT NOT NULL DEFAULT 0` incremented inside the write transaction | `APPROVED` (`V3 §12.2`) | Avoids a separate `match_streams` table; rolls back cleanly on failure; never resets across innings or `match_cycles`. |
| D-09 | **Canonical Event Log & Outbox**: Append-only `match_events` (`UNIQUE (match_id, sequence)`) + `outbox_events` referencing `event_id` (`UNIQUE`) without duplicating full event payload | `APPROVED` (`V3 §12.3–12.4`) | Eliminates dual-payload drift; supports at-least-once delivery with idempotent consumers. |
| D-10 | **Shared Background Work**: Single `work_items` table with lease/retry metadata (no separate `ai_job_records` or `work_attempts`) | `APPROVED` (`V3 §13`) | Sufficient operational visibility for MVP without redundant queue tables. |
| D-11 | **Match Snapshots**: **Defer `match_state_snapshots`** in MVP; serve bounded paginated replay from `match_events` / `deliveries` | `RECOMMENDED` (`Phase 1 #3`) | Revisit when replay depth (`> 500` events) or measured recovery latency exceeds `500 ms` p95. |
| D-12 | **Redis / ElastiCache / ALB / Auto Scaling**: **Deferred** in Stage 1 MVP; single EC2 instance + PostgreSQL polling/reconciliation | `APPROVED` (`V3 §1.1, §25`) | Avoids premature infrastructure; multi-instance fan-out path remains cleanly decoupled behind publisher interface. |
| D-13 | **API Contracts & Roles**: `GET /api/health` → `{ status: 'ok' }`; `GET /api/ready` for DB readiness; `POST /api/auth/login` → `{ token, user }`; roles `'fan'` and `'admin'` | `APPROVED` (`Phase 1 #6`) | Zero existing internal consumers (`0` hits in `src/` & `tests/`); matches PRD §22 verbatim. |
| D-14 | **Targeted Cricket Engine Fixes**: Fix confirmed bugs in `Wicket.ts`, `PlayerStats.ts`, `Target.ts`, `scoringEngine.ts`, `T20Rules.ts` with regression tests before DB integration | `APPROVED` (`Phase 1 #5`) | Preserves pure domain layer without rewriting; eliminates inverted free-hit, bowling-run, winner-label, and double-counting bugs. |
| D-15 | **Points Ledger & Leaderboard**: `points_ledger` is authoritative (append-only, compensating entries for corrections); `match_leaderboard_entries` is a rebuildable projection | `APPROVED` (`V3 §14–15`) | Prevents double-awarding on retry and keeps leaderboard derived from ledger truth. |

---

## 2. Existing Schema vs Proposed V3 Schema Classification

| Component / Table | Existing Repository Artifact | Classification | Action / Decision |
|---|---|---|---|
| `users` (`user`) | `src/database/schema/prediction.ts` (`user`) | **Existing but incomplete** | Move to `identity.ts`; rename table to `users` (avoid PG reserved keyword `user`); add `normalized_email UNIQUE`, `account_status`, `email_verified_at`, `updated_at`; remove inline `role` CHECK once `user_roles` owns RBAC. |
| `user_roles` | Missing | **Missing and required** | Create in `identity.ts` (`UNIQUE (user_id, role)`, `role IN ('fan', 'admin')`). |
| `user_sessions` | Missing | **Optional future capability** | **Defer** for MVP unless immediate server-side JWT revocation/logout persistence is turned on in auth phase (`login/route.ts` currently uses stateless HS256 JWT `4h`). |
| `admin_audit_logs` | Missing | **Missing and required** | Create in `identity.ts` for sensitive admin actions (simulator start/pause/resume, corrections). |
| `team` (`teams`) | `src/database/schema/match.ts` (`team`) | **Existing and correct (minor extend)** | Keep UUID PK; add `team_type`, `updated_at` (`country_id` deferred with `countries`). |
| `venue` (`venues`) | `src/database/schema/match.ts` (`venue`) | **Existing and correct** | Reuse existing `venue` table as-is (`matches.venue_id` nullable FK `ON DELETE RESTRICT`); defer lat/lng/timezone expansion. |
| `player` (`players`) | `src/database/schema/match.ts` (`player`) | **Existing but incomplete** | Keep UUID PK; make `team_id` nullable (already nullable); add `updated_at` (`date_of_birth`/`country_id` optional/deferred). |
| `countries`, `team_players`, `competitions`, `competition_seasons`, `competition_stages`, `competition_teams`, `fixtures`, `points_table_entries` | Missing | **Optional future capability** | **Defer** — not needed for demo match or P0/P1 flows; no circular `fixtures.match_id`. |
| `matches` (`match`) | `src/database/schema/match.ts` (`match`) | **Conflicting / incomplete** | Retain UUID PK; add `public_id TEXT UNIQUE NOT NULL`, `match_name`, `match_format` (`t10\|t20\|odi\|t50\|test`), `source` (`simulator\|provider`), `current_cycle_id` (nullable), `last_event_sequence BIGINT NOT NULL DEFAULT 0`, canonical `match_status` enum. |
| `match_cycles` | Missing | **Missing and required** | Create in `match.ts` (`UNIQUE (match_id, cycle_number)`). |
| `match_teams` | Missing | **Missing and required** | Create in `match.ts` (`UNIQUE (match_id, team_id)`, `team_position IN (1, 2)`). Keep `home_team_id`/`away_team_id` on `matches`? No duplicate — `match_teams` owns participation, OR keep `home_team_id`/`away_team_id` on `matches` and sync via `match_teams` (Decision: **`match_teams` is authoritative** for participating teams; keep nullable/optional convenience references only if existing code reads them — **0** readers exist, so `match_teams` avoids redundant truth!). |
| `match_squads` | Missing | **Missing and required** | Create in `match.ts` (`UNIQUE (match_id, player_id)`). |
| `match_tosses` | Missing | **Missing and required** | Create in `match.ts` (`UNIQUE (match_id)` or `(match_id, cycle_id)` — **use `(match_id, cycle_id)`** so repeated demo cycles can each record a toss!). |
| `match_results` | Missing | **Missing and required** | Create in `match.ts` (`UNIQUE (match_id, cycle_id)`). |
| `innings` | `src/database/schema/match.ts` (`innings`) | **Conflicting / incomplete** | Add `cycle_id`, `bowling_team_id`, `legal_balls`, `extras_total`, `started_at`, `completed_at`, `updated_at`; remove `number IN (1, 2)` limit (allow `>= 1` for Test/Super Over); replace `UNIQUE (match_id, team_id)` with `UNIQUE (cycle_id, innings_number)`; composite FK `(cycle_id, match_id)` → `match_cycles`. |
| `player_match_stats` | `src/database/schema/match.ts` (`player_match_stats`) | **Unnecessary / conflicting projection** | Existing typo `Extras` and `UNIQUE (match_id, player_id)` breaks multi-innings Test stats; **0** readers in `src/`. Mark **deferred projection** (derive scorecard from `deliveries` in MVP, avoiding duplicate stats truth!). Preserve table definition? Since `0` migrations exist and DB state is `UNKNOWN`, **defer creating** it in MVP migration (document clearly in case external DB already has it). |
| `deliveries` (`delivery`) | `src/database/schema/delivery.ts` (`delivery`) | **Conflicting / incomplete** | Add `cycle_id`, `delivery_order` (`UNIQUE (innings_id, delivery_order)`), `legal`, `total_runs`, `bowler_conceded_runs`, `idempotency_key` (`UNIQUE (match_id, idempotency_key)`); fix `legBys` typo; drop duplicate JSON `extras` or keep 5 scalar cols + computed `total` (scalar cols `wides, no_balls, byes, leg_byes, penalty_runs` are authoritative & indexed/CHECK-validated!); remove broken `ball_in_over 1..6`, `no_extras_with_result`, `valid_wickets` CHECKs; add composite FK `(innings_id, cycle_id, match_id)`. |
| `delivery_wickets` | Missing | **Missing and required** | Create in `delivery.ts` referencing `deliveries.id`, `dismissed_player_id`, `dismissal_type`, `fielder_id` (`NULL` allowed). Replaces ambiguous `wicket_type`/`wicket_description` duplication on `deliveries`. |
| `match_events` | Missing | **Missing and required** | Create in `events.ts` (`UNIQUE (match_id, sequence)`, append-only canonical history). |
| `outbox_events` (`outbox_event`) | `src/database/schema/delivery.ts` (`outbox_event`) | **Conflicting / incomplete** | Move to `events.ts`; reference `event_id UUID UNIQUE NOT NULL REFERENCES match_events(id)`; add `processing_status`, `attempt_count`, `max_attempts`, `available_at`, `locked_at`, `lease_expires_at`, `published_at`, `last_error`, `created_at`; **do not duplicate `payload`**. |
| `work_items` | Missing | **Missing and required** | Create in `events.ts` with `job_type`, `dedupe_key UNIQUE`, `payload`, `status`, `priority`, `attempt_count`, `max_attempts`, `available_at`, `locked_at`, `lease_expires_at`, `last_error`, `completed_at`. |
| `work_attempts`, `ai_job_records`, `idempotency_keys`, `match_state_snapshots` | Missing | **Unnecessary / Deferred** | **Do not implement** in MVP (`work_items` owns job state; domain unique keys own idempotency; `match_events` serves bounded replay). |
| `prediction_rounds` | Missing | **Missing and required** | Create in `prediction.ts` (`UNIQUE (innings_id, over_number)`). |
| `predictions` (`prediction`) | `src/database/schema/prediction.ts` (`prediction`) | **Conflicting / broken** | Replace broken `EXISTS (...)` `CHECK` subquery & betting fields with `prediction_round_id`, `user_id`, `predicted_bucket ('0-5'\|'6-10'\|'11+')`, `idempotency_key`, `submitted_at`, `UNIQUE (prediction_round_id, user_id)`. |
| `prediction_results` | Missing | **Missing and required** | Create in `prediction.ts` (`prediction_id UNIQUE`, `actual_bucket`, `awarded_points IN (0, 3, 10)`, `result_type`, `settled_at`). |
| `points_ledger` | Missing | **Missing and required** | Create in `prediction.ts` (append-only, `points_delta`, `source_type`, `source_id`, `idempotency_key UNIQUE`, `ON DELETE RESTRICT`). |
| `match_leaderboard_entries` (`prediction_leaderboard`) | `src/database/schema/prediction.ts` (`prediction_leaderboard`) | **Conflicting / broken** | Replace broken `EXISTS (...)` `CHECK` subquery; make rebuildable projection keyed by `(match_id, cycle_id, user_id)`. |
| `global_leaderboard_entries` | Missing | **Optional future capability** | **Defer** (PRD §23.4 future scope; derivable later from `points_ledger`). |
| `chat_messages`, `chat_moderation_records` | Missing | **Missing and required** | Create in `community.ts` (`chat_messages` persists accepted messages only; `chat_moderation_records` records audit metadata without storing raw abusive text). |
| `chat_user_restrictions` | Missing | **Optional future capability** | **Defer** until persistent bans/mutes are implemented. |
| `ai_commentary`, `ai_ask_requests`, `ai_usage_records` | Missing | **Missing and required** | Create in `community.ts` (`ai_commentary` unique per `(delivery_id, version)`; `ai_usage_records` uses `NUMERIC(12,6)` for `estimated_cost`, never float). |
| `data_correction_logs` | Missing | **Missing and required** | Create in `events.ts` for auditable historical corrections (`ON DELETE RESTRICT` on actor/match refs where applicable). |
| `simulator_states` | Missing (needed by P0 `SCORE-002`) | **Missing and required** | **Reconciliation note:** V3 lists Simulator worker on EC2 (`§3.4, §22.2`); minimal `simulator_states` row (`match_id PK`, `desired_status`, `lease_owner`, `ownership_generation`, `lease_expires_at`, `last_tick_at`) is needed to prevent duplicate active simulators (`PRD §6.4`). Include in `match.ts`! |

---

## 3. Approved MVP Table Inventory (`30` Tables) & Deferred Inventory (`16` Items)

**Core MVP + P0/P1 Tables to Implement (`30` tables — zero unnecessary duplicates):**
1. **Identity & Audit (`3`)**: `users`, `user_roles`, `admin_audit_logs`
2. **Master Data (`3`)**: `teams`, `venues`, `players`
3. **Match Management (`7`)**: `matches`, `match_cycles`, `match_teams`, `match_squads`, `match_tosses`, `match_results`, `simulator_states`
4. **Scoring (`3`)**: `innings`, `deliveries`, `delivery_wickets`
5. **Events, Jobs & Audit (`4`)**: `match_events`, `outbox_events`, `work_items`, `data_correction_logs`
6. **Predictions & Leaderboard (`5`)**: `prediction_rounds`, `predictions`, `prediction_results`, `points_ledger`, `match_leaderboard_entries`
7. **Chat & AI (`5`)**: `chat_messages`, `chat_moderation_records`, `ai_commentary`, `ai_ask_requests`, `ai_usage_records`

**Deferred Tables (`16` items — NOT created in MVP migration):**
- `user_sessions` (defer until token revocation/logout persistence is enabled)
- `countries`, `team_players` (international catalogue not needed for demo squads)
- `competitions`, `competition_seasons`, `competition_stages`, `competition_teams`, `fixtures`, `points_table_entries` (league scheduling out of MVP scope)
- `player_match_stats` (derived projection; calculate from `deliveries` until perf requires materialization)
- `global_leaderboard_entries` (future scope per PRD)
- `chat_user_restrictions` (future moderation bans/mutes)
- `match_state_snapshots` (deferred; paginated `match_events` replay suffices for MVP)
- `work_attempts`, `ai_job_records`, `idempotency_keys` (redundant with `work_items` & domain unique keys)

---

## 4. Canonical Identifiers, Enums & Naming Conventions

- **Primary Keys**: `UUID DEFAULT gen_random_uuid()` on all tables.
- **Public Match ID**: `matches.public_id TEXT UNIQUE NOT NULL` (e.g. `'demo'`); internal FKs always reference `matches.id` (`UUID`).
- **Timestamps**: `TIMESTAMPTZ` everywhere (`created_at`, `updated_at`, `occurred_at`, `started_at`, `completed_at`, `available_at`, `locked_at`, `lease_expires_at`, `published_at`).
- **Exact Numeric Types**: `BIGINT` for `matches.last_event_sequence` and `match_events.sequence`; `INTEGER` for runs/balls/points; `NUMERIC(12, 6)` for `ai_usage_records.estimated_cost`. Never floating-point for counts or costs.
- **Canonical Enums** (PostgreSQL `pgEnum`, lowercase `snake_case`):
  - `user_role`: `'fan'`, `'admin'`
  - `account_status`: `'active'`, `'suspended'`, `'disabled'`
  - `match_format`: `'t10'`, `'t20'`, `'odi'`, `'t50'`, `'test'` *(matches `FormatConfig.ts`)*
  - `match_source`: `'simulator'`, `'provider'`
  - `match_status`: `'scheduled'`, `'ready'`, `'toss_completed'`, `'live'`, `'innings_break'`, `'super_over_pending'`, `'super_over_in_progress'`, `'interrupted'`, `'completed'`, `'abandoned'`, `'no_result'`
  - `toss_decision`: `'bat_first'`, `'field_first'` *(matches `Match.ts`)*
  - `match_result_type`: `'win_by_runs'`, `'win_by_wickets'`, `'tie'`, `'draw'`, `'no_result'`, `'abandoned'`, `'super_over'`
  - `innings_status`: `'not_started'`, `'in_progress'`, `'completed'`, `'abandoned'`, `'declared'`
  - `wicket_kind`: `'bowled'`, `'caught'`, `'caught_and_bowled'`, `'lbw'`, `'stumped'`, `'run_out'`, `'hit_wicket'`, `'obstructing_the_field'`, `'timed_out'`, `'retired_hurt'`, `'retired_out'`
  - `event_type` (canonical `match_events`): `'match.started'`, `'match.cycle.started'`, `'innings.started'`, `'delivery.recorded'`, `'over.completed'`, `'wicket.fallen'`, `'innings.completed'`, `'match.completed'`, `'prediction.settled'`, `'chat.posted'`, `'commentary.created'`
  - `outbox_status`: `'pending'`, `'processing'`, `'published'`, `'dead_letter'`
  - `work_status`: `'pending'`, `'leased'`, `'completed'`, `'dead_letter'`
  - `prediction_bucket`: `'0-5'`, `'6-10'`, `'11+'`
  - `prediction_round_status`: `'open'`, `'locked'`, `'settled'`, `'cancelled'`
  - `prediction_result_type`: `'exact'`, `'adjacent'`, `'miss'`, `'cancelled'`
  - `simulator_status`: `'idle'`, `'active'`, `'paused'`
  - `moderation_decision`: `'allowed'`, `'rejected'`, `'unavailable'`

*(Note: `match.cycle.started`, `delivery.recorded`, etc. are canonical internal `match_events.event_type` values; the WebSocket wire envelope preserves PRD mandatory `"type": "ball"` for delivery broadcasts!)*

---

## 5. Entity Relationships & Composite Foreign-Key Strategy

```mermaid
erDiagram
  users ||--o{ user_roles : has
  users ||--o{ predictions : submits
  users ||--o{ points_ledger : earns
  users ||--o{ chat_messages : posts
  users ||--o{ admin_audit_logs : performs

  matches ||--o{ match_cycles : contains
  matches ||--o{ match_teams : includes
  matches ||--o{ match_squads : selects
  matches ||--o| simulator_states : controls
  matches ||--o{ match_events : emits

  match_cycles ||--o{ innings : contains
  match_cycles ||--o| match_tosses : records
  match_cycles ||--o| match_results : concludes
  match_cycles ||--o{ match_events : scopes

  innings ||--o{ deliveries : contains
  deliveries ||--o| delivery_wickets : records
  deliveries ||--o{ ai_commentary : comments

  match_events ||--|| outbox_events : schedules

  innings ||--o{ prediction_rounds : defines
  prediction_rounds ||--o{ predictions : receives
  predictions ||--o| prediction_results : settles
```

- **Composite FKs preventing cross-match / cross-cycle corruption**:
  - `match_cycles`: `UNIQUE (id, match_id)`
  - `innings`: `UNIQUE (id, cycle_id, match_id)`, FK `(cycle_id, match_id) REFERENCES match_cycles (id, match_id)`
  - `deliveries`: FK `(innings_id, cycle_id, match_id) REFERENCES innings (id, cycle_id, match_id)`
  - `match_events`: FK `(cycle_id, match_id) REFERENCES match_cycles (id, match_id)`
  - `match_tosses` & `match_results`: FK `(cycle_id, match_id) REFERENCES match_cycles (id, match_id)`
  - `prediction_rounds`: FK `(innings_id, cycle_id, match_id) REFERENCES innings (id, cycle_id, match_id)`
- **Delete policies**:
  - `ON DELETE RESTRICT` on all historical cricket, user-owned prediction, ledger, event, delivery, chat, and audit references.
  - `ON DELETE CASCADE` only on pure dependent rows if safe (`user_roles` → `users` allowed; `outbox_events` → `match_events` uses `RESTRICT` so unpublished history is never silently vanished).

---

## 6. Cricket Domain-to-Database Mapping & Approved Engine Fixes

| Domain concept (`src/cricket/`) | Defect confirmed in Phase 0 | Minimal approved fix (Phase 3, before DB wiring) | DB mapping |
|---|---|---|---|
| `FormatConfig.ts` | Lowercase `'t10'\|'t20'\|'odi'\|'t50'\|'test'` already works | Keep untouched; reuse directly for `match_format` validation and limits | `matches.match_format` (`pgEnum`) |
| `Delivery.ts` (`Extras`) | Snake_case `{ wides, no_balls, byes, leg_byes, penalty_runs, total }`; `calculateStrikeRotation` ignores odd extra runs & non-striker run-out | Preserve snake_case keys; fix strike rotation for odd runs on byes/leg-byes/wides/no-balls and dismissed-end handling; keep `isLegalDelivery` | 5 scalar `INTEGER` cols on `deliveries` + derived `total_runs` / `bowler_conceded_runs` / `legal` |
| `Wicket.ts` | `isValidWicketOnFreeHit` wrongly allows `bowled`, `caught_keeper`, `hit_wicket` and omits `run_out` | Restrict free-hit valid dismissals to `['run_out', 'obstructing_the_field']` (plus `retired_hurt` non-dismissal) and add regression tests | `delivery_wickets` (`dismissal_type`, `dismissed_player_id`, `fielder_id`) |
| `PlayerStats.ts` | `calculateBowlingStats` adds `totalRuns` (includes byes/leg-byes/penalties) and credits all wickets (incl. `run_out`) | Use `delivery.bowlerConcededRuns` and exclude `run_out` / `retired_hurt` / `retired_out` / `timed_out` / `obstructing_the_field` from bowler wickets | Derived from `deliveries` + `delivery_wickets` |
| `Target.ts` | `determineWinner` swaps `'runs'` and `'wickets'` `resultType` | Chasing team wins by wickets remaining (`maxWickets - secondInningsWickets`); defending team wins by runs (`firstInningsRuns - secondInningsScore`) | `match_results` (`result_type`, `winning_margin`) |
| `scoringEngine.ts` | Hardcodes `over >= 20` / `120` balls, uses 0-indexed `over` | Accept optional `FormatConfig` (default `T20_FORMAT`); standardize **1-indexed `over` (`>= 1`)** across engine & `T20Rules.ts` | `deliveries.over_number` (`>= 1`), `deliveries.legal_ball_in_over` (`0..6`), `deliveries.delivery_order` (`>= 1`) |
| `T20Rules.ts` | `validateT20Delivery` double-counts `batterRuns` via `batterRuns + bowlerConcededRuns + extras.total`; rejects `position > 6` on overs with wides/no-balls; line 354 hardcodes `false` for free hit | Fix `expectedTotal = batterRuns + extras.total`; validate `legalBallInOver <= 6` rather than raw `position <= 6`; check `delivery.isFreeHit` in `getValidWicketTypes` | Enforced in engine + `deliveries` CHECKs |

---

## 7. Transactions, Sequence Allocation, Outbox & Background Jobs

### Canonical lock acquisition order (deadlock prevention)
1. `simulator_states` (only for simulator ticks)
2. `matches` (`FOR UPDATE` via sequence increment)
3. `match_cycles` / `innings`
4. `deliveries` / `delivery_wickets` / `prediction_rounds` / `predictions`
5. `match_events` / `outbox_events` / `work_items`

**Never** perform AI provider calls, moderation HTTP calls, S3 uploads, or Redis calls inside a database transaction.

### Atomic delivery transaction
1. Validate delivery via pure `src/cricket/` engine (outside DB write lock or before insert).
2. Begin PostgreSQL transaction (`withTransaction` with typed `drizzle<typeof schema>`).
3. If simulator: lock & verify `simulator_states.desired_status = 'active'` AND `ownership_generation = $claimedGen`.
4. Check idempotency (`deliveries` by `(match_id, idempotency_key)`). Return existing committed result if matched.
5. Lock `matches` row & allocate match-global sequence atomically:
   ```sql
   UPDATE matches
   SET last_event_sequence = last_event_sequence + 1, updated_at = now()
   WHERE id = $1
   RETURNING last_event_sequence;
   ```
6. Lock & validate active `innings`, insert `deliveries` (and `delivery_wickets` if wicket), update `innings` totals (`total_runs`, `total_wickets`, `legal_balls`, `extras_total`).
7. Insert canonical `match_events` row (`event_type = 'delivery.recorded'`, `sequence = $allocated`).
8. Insert `outbox_events` row referencing `event_id` (`processing_status = 'pending'`).
9. Enqueue optional async `work_items` (`ai_commentary`, and `prediction_settle` when over completes) with `ON CONFLICT (dedupe_key) DO NOTHING`.
10. Commit. On any failure, PostgreSQL rolls back `last_event_sequence`, `deliveries`, `innings`, `match_events`, `outbox_events`, and `work_items` together.

### Outbox & `work_items` lifecycle
- **Claim (short TX):** `SELECT ... WHERE processing_status = 'pending' AND available_at <= now() OR (processing_status = 'processing' AND lease_expires_at < now()) ORDER BY available_at ASC LIMIT $batch FOR UPDATE SKIP LOCKED`, set `processing_status = 'processing'`, increment `attempt_count`, set `locked_at = now()`, `lease_expires_at = now() + interval '15 seconds'`, commit immediately.
- **Execute (outside TX):** Publish to WebSocket / invoke AI provider with bounded timeout.
- **Complete / retry (short TX):** Mark `'published'` / `'completed'` (verifying lease ownership), or reschedule with exponential backoff + jitter (`min(60s, 2^attempts * 1s + jitter)`); transition to `'dead_letter'` after `max_attempts` (`20` for outbox, `5` for AI commentary, `10` for deterministic prediction settlement).
- **Guarantee:** Strictly **at-least-once** delivery; consumers deduplicate by `(match_id, sequence)` or `event_id`.

---

## 8. Replay, Cursor & Snapshot Decision

- **Replay source:** `match_events` (indexed by `UNIQUE (match_id, sequence)`) joined/filtered to `delivery.recorded` for `GET /api/matches/:id/balls?since=<seq>` and WS replay.
- **Cursor semantics:** `since` = last applied integer sequence (`0` = none applied). Negative, non-integer, or `since > matches.last_event_sequence` → HTTP `400 INVALID_CURSOR` / WS close `4002`.
- **Bounded pages:** Default `200`, max `500` events per replay page.
- **Race-free WS handoff:** Register room subscription + `liveBuffer` → query committed high-water `matches.last_event_sequence` → replay `(since, hwm]` → drain & deduplicate `liveBuffer` → transition to `LIVE` (periodic PG tail reconciliation catches dropped notifications).
- **Snapshots:** **Deferred** in MVP (`match_state_snapshots` not created). **Trigger to add:** when replay backlog routinely exceeds `500` events or p95 replay latency exceeds `500 ms` under measured testing.

---

## 9. Auth, API Contract Changes & Affected Consumers

| Endpoint / Item | Current State | Approved Target | Existing Code Consumers Found |
|---|---|---|---|
| `GET /api/health` | `{ status: 'healthy', checks: ... }` | `{ status: 'ok' }` (pure liveness) | `0` hits in `src/` / `tests/` |
| `GET /api/ready` | Missing | Separate readiness probe checking PostgreSQL (`SELECT 1`) | New endpoint |
| `POST /api/auth/login` | `{ status: 'success', data: { user, token } }`, `password min(8)` | `{ token, user }` (preserve HttpOnly cookie decision separately if browser uses cookies + Bearer) | `0` hits in `src/` / `tests/` |
| `users` role | `'viewer'\|'batter'\|'bowler'\|'admin'` | `user_roles` (`'fan'`, `'admin'`) | `0` hits in `src/` / `tests/` |
| `password` min length | `login/route.ts` uses `min(8)`; `AUTH_AND_SECURITY.md` proposes `min(10)` | Keep `login` accepting `min(1)`/`min(8)` on existing accounts, enforce `min(10)` on new signups (`PROPOSED` confirmation) | `0` external consumers |
| Rate limiter | `RateLimiterRes` bug returns `isLimited: false` | Fix to `isLimited: true`, make Redis optional (in-memory/PG fallback for MVP) | `login/route.ts` calls `consume('login', ip)` |

---

## 10. Environment, Cloud & Migration Safety Strategy

- **Environment state (non-secret check executed 2026-12-23):**
  - `.env` exists with `DATABASE_URL` = **placeholder**, `DIRECT_DATABASE_URL` = **absent**, `DB_HOST` = **localhost**, `REDIS_URL` = **localhost**, `OPENAI_API_KEY` = **placeholder**, `NODE_ENV` = **development**.
  - **`.gitignore` is missing** → creating `.gitignore` is the **#1 first action in Phase 2** before any VCS init.
- **Connection strategy:**
  - `DATABASE_URL` → Supabase pooler URL (runtime web & EC2 workers, bounded pool size, verified TLS when remote/production).
  - `DIRECT_DATABASE_URL` → Supabase direct/session URL (`5432`) for Drizzle Kit migrations.
- **Migration policy:**
  - Remote Supabase DB state is **`UNKNOWN`**.
  - Phase 2 will run `drizzle-kit generate` ONLY and statically inspect the generated SQL for zero destructive ops (`DROP`, `TRUNCATE`), zero subquery `CHECK`s, valid composite FKs, and indexes.
  - **Do NOT execute `db:push` or `db:migrate`** until the user supplies/confirms an isolated dev PostgreSQL/Supabase URL.

---

## 11. Risks, Remaining Blockers & Assumptions

| Item | Status | Impact / Mitigation |
|---|---|---|
| Missing `.gitignore` while `.env` exists | **Action in Phase 2 Task 2** | High secret-leak risk once Git initialized; fix first in Phase 2. |
| Remote Supabase DB state `UNKNOWN` | **Blocker for executing migrations** | Generate & inspect SQL only until owner confirms isolated dev DB target. |
| `src/error.tsx`, `src/globals.css`, `src/layout.tsx`, `src/loading.tsx`, `src/providers.tsx` are empty directories | **Cleanup note (non-DB)** | Do not touch in DB phases; flag for Next.js UI phase. |
| `drizzle-orm@0.39.2` vs `drizzle-kit@0.31.1` skew | **Watch item** | Test `drizzle-kit generate` cleanly; verify generated SQL carefully before alignment. |
| `src/lib/rate-limiter.ts` `RateLimiterRes` bug | **Fix in Phase 4** | Fails open on quota exceeded; unit-test `429` behavior explicitly. |
| Cricket engine defects (`Wicket.ts`, `PlayerStats.ts`, `Target.ts`, `scoringEngine.ts`, `T20Rules.ts`) | **Fix first in Phase 3** | Approved minimal fixes + regression tests before wiring DB persistence. |
| Hosting region alignment (EC2 ↔ Supabase) & AWS budget alerts | **Open (before AWS deploy)** | Select EC2 region matching Supabase region to minimize per-delivery DB RTT. |
| `100,000` concurrent fans | **Future target (unmeasured)** | Single EC2 MVP is a SPOF; never claim 100k capacity without progressive load tests. |

---

## 12. Exact Next Implementation Steps (Phase 2)

1. Create root `.gitignore` protecting `.env*` (keeping `.env.example`), `node_modules`, `.next`, `tsconfig.tsbuildinfo`.
2. Update `package.json` (`drizzle-kit` 0.31 scripts without trailing `pg`, move `ioredis` to `dependencies` or keep optional, wire `db:seed` to `src/database/seeds/demo.ts`) and `drizzle.config.ts` (`DIRECT_DATABASE_URL` / `DATABASE_URL` with proper TLS).
3. Update `src/lib/env.ts` (make Redis/AI/AWS optional, add `DIRECT_DATABASE_URL`, `AWS_*`, `REALTIME_*`, `LOG_*`, redact secrets), update `.env.example`, and write `docs/deployment/ENVIRONMENT_SETUP.md`.
4. Harden `src/database/index.ts` (proper TLS, env-bounded pool, typed `withTransaction<T>` with `<typeof schema>`, `pool.on('error')`, graceful `closePool()`).
5. Implement the reconciled Drizzle schema across `identity.ts`, `match.ts`, `delivery.ts`, `events.ts`, `prediction.ts`, `community.ts`, `index.ts`.
6. Generate initial migration SQL via `pnpm db:generate`, inspect SQL line-by-line (no execution against unverified DB), and replace placeholder `src/database/schema.test.ts` with real schema metadata/constraint tests.
