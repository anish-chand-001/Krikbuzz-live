# Database design

This document defines the authoritative conceptual and relational PostgreSQL schema (`PROPOSED` pending Phase 0 migration approval). It is NOT an executable SQL migration. All primary keys are `UUID` unless explicitly noted (`Match.id` is `TEXT` to support `"demo"`), all timestamps are `TIMESTAMPTZ`, and all numeric counters/runs/points are non-negative integers.

---

## 1. Entity hierarchy and ownership (F-01 & F-08)

```text
Match (1) ──▶ (*) MatchCycle (1) ──▶ (*) Innings (1) ──▶ (*) Delivery
  │                  │                   │
  ├─ MatchSnapshot   ├─ Prediction       ├─ Commentary (via Delivery)
  ├─ SimulatorState  └─ Summary          └─ WorkItem / OutboxEvent
  └─ ChatMessage
```

- **`Match` / `MatchCycle`**: `Match.id = "demo"` persists permanently; each playthrough creates a distinct `MatchCycle` (`cycleNumber` 1, 2, 3...).
- **`MatchSnapshot`**: Holds the single authoritative row locked (`SELECT ... FOR UPDATE`) during delivery commits and prediction eligibility checks, allocating contiguous `last_seq + 1` per `match_id` across cycles within `stream_epoch`.
- **`Delivery`**: Uses explicit integer columns for `batter_runs` and all 5 extra components (`wides`, `no_balls`, `byes`, `leg_byes`, `penalty_runs`), enforcing the exact canonical F-02 representation via database `CHECK` constraints.

---

## 2. Table specifications

### `users` (`User`)

| Field           | Type          | Nullable | Default             | Constraint                                         | Purpose                          |
| --------------- | ------------- | -------- | ------------------- | -------------------------------------------------- | -------------------------------- |
| `id`            | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                      | Stable user identifier           |
| `name`          | `TEXT`        | No       | —                   | `CHECK (char_length(trim(name)) BETWEEN 1 AND 80)` | Public display name              |
| `email`         | `TEXT`        | No       | —                   | `UNIQUE` (case-insensitive lowercase)              | Login identifier                 |
| `password_hash` | `TEXT`        | No       | —                   | `CHECK (password_hash LIKE '$argon2id$%')`         | Argon2id PHC hash; never exposed |
| `role`          | `TEXT`        | No       | `'fan'`             | `CHECK (role IN ('fan', 'admin'))`                 | Server-enforced RBAC role        |
| `status`        | `TEXT`        | No       | `'active'`          | `CHECK (status IN ('active', 'suspended'))`        | Account state                    |
| `created_at`    | `TIMESTAMPTZ` | No       | `now()`             | —                                                  | Account creation timestamp       |

### `user_sessions` (`UserSession`)

| Field        | Type          | Nullable | Default             | Constraint                               | Purpose                              |
| ------------ | ------------- | -------- | ------------------- | ---------------------------------------- | ------------------------------------ |
| `id`         | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                            | Session ID (`sid` claim)             |
| `user_id`    | `UUID`        | No       | —                   | `REFERENCES users(id) ON DELETE CASCADE` | Owning user                          |
| `jti`        | `UUID`        | No       | —                   | `UNIQUE`                                 | JWT token ID for revocation          |
| `expires_at` | `TIMESTAMPTZ` | No       | —                   | —                                        | Session expiration                   |
| `revoked_at` | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                        | Explicit logout/revocation timestamp |
| `created_at` | `TIMESTAMPTZ` | No       | `now()`             | —                                        | Session start time                   |

### `teams` (`Team`) & `players` (`Player`)

| Table.Field        | Type   | Nullable | Default | Constraint                                        | Purpose                             |
| ------------------ | ------ | -------- | ------- | ------------------------------------------------- | ----------------------------------- |
| `teams.id`         | `TEXT` | No       | —       | `PRIMARY KEY`                                     | Team identifier (e.g. `"team-ind"`) |
| `teams.name`       | `TEXT` | No       | —       | `NOT NULL`                                        | Full team name                      |
| `teams.short_name` | `TEXT` | No       | —       | `CHECK (char_length(short_name) BETWEEN 2 AND 5)` | Scoreboard code (e.g. `"IND"`)      |
| `players.id`       | `TEXT` | No       | —       | `PRIMARY KEY`                                     | Player identifier                   |
| `players.name`     | `TEXT` | No       | —       | `NOT NULL`                                        | Player display name                 |
| `players.team_id`  | `TEXT` | No       | —       | `REFERENCES teams(id) ON DELETE RESTRICT`         | Owning team                         |

### `matches` (`Match`) & `match_participants` (`MatchParticipant`)

| Table.Field                                | Type          | Nullable | Default       | Constraint                                                                        | Purpose                         |
| ------------------------------------------ | ------------- | -------- | ------------- | --------------------------------------------------------------------------------- | ------------------------------- |
| `matches.id`                               | `TEXT`        | No       | —             | `PRIMARY KEY`                                                                     | Public match ID (e.g. `"demo"`) |
| `matches.format`                           | `TEXT`        | No       | `'T20'`       | `CHECK (format IN ('T20'))`                                                       | Format ruleset                  |
| `matches.overs_per_innings`                | `INTEGER`     | No       | `20`          | `CHECK (overs_per_innings > 0)`                                                   | Innings over limit              |
| `matches.source`                           | `TEXT`        | No       | `'simulator'` | `CHECK (source IN ('simulator', 'provider'))`                                     | Event origin isolation          |
| `matches.home_team_id`                     | `TEXT`        | No       | —             | `REFERENCES teams(id) ON DELETE RESTRICT`                                         | Team A                          |
| `matches.away_team_id`                     | `TEXT`        | No       | —             | `REFERENCES teams(id) ON DELETE RESTRICT`, `CHECK (away_team_id <> home_team_id)` | Team B                          |
| `matches.created_at`                       | `TIMESTAMPTZ` | No       | `now()`       | —                                                                                 | Creation timestamp              |
| `match_participants.(match_id, player_id)` | `TEXT, TEXT`  | No       | —             | `PRIMARY KEY`, FKs `RESTRICT`                                                     | Eligible match squad            |
| `match_participants.team_id`               | `TEXT`        | No       | —             | `REFERENCES teams(id) ON DELETE RESTRICT`                                         | Player's team in match          |
| `match_participants.batting_order`         | `INTEGER`     | Yes      | `NULL`        | `CHECK (batting_order IS NULL OR batting_order >= 1)`                             | Default lineup order            |

### `match_cycles` (`MatchCycle`)

| Field             | Type          | Nullable | Default             | Constraint                                                                                     | Purpose                                |
| ----------------- | ------------- | -------- | ------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------- |
| `id`              | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                                  | Unique cycle identifier                |
| `match_id`        | `TEXT`        | No       | —                   | `REFERENCES matches(id) ON DELETE RESTRICT`                                                    | Parent match (`"demo"`)                |
| `cycle_number`    | `INTEGER`     | No       | —                   | `CHECK (cycle_number >= 1)`, `UNIQUE (match_id, cycle_number)`                                 | Monotonic cycle index                  |
| `status`          | `TEXT`        | No       | `'scheduled'`       | `CHECK (status IN ('scheduled','live','innings_break','completed','abandoned','interrupted'))` | Cycle lifecycle state                  |
| `current_innings` | `INTEGER`     | Yes      | `NULL`              | `CHECK (current_innings IS NULL OR current_innings IN (1, 2))`                                 | Active innings number                  |
| `winner_team_id`  | `TEXT`        | Yes      | `NULL`              | `REFERENCES teams(id) ON DELETE RESTRICT`                                                      | Result winner (null if tied/abandoned) |
| `started_at`      | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                                                              | First delivery timestamp               |
| `ended_at`        | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                                                              | Completion/abandonment timestamp       |

### `innings` (`Innings`)

| Field             | Type      | Nullable | Default             | Constraint                                                                              | Purpose                     |
| ----------------- | --------- | -------- | ------------------- | --------------------------------------------------------------------------------------- | --------------------------- |
| `id`              | `UUID`    | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                           | Innings identifier          |
| `cycle_id`        | `UUID`    | No       | —                   | `REFERENCES match_cycles(id) ON DELETE RESTRICT`                                        | Owning cycle                |
| `number`          | `INTEGER` | No       | —                   | `CHECK (number IN (1, 2))`, `UNIQUE (cycle_id, number)`                                 | Innings number (`1` or `2`) |
| `batting_team_id` | `TEXT`    | No       | —                   | `REFERENCES teams(id) ON DELETE RESTRICT`                                               | Batting team                |
| `bowling_team_id` | `TEXT`    | No       | —                   | `REFERENCES teams(id) ON DELETE RESTRICT`, `CHECK (bowling_team_id <> batting_team_id)` | Bowling team                |
| `target_runs`     | `INTEGER` | Yes      | `NULL`              | `CHECK (target_runs IS NULL OR target_runs >= 1)`                                       | Innings 2 chase target      |
| `status`          | `TEXT`    | No       | `'scheduled'`       | `CHECK (status IN ('scheduled','live','completed','abandoned'))`                        | Innings status              |

### `match_snapshots` (`MatchSnapshot`)

| Field                 | Type          | Nullable | Default | Constraint                                                 | Purpose                                                    |
| --------------------- | ------------- | -------- | ------- | ---------------------------------------------------------- | ---------------------------------------------------------- |
| `match_id`            | `TEXT`        | No       | —       | `PRIMARY KEY`, `REFERENCES matches(id) ON DELETE RESTRICT` | Lock anchor for match writes                               |
| `active_cycle_id`     | `UUID`        | No       | —       | `REFERENCES match_cycles(id) ON DELETE RESTRICT`           | Current active cycle                                       |
| `cycle_number`        | `INTEGER`     | No       | `1`     | `CHECK (cycle_number >= 1)`                                | Current cycle number                                       |
| `stream_epoch`        | `INTEGER`     | No       | `1`     | `CHECK (stream_epoch >= 1)`                                | Stream epoch counter                                       |
| `last_seq`            | `BIGINT`      | No       | `0`     | `CHECK (last_seq >= 0)`                                    | Highest committed `seq`                                    |
| `oldest_retained_seq` | `BIGINT`      | No       | `1`     | `CHECK (oldest_retained_seq >= 1)`                         | Replay retention floor                                     |
| `state_json`          | `JSONB`       | No       | —       | —                                                          | Rebuildable scoreboard & active crease state at `last_seq` |
| `updated_at`          | `TIMESTAMPTZ` | No       | `now()` | —                                                          | Last state update time                                     |

### `deliveries` (`Delivery`) — Authoritative scoring log (F-02)

| Field                  | Type          | Nullable | Default             | Constraint                                                                                                            | Purpose                           |
| ---------------------- | ------------- | -------- | ------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `id`                   | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                                                         | Internal delivery key             |
| `match_id`             | `TEXT`        | No       | —                   | `REFERENCES matches(id) ON DELETE RESTRICT`                                                                           | Match identifier                  |
| `cycle_id`             | `UUID`        | No       | —                   | `REFERENCES match_cycles(id) ON DELETE RESTRICT`                                                                      | Owning cycle                      |
| `innings_id`           | `UUID`        | No       | —                   | `REFERENCES innings(id) ON DELETE RESTRICT`                                                                           | Owning innings                    |
| `innings_number`       | `INTEGER`     | No       | —                   | `CHECK (innings_number IN (1, 2))`                                                                                    | Denormalized `1` or `2`           |
| `stream_epoch`         | `INTEGER`     | No       | `1`                 | `CHECK (stream_epoch >= 1)`                                                                                           | Stream epoch                      |
| `seq`                  | `BIGINT`      | No       | —                   | `CHECK (seq >= 1)`, `UNIQUE (match_id, seq)`                                                                          | Monotonic match sequence          |
| `producer_key`         | `TEXT`        | No       | —                   | `UNIQUE (match_id, producer_key)`                                                                                     | Idempotent producer deduplication |
| `over`                 | `INTEGER`     | No       | —                   | `CHECK (over >= 1)`                                                                                                   | 1-indexed over number             |
| `position`             | `INTEGER`     | No       | —                   | `CHECK (position >= 1)`, `UNIQUE (innings_id, over, position)`                                                        | 1-indexed delivery in over        |
| `legal_ball_in_over`   | `INTEGER`     | No       | —                   | `CHECK (legal_ball_in_over BETWEEN 0 AND 6)`                                                                          | Completed legal count in over     |
| `batter_id`            | `TEXT`        | No       | —                   | `REFERENCES players(id) ON DELETE RESTRICT`                                                                           | Striker                           |
| `non_striker_id`       | `TEXT`        | No       | —                   | `REFERENCES players(id) ON DELETE RESTRICT`, `CHECK (non_striker_id <> batter_id)`                                    | Non-striker                       |
| `bowler_id`            | `TEXT`        | No       | —                   | `REFERENCES players(id) ON DELETE RESTRICT`, `CHECK (bowler_id NOT IN (batter_id, non_striker_id))`                   | Bowler                            |
| `batter_runs`          | `INTEGER`     | No       | `0`                 | `CHECK (batter_runs >= 0)`                                                                                            | Runs off the bat                  |
| `wides`                | `INTEGER`     | No       | `0`                 | `CHECK (wides >= 0)`                                                                                                  | Wide extras                       |
| `no_balls`             | `INTEGER`     | No       | `0`                 | `CHECK (no_balls IN (0, 1))`                                                                                          | No-ball penalty                   |
| `byes`                 | `INTEGER`     | No       | `0`                 | `CHECK (byes >= 0)`                                                                                                   | Bye extras                        |
| `leg_byes`             | `INTEGER`     | No       | `0`                 | `CHECK (leg_byes >= 0)`                                                                                               | Leg-bye extras                    |
| `penalty_runs`         | `INTEGER`     | No       | `0`                 | `CHECK (penalty_runs >= 0)`                                                                                           | Penalty extras                    |
| `total_runs`           | `INTEGER`     | No       | —                   | `CHECK (total_runs = batter_runs + wides + no_balls + byes + leg_byes + penalty_runs)`                                | Total delivery runs               |
| `bowler_conceded_runs` | `INTEGER`     | No       | —                   | `CHECK (bowler_conceded_runs = batter_runs + wides + no_balls)`                                                       | Runs charged to bowler            |
| `legal`                | `BOOLEAN`     | No       | —                   | `CHECK ((wides = 0 AND no_balls = 0) OR legal = FALSE)`                                                               | Legal delivery flag               |
| `is_free_hit`          | `BOOLEAN`     | No       | `FALSE`             | —                                                                                                                     | Free hit flag                     |
| `wicket`               | `JSONB`       | Yes      | `NULL`              | `CHECK (wicket IS NULL OR (wicket ? 'dismissalType' AND wicket ? 'dismissedPlayerId' AND wicket ? 'bowlerCredited'))` | Canonical dismissal object        |
| `occurred_at`          | `TIMESTAMPTZ` | No       | `now()`             | —                                                                                                                     | Event timestamp                   |

Additional table `CHECK` constraints on `deliveries`:

- `CHECK (NOT (wides > 0 AND no_balls > 0))`
- `CHECK (wides = 0 OR (batter_runs = 0 AND byes = 0 AND leg_byes = 0))`
- `CHECK (NOT (byes > 0 AND leg_byes > 0))`
- `CHECK ((byes = 0 AND leg_byes = 0) OR batter_runs = 0)`
- `CHECK (no_balls = 0 OR NOT (batter_runs > 0 AND (byes > 0 OR leg_byes > 0)))`

### `predictions` (`Prediction`)

| Field           | Type          | Nullable | Default             | Constraint                                                                 | Purpose                              |
| --------------- | ------------- | -------- | ------------------- | -------------------------------------------------------------------------- | ------------------------------------ |
| `id`            | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                              | Prediction identifier                |
| `user_id`       | `UUID`        | No       | —                   | `REFERENCES users(id) ON DELETE RESTRICT`                                  | Submitting fan                       |
| `match_id`      | `TEXT`        | No       | —                   | `REFERENCES matches(id) ON DELETE RESTRICT`                                | Match scope                          |
| `cycle_id`      | `UUID`        | No       | —                   | `REFERENCES match_cycles(id) ON DELETE RESTRICT`                           | Cycle scope                          |
| `innings_id`    | `UUID`        | No       | —                   | `REFERENCES innings(id) ON DELETE RESTRICT`                                | Target innings                       |
| `over`          | `INTEGER`     | No       | —                   | `CHECK (over >= 1)`, `UNIQUE (user_id, innings_id, over)`                  | Target over; 1 per user/innings/over |
| `bucket`        | `TEXT`        | No       | —                   | `CHECK (bucket IN ('0-5', '6-10', '11+'))`                                 | Predicted run bucket                 |
| `status`        | `TEXT`        | No       | `'pending'`         | `CHECK (status IN ('pending', 'settled', 'cancelled'))`                    | Settlement status                    |
| `actual_runs`   | `INTEGER`     | Yes      | `NULL`              | `CHECK (actual_runs IS NULL OR actual_runs >= 0)`                          | Settled over runs                    |
| `actual_bucket` | `TEXT`        | Yes      | `NULL`              | `CHECK (actual_bucket IS NULL OR actual_bucket IN ('0-5', '6-10', '11+'))` | Settled bucket                       |
| `points`        | `INTEGER`     | Yes      | `NULL`              | `CHECK (points IS NULL OR points IN (0, 3, 10))`                           | Awarded points                       |
| `settled_at`    | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                                          | Settlement timestamp                 |
| `created_at`    | `TIMESTAMPTZ` | No       | `now()`             | —                                                                          | Submission timestamp                 |

### `chat_messages` (`ChatMessage`) & `moderation_results` (`ModerationResult`)

| Table.Field                         | Type          | Nullable | Default             | Constraint                                                  | Purpose                            |
| ----------------------------------- | ------------- | -------- | ------------------- | ----------------------------------------------------------- | ---------------------------------- |
| `chat_messages.id`                  | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                               | Message ID                         |
| `chat_messages.match_id`            | `TEXT`        | No       | —                   | `REFERENCES matches(id) ON DELETE RESTRICT`                 | Owning match room                  |
| `chat_messages.user_id`             | `UUID`        | No       | —                   | `REFERENCES users(id) ON DELETE RESTRICT`                   | Authoring fan                      |
| `chat_messages.text`                | `TEXT`        | No       | —                   | `CHECK (char_length(trim(text)) BETWEEN 1 AND 500)`         | Accepted message text              |
| `chat_messages.moderation_status`   | `TEXT`        | No       | `'accepted'`        | `CHECK (moderation_status = 'accepted')`                    | Only accepted messages stored here |
| `chat_messages.created_at`          | `TIMESTAMPTZ` | No       | `now()`             | —                                                           | Creation timestamp                 |
| `moderation_results.id`             | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                               | Audit record of moderation call    |
| `moderation_results.message_id`     | `UUID`        | Yes      | `NULL`              | `REFERENCES chat_messages(id) ON DELETE SET NULL`           | Linked message if allowed          |
| `moderation_results.user_id`        | `UUID`        | No       | —                   | `REFERENCES users(id) ON DELETE RESTRICT`                   | Submitting user                    |
| `moderation_results.match_id`       | `TEXT`        | No       | —                   | `REFERENCES matches(id) ON DELETE RESTRICT`                 | Target match                       |
| `moderation_results.outcome`        | `TEXT`        | No       | —                   | `CHECK (outcome IN ('allowed', 'rejected', 'unavailable'))` | Moderation decision                |
| `moderation_results.policy_version` | `TEXT`        | No       | —                   | `NOT NULL`                                                  | Policy/prompt version              |
| `moderation_results.created_at`     | `TIMESTAMPTZ` | No       | `now()`             | —                                                           | Decision timestamp                 |

### `commentaries` (`Commentary`) & `summaries` (`Summary`)

| Table.Field                | Type          | Nullable | Default             | Constraint                                                                          | Purpose                  |
| -------------------------- | ------------- | -------- | ------------------- | ----------------------------------------------------------------------------------- | ------------------------ |
| `commentaries.id`          | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                       | Commentary record ID     |
| `commentaries.delivery_id` | `UUID`        | No       | —                   | `REFERENCES deliveries(id) ON DELETE RESTRICT`                                      | Source ball              |
| `commentaries.version`     | `INTEGER`     | No       | `1`                 | `CHECK (version >= 1)`, `UNIQUE (delivery_id, version)`                             | Generation version       |
| `commentaries.text`        | `TEXT`        | No       | —                   | `CHECK (char_length(trim(text)) > 0)`                                               | Grounded commentary line |
| `commentaries.created_at`  | `TIMESTAMPTZ` | No       | `now()`             | —                                                                                   | Creation timestamp       |
| `summaries.id`             | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                       | Innings summary ID       |
| `summaries.innings_id`     | `UUID`        | No       | —                   | `REFERENCES innings(id) ON DELETE RESTRICT`                                         | Source innings           |
| `summaries.version`        | `INTEGER`     | No       | `1`                 | `CHECK (version >= 1)`, `UNIQUE (innings_id, version)`                              | Generation version       |
| `summaries.highlights`     | `JSONB`       | No       | —                   | `CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3)` | Exactly 3 highlights     |
| `summaries.created_at`     | `TIMESTAMPTZ` | No       | `now()`             | —                                                                                   | Creation timestamp       |

### `outbox_events` (`OutboxEvent`) & `work_items` (`WorkItem`)

| Table.Field                       | Type          | Nullable | Default             | Constraint                                                                                                | Purpose                                 |
| --------------------------------- | ------------- | -------- | ------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `outbox_events.id`                | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                                             | Outbox event ID                         |
| `outbox_events.match_id`          | `TEXT`        | No       | —                   | `REFERENCES matches(id) ON DELETE RESTRICT`                                                               | Target match room                       |
| `outbox_events.event_type`        | `TEXT`        | No       | —                   | `CHECK (event_type IN ('ball','chat','commentary','leaderboard_updated','cycle_started','match_status'))` | Realtime event class                    |
| `outbox_events.aggregate_seq`     | `BIGINT`      | Yes      | `NULL`              | —                                                                                                         | Delivery `seq` if `event_type = 'ball'` |
| `outbox_events.payload`           | `JSONB`       | No       | —                   | —                                                                                                         | Serialized envelope payload             |
| `outbox_events.status`            | `TEXT`        | No       | `'pending'`         | `CHECK (status IN ('pending','published','dead_letter'))`                                                 | Publication status                      |
| `outbox_events.attempts`          | `INTEGER`     | No       | `0`                 | `CHECK (attempts >= 0)`                                                                                   | Publish retry count                     |
| `outbox_events.next_attempt_at`   | `TIMESTAMPTZ` | No       | `now()`             | —                                                                                                         | Backoff schedule                        |
| `outbox_events.published_at`      | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                                                                         | Publish timestamp                       |
| `outbox_events.created_at`        | `TIMESTAMPTZ` | No       | `now()`             | —                                                                                                         | Enqueue timestamp                       |
| `work_items.id`                   | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                                                                             | Background job ID                       |
| `work_items.kind`                 | `TEXT`        | No       | —                   | `CHECK (kind IN ('commentary','prediction_settle','prediction_cancel','innings_summary'))`                | Job category                            |
| `work_items.source_id`            | `TEXT`        | No       | —                   | `NOT NULL`                                                                                                | `deliveryId` or `inningsId:over`        |
| `work_items.version`              | `INTEGER`     | No       | `1`                 | `UNIQUE (kind, source_id, version)`                                                                       | Deduplication key                       |
| `work_items.status`               | `TEXT`        | No       | `'pending'`         | `CHECK (status IN ('pending','leased','completed','dead_letter'))`                                        | Job status                              |
| `work_items.attempts`             | `INTEGER`     | No       | `0`                 | `CHECK (attempts >= 0)`                                                                                   | Execution attempts                      |
| `work_items.next_attempt_at`      | `TIMESTAMPTZ` | No       | `now()`             | —                                                                                                         | Next retry time                         |
| `work_items.lease_owner`          | `TEXT`        | Yes      | `NULL`              | —                                                                                                         | Claiming worker ID                      |
| `work_items.ownership_generation` | `BIGINT`      | No       | `0`                 | —                                                                                                         | Fencing token                           |
| `work_items.lease_until`          | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                                                                         | Lease expiration                        |
| `work_items.last_error`           | `TEXT`        | Yes      | `NULL`              | —                                                                                                         | Sanitized failure summary               |

### `simulator_states` (`SimulatorState`) & `audit_records` (`AuditRecord`)

| Table.Field                             | Type          | Nullable | Default             | Constraint                                                 | Purpose                            |
| --------------------------------------- | ------------- | -------- | ------------------- | ---------------------------------------------------------- | ---------------------------------- |
| `simulator_states.match_id`             | `TEXT`        | No       | —                   | `PRIMARY KEY`, `REFERENCES matches(id) ON DELETE RESTRICT` | One simulator row per demo match   |
| `simulator_states.desired_status`       | `TEXT`        | No       | `'idle'`            | `CHECK (desired_status IN ('idle','active','paused'))`     | Admin-controlled run state         |
| `simulator_states.lease_owner`          | `TEXT`        | Yes      | `NULL`              | —                                                          | Active worker ID                   |
| `simulator_states.ownership_generation` | `BIGINT`      | No       | `0`                 | `CHECK (ownership_generation >= 0)`                        | Monotonic fencing generation       |
| `simulator_states.lease_expires_at`     | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                          | Worker lease timeout               |
| `simulator_states.last_tick_at`         | `TIMESTAMPTZ` | Yes      | `NULL`              | —                                                          | Last successful delivery timestamp |
| `simulator_states.updated_at`           | `TIMESTAMPTZ` | No       | `now()`             | —                                                          | Last state transition              |
| `audit_records.id`                      | `UUID`        | No       | `gen_random_uuid()` | `PRIMARY KEY`                                              | Audit entry ID                     |
| `audit_records.actor_id`                | `UUID`        | Yes      | `NULL`              | `REFERENCES users(id) ON DELETE SET NULL`                  | Admin/system actor                 |
| `audit_records.operation`               | `TEXT`        | No       | —                   | `NOT NULL`                                                 | e.g. `"simulator.start"`           |
| `audit_records.target_id`               | `TEXT`        | No       | —                   | `NOT NULL`                                                 | Target match or resource           |
| `audit_records.outcome`                 | `TEXT`        | No       | —                   | `CHECK (outcome IN ('success','rejected','error'))`        | Outcome                            |
| `audit_records.metadata`                | `JSONB`       | No       | `'{}'`              | —                                                          | Non-sensitive details              |
| `audit_records.created_at`              | `TIMESTAMPTZ` | No       | `now()`             | —                                                          | Event time                         |

---

## 3. Indexes

- `deliveries`: `UNIQUE (match_id, seq)` (serves ordered replay), `UNIQUE (match_id, producer_key)` (dedup), `(innings_id, over, position)` (over stats & scorecard), `(cycle_id, seq)` (cycle lookup).
- `predictions`: `UNIQUE (user_id, innings_id, over)` (duplicate control), `(innings_id, over, status)` (settlement sweep), `(cycle_id, status, user_id)` (leaderboard aggregation).
- `chat_messages`: `(match_id, created_at DESC, id DESC)` (chat history pagination).
- `outbox_events`: `(status, next_attempt_at)` WHERE `status = 'pending'`.
- `work_items`: `(status, next_attempt_at)` WHERE `status IN ('pending', 'leased')`.
- `user_sessions`: `(user_id, revoked_at)` and `(expires_at)` for cleanup.

---

## 4. Deletion and retention policy (`PROPOSED`)

- **Referential deletion**: All history-bearing parents (`matches`, `match_cycles`, `innings`, `deliveries`, `users`) use `ON DELETE RESTRICT` so committed replay, prediction and audit trails can never be accidentally orphaned.
- **Demo cycle retention**: Retain at least the latest `20` completed `MatchCycle`s of `"demo"` (`~4,800` deliveries) or `7 days` of delivery history (`PROPOSED`), whichever is greater. When archiving/pruning cycles older than that window, atomically advance `MatchSnapshot.oldest_retained_seq` inside the same pruning transaction so `CURSOR_EXPIRED` triggers cleanly.
- **Operational retention**: `outbox_events` (`status = 'published'`) purged after `24 hours`; expired `user_sessions` purged after `7 days`; `audit_records` retained `90 days`; `chat_messages` retained `30 days` for `"demo"`; rejected `moderation_results` retain only outcome/metadata (raw rejected text discarded immediately in V1).
