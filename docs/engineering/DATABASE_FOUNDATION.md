# Krikbuzz Live - Database Foundation

## Overview

The database is the authoritative source of truth for the krikbuzz-live application. PostgreSQL serves as the primary store with strict data integrity enforced through CHECK constraints, ENUM types, and ON DELETE RESTRICT relationships.

## Design Principles

### 1. Event Sourcing Pattern

All cricket events are stored as immutable records in the `delivery` table. The database is the single source of truth - no client-side state is trusted.

### 2. Sequence Numbers

Every delivery receives a monotonically increasing global sequence number. This enables:

- WebSocket replay for reconnection recovery
- Event ordering guarantees
- Audit trail immutability

### 3. Atomic Operations

Multi-table writes use PostgreSQL transactions to ensure atomicity. The `outbox_event` pattern ensures data consistency between database writes and WebSocket broadcasts.

## Schema Overview

### Tables

| Table          | Purpose           | Primary Key                               |
| -------------- | ----------------- | ----------------------------------------- |
| `team`         | Cricket teams     | `id` (UUID)                               |
| `venue`        | Match venues      | `id` (UUID)                               |
| `player`       | Players           | `id` (UUID)                               |
| `match`        | Match metadata    | `id` (UUID)                               |
| `innings`      | Innings state     | `(match_id, innings_number)`              |
| `delivery`     | Ball-by-ball data | `(match_id, innings_number, ball_number)` |
| `outbox_event` | WebSocket replay  | `id` (UUID)                               |
| `prediction`   | User predictions  | `id` (UUID)                               |

## Detailed Schema

### Team Table

```sql
CREATE TABLE team (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL UNIQUE,
  short_code VARCHAR(10) NOT NULL UNIQUE,
  logo_url TEXT,
  colors JSONB,  -- {primary: '#HEX', secondary: '#HEX'}
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

### Venue Table

```sql
CREATE TABLE venue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL,
  city VARCHAR(100) NOT NULL,
  country VARCHAR(100) NOT NULL,
  ground_type VARCHAR(50) CHECK (ground_type IN ('Test', 'ODI', 'T20', 'Other')),
  capacity INTEGER CHECK (capacity > 0),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

### Player Table

```sql
CREATE TYPE player_role AS ENUM ('batter', 'bowler', 'all_rounder', 'wicket_keeper');

CREATE TABLE player (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  role player_role NOT NULL,
  team_id UUID NOT NULL REFERENCES team(id) ON DELETE RESTRICT,
  bat_shot_type VARCHAR(20) CHECK (bat_shot_type IN ('right_hand', 'left_hand')),
  bowl_arm_type VARCHAR(20) CHECK (bowl_arm_type IN ('right_arm', 'left_arm', 'none')),
  batting_order_position SMALLINT CHECK (batting_order_position BETWEEN 1 AND 12),
  jersey_number SMALLINT CHECK (jersey_number > 0),
  profile_image_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_player_team ON player(team_id);
```

### Match Table

```sql
CREATE TYPE match_status AS ENUM ('scheduled', 'in_progress', 'completed', 'abandoned', 'no_result');
CREATE TYPE toss_decision AS ENUM ('bat', 'field');

CREATE TABLE match (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  home_team_id UUID NOT NULL REFERENCES team(id) ON DELETE RESTRICT,
  away_team_id UUID NOT NULL REFERENCES team(id) ON DELETE RESTRICT,
  venue_id UUID NOT NULL REFERENCES venue(id) ON DELETE RESTRICT,
  status match_status NOT NULL DEFAULT 'scheduled',
  toss_winner_team_id UUID REFERENCES team(id) ON DELETE SET NULL,
  toss_decision toss_decision,
  scheduled_for TIMESTAMP WITH TIME ZONE NOT NULL,
  actual_start_at TIMESTAMP WITH TIME ZONE,
  actual_end_at TIMESTAMP WITH TIME ZONE,
  winner_team_id UUID REFERENCES team(id) ON DELETE SET NULL,
  result_type VARCHAR(50) CHECK (result_type IN ('normal', 'tie', 'no_result', 'abandoned')),
  target_runs INTEGER CHECK (target_runs IS NULL OR target_runs > 0),
  overs_done NUMERIC(4, 1) CHECK (overs_done >= 0),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Constraint: teams must be different
ALTER TABLE match ADD CONSTRAINT chk_different_teams
  CHECK (home_team_id != away_team_id);
```

### Innings Table

```sql
CREATE TYPE innings_state AS ENUM ('pending', 'in_progress', 'completed', 'super_over');
CREATE TYPE innings_type AS ENUM ('regular', 'super_over');

CREATE TABLE innings (
  match_id UUID NOT NULL REFERENCES match(id) ON DELETE RESTRICT,
  innings_number SMALLINT NOT NULL CHECK (innings_number BETWEEN 1 AND 2),
  batting_team_id UUID NOT NULL REFERENCES team(id) ON DELETE RESTRICT,
  bowling_team_id UUID NOT NULL REFERENCES team(id) ON DELETE RESTRICT,
  state innings_state NOT NULL DEFAULT 'pending',
  type innings_type NOT NULL DEFAULT 'regular',
  runs_scored INTEGER DEFAULT 0 CHECK (runs_scored >= 0),
  wickets_fallen INTEGER DEFAULT 0 CHECK (wickets_fallen BETWEEN 0 AND 10),
  overs_completed NUMERIC(4, 1) DEFAULT 0 CHECK (overs_completed >= 0),
  current_over SMALLINT DEFAULT 0 CHECK (current_over BETWEEN 0 AND 20),
  current_ball SMALLINT DEFAULT 0 CHECK (current_ball >= 0),
  declared BOOLEAN DEFAULT FALSE,
  retired_hurt JSONB,  -- Array of player IDs
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  PRIMARY KEY (match_id, innings_number)
);
```

### Delivery Table (Canonical Source of Truth)

```sql
CREATE TABLE delivery (
  match_id UUID NOT NULL REFERENCES match(id) ON DELETE RESTRICT,
  innings_number SMALLINT NOT NULL CHECK (innings_number BETWEEN 1 AND 2),
  ball_number SMALLINT NOT NULL CHECK (ball_number BETWEEN 1 AND 120),
  sequence BIGSERIAL, -- Global sequence for replay

  batter VARCHAR(100) NOT NULL,
  bowler VARCHAR(100) NOT NULL,
  runs SMALLINT NOT NULL CHECK (runs IN (0, 1, 2, 3, 4, 5, 6)),

  -- Extras breakdown (REQUIRED - never aggregated)
  wides SMALLINT DEFAULT 0 CHECK (wides >= 0),
  no_balls SMALLINT DEFAULT 0 CHECK (no_balls >= 0),
  byes SMALLINT DEFAULT 0 CHECK (byes >= 0),
  leg_byes SMALLINT DEFAULT 0 CHECK (leg_byes >= 0),
  penalty_runs SMALLINT DEFAULT 0 CHECK (penalty_runs >= 0),

  total_extras INTEGER GENERATED ALWAYS AS (
    wides + no_balls + byes + leg_byes + penalty_runs
  ) STORED,

  wicket_type VARCHAR(50) CHECK (wicket_type IN (
    'bowled', 'caught', 'lbw', 'stumped', 'run_out',
    'hit_wicket', 'handled_ball', 'obstructing_the_guidelines', 'timed_out'
  )),
  wicket_player VARCHAR(100),

  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

  PRIMARY KEY (match_id, innings_number, ball_number)
);

-- Create indexes for performance
CREATE INDEX idx_delivery_sequence ON delivery(sequence);
CREATE INDEX idx_delivery_match_innings ON delivery(match_id, innings_number);
CREATE INDEX idx_delivery_created_at ON delivery(created_at DESC);

-- Constraint: only one of wides/no_balls/wicket can be set per delivery
ALTER TABLE delivery ADD CONSTRAINT chk_exclusive_delivery
  CHECK (
    (wickets_fallen > 0)::int +
    (wides > 0)::int +
    (no_balls > 0)::int <= 1
  );
```

### Outbox Event Table

```sql
CREATE TYPE event_type AS ENUM ('ball', 'wicket', 'innings', 'match', 'score_update');

CREATE TABLE outbox_event (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence BIGSERIAL UNIQUE, -- Global ordering
  match_id UUID NOT NULL,
  event_type event_type NOT NULL,
  payload JSONB NOT NULL,
  processed BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_outbox_sequence ON outbox_event(sequence);
CREATE INDEX idx_outbox_match_seq ON outbox_event(match_id, sequence);
CREATE INDEX idx_outbox_unprocessed ON outbox_event(processed) WHERE processed = FALSE;
```

### Player Match Stats Table

```sql
CREATE TABLE player_match_stats (
  match_id UUID NOT NULL REFERENCES match(id) ON DELETE RESTRICT,
  player_id UUID NOT NULL REFERENCES player(id) ON DELETE RESTRICT,
  innings_number SMALLINT NOT NULL,

  runs INTEGER DEFAULT 0 CHECK (runs >= 0),
  balls_faced INTEGER DEFAULT 0 CHECK (balls_faced >= 0),
  fours INTEGER DEFAULT 0 CHECK (fours >= 0),
  sixes INTEGER DEFAULT 0 CHECK (sixes >= 0),
  strike_rate NUMERIC(6, 2),

  overs_bowled NUMERIC(4, 2) DEFAULT 0 CHECK (overs_bowled >= 0),
  maidens INTEGER DEFAULT 0 CHECK (maidens >= 0),
  runs_conceded INTEGER DEFAULT 0 CHECK (runs_conceded >= 0),
  wickets INTEGER DEFAULT 0 CHECK (wickets >= 0),
  economy NUMERIC(6, 2),

  dismissals JSONB, -- [{type: 'caught', bowler: 'id', fielder: 'id'}, ...]

  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  PRIMARY KEY (match_id, player_id, innings_number)
);
```

### Prediction Table

```sql
CREATE TYPE prediction_status AS ENUM ('pending', 'correct', 'incorrect', 'expired', 'cancelled');
CREATE TYPE prediction_type AS ENUM ('winner', 'man_of_the_match', 'top_score', 'wicket_taker');

CREATE TABLE prediction (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  match_id UUID NOT NULL REFERENCES match(id) ON DELETE RESTRICT,
  prediction_type prediction_type NOT NULL,
  predicted_value JSONB NOT NULL,
  status prediction_status NOT NULL DEFAULT 'pending',
  confidence INTEGER CHECK (confidence BETWEEN 1 AND 100),
  stake_amount DECIMAL(10, 2) CHECK (stake_amount >= 0),
  payout DECIMAL(10, 2),
  resolved_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_prediction_user_match_type
  ON prediction(user_id, match_id, prediction_type);
```

## Migrations

### Initial Migration (20240101000000)

```typescript
// drizzle/migrations/20240101000000_init.ts
export const up = async (db: any) => {
  // Create enums
  await db.execute(`
    CREATE TYPE player_role AS ENUM ('batter', 'bowler', 'all_rounder', 'wicket_keeper');
    CREATE TYPE match_status AS ENUM ('scheduled', 'in_progress', 'completed', 'abandoned', 'no_result');
    CREATE TYPE toss_decision AS ENUM ('bat', 'field');
    CREATE TYPE innings_state AS ENUM ('pending', 'in_progress', 'completed', 'super_over');
    CREATE TYPE innings_type AS ENUM ('regular', 'super_over');
    CREATE TYPE event_type AS ENUM ('ball', 'wicket', 'innings', 'match', 'score_update');
  `);

  // Create tables...
};
```

### Migration Strategy

1. Use Drizzle migrations for schema changes
2. Test migrations in development first
3. Always run migrations before application start
4. Never modify existing migrations

## Query Patterns

### Replay Events for WebSocket

```sql
-- Get all events after last seen sequence
SELECT e.* FROM outbox_event e
WHERE e.sequence > $1
  AND e.match_id = $2
ORDER BY e.sequence ASC;
```

### Get Deliveries for Match

```sql
SELECT d.* FROM delivery d
WHERE d.match_id = $1
  AND d.innings_number = $2
ORDER BY d.ball_number ASC;
```

### Scorecard Query

```sql
SELECT
  t.name as team,
  i.runs_scored,
  i.wickets_fallen,
  (i.overs_completed::text || '.' || i.current_ball)::numeric as overs
FROM innings i
JOIN team t ON i.batting_team_id = t.id
WHERE i.match_id = $1
ORDER BY i.innings_number;
```

## Constraints Summary

### CHECK Constraints

| Table              | Constraint                        | Purpose                   |
| ------------------ | --------------------------------- | ------------------------- |
| delivery           | `runs IN (0,1,2,3,4,5,6)`         | Valid run values          |
| delivery           | `wides >= 0`                      | No negative wides         |
| delivery           | `no_balls >= 0`                   | No negative no-balls      |
| delivery           | `ball_number BETWEEN 1 AND 120`   | Max 120 balls per innings |
| innings            | `wickets_fallen BETWEEN 0 AND 10` | Valid wicket count        |
| player_match_stats | `runs >= 0`                       | No negative runs          |
| match              | `home_team_id != away_team_id`    | Teams must differ         |

### Foreign Key Constraints

All foreign keys use `ON DELETE RESTRICT` to prevent orphaned records and maintain data integrity.

### Unique Constraints

| Table        | Columns                                   | Purpose                 |
| ------------ | ----------------------------------------- | ----------------------- |
| team         | `name`                                    | Unique team name        |
| player       | `(match_id, innings_number, ball_number)` | Composite PK            |
| outbox_event | `sequence`                                | Global ordering         |
| prediction   | `(user_id, match_id, prediction_type)`    | One prediction per type |

## Indexing Strategy

```sql
-- Primary indexes (created with table)
PRIMARY KEY (id) -- Uses btree
UNIQUE (column) -- Uses btree

-- Secondary indexes
CREATE INDEX idx_delivery_sequence ON delivery(sequence);
CREATE INDEX idx_outbox_match_seq ON outbox_event(match_id, sequence);
CREATE INDEX idx_player_team ON player(team_id);
```

## Connection Configuration

```typescript
// src/database/pool.ts
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  min: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  ssl:
    process.env.NODE_ENV === 'production'
      ? {
          rejectUnauthorized: false,
        }
      : undefined,
});
```

## Backup & Recovery

### Logical Backup

```bash
pg_dump -U username -d krikbuzz_dev > backup.sql

# Restore
psql -U username -d krikbuzz_dev < backup.sql
```

### Logical Replication (Future)

Consider setting up logical replication for read replicas when scaling.

---

🤖 Generated with [Claude Code](https://claude.com/claude-code)
