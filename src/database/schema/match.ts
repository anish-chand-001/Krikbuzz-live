import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  unique,
  index,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import {
  matchFormatEnum,
  matchResultTypeEnum,
  matchSourceEnum,
  matchStatusEnum,
  playerRoleEnum,
  simulatorStatusEnum,
  squadSelectionStatusEnum,
  tossDecisionEnum,
} from './enums';

export const teams = pgTable(
  'teams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 100 }).notNull(),
    shortName: varchar('short_name', { length: 10 }).notNull(),
    teamType: varchar('team_type', { length: 40 }).notNull().default('club'),
    logoUrl: text('logo_url'),
    colorPrimary: varchar('color_primary', { length: 7 }),
    colorSecondary: varchar('color_secondary', { length: 7 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    shortNameUnique: unique('teams_short_name_unique').on(t.shortName),
    nameIdx: index('teams_name_idx').on(t.name),
  })
);

export const venues = pgTable(
  'venues',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 200 }).notNull(),
    city: varchar('city', { length: 100 }),
    country: varchar('country', { length: 100 }),
    capacity: integer('capacity'),
    pitchType: varchar('pitch_type', { length: 50 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    nameIdx: index('venues_name_idx').on(t.name),
    capacityCheck: check('venues_capacity_positive', sql`${t.capacity} IS NULL OR ${t.capacity} > 0`),
  })
);

export const players = pgTable(
  'players',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fullName: varchar('full_name', { length: 150 }).notNull(),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'restrict' }),
    playingRole: playerRoleEnum('playing_role').notNull(),
    battingStyle: varchar('batting_style', { length: 50 }),
    bowlingStyle: varchar('bowling_style', { length: 50 }),
    jerseyNumber: integer('jersey_number'),
    profileImageUrl: text('profile_image_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    fullNameIdx: index('players_full_name_idx').on(t.fullName),
    teamIdx: index('players_team_idx').on(t.teamId),
    jerseyPositive: check(
      'players_jersey_positive',
      sql`${t.jerseyNumber} IS NULL OR ${t.jerseyNumber} > 0`
    ),
  })
);

/**
 * Authoritative Match aggregate root.
 * - Retains UUID primary key `id` for all internal FKs.
 * - `public_id` exposes stable URL identifiers such as `'demo'`.
 * - `last_event_sequence` is the single match-global monotonic sequence allocator
 *   updated inside the delivery/event transaction (never reset across cycles).
 * - `current_cycle_id` is nullable and validated transactionally to avoid circular DDL FKs.
 */
export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    publicId: text('public_id').notNull(),
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'restrict' }),
    matchName: varchar('match_name', { length: 200 }).notNull(),
    matchFormat: matchFormatEnum('match_format').notNull().default('t20'),
    source: matchSourceEnum('source').notNull().default('simulator'),
    isDemo: boolean('is_demo').notNull().default(false),
    matchStatus: matchStatusEnum('match_status').notNull().default('scheduled'),
    scheduledStartAt: timestamp('scheduled_start_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    currentCycleId: uuid('current_cycle_id'),
    lastEventSequence: bigint('last_event_sequence', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    publicIdUnique: unique('matches_public_id_unique').on(t.publicId),
    statusStartIdx: index('matches_status_start_idx').on(t.matchStatus, t.scheduledStartAt),
    sourceDemoIdx: index('matches_source_demo_idx').on(t.source, t.isDemo),
    venueIdx: index('matches_venue_idx').on(t.venueId),
    lastSeqNonNeg: check('matches_last_seq_non_negative', sql`${t.lastEventSequence} >= 0`),
    publicIdNotBlank: check('matches_public_id_not_blank', sql`char_length(trim(${t.publicId})) > 0`),
  })
);

/**
 * MatchCycle isolates repeated playthroughs of a fixed public match (e.g. 'demo').
 * `match_global` event sequence on `matches` never resets when a new cycle starts.
 */
export const matchCycles = pgTable(
  'match_cycles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleNumber: integer('cycle_number').notNull(),
    cycleStatus: matchStatusEnum('cycle_status').notNull().default('scheduled'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchCycleUnique: unique('match_cycles_match_number_unique').on(t.matchId, t.cycleNumber),
    idMatchUnique: unique('match_cycles_id_match_unique').on(t.id, t.matchId),
    cyclePositive: check('match_cycles_number_positive', sql`${t.cycleNumber} >= 1`),
  })
);

export const matchTeams = pgTable(
  'match_teams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'restrict' }),
    teamPosition: integer('team_position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchTeamUnique: unique('match_teams_match_team_unique').on(t.matchId, t.teamId),
    matchPosUnique: unique('match_teams_match_pos_unique').on(t.matchId, t.teamPosition),
    posRange: check('match_teams_position_check', sql`${t.teamPosition} IN (1, 2)`),
  })
);

export const matchSquads = pgTable(
  'match_squads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'restrict' }),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    selectionStatus: squadSelectionStatusEnum('selection_status').notNull().default('playing_xi'),
    isCaptain: boolean('is_captain').notNull().default(false),
    isWicketkeeper: boolean('is_wicketkeeper').notNull().default(false),
    battingOrder: integer('batting_order'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchPlayerUnique: unique('match_squads_match_player_unique').on(t.matchId, t.playerId),
    matchTeamFk: foreignKey({
      name: 'match_squads_match_team_fk',
      columns: [t.matchId, t.teamId],
      foreignColumns: [matchTeams.matchId, matchTeams.teamId],
    }).onDelete('restrict'),
    battingOrderPositive: check(
      'match_squads_batting_order_check',
      sql`${t.battingOrder} IS NULL OR ${t.battingOrder} >= 1`
    ),
  })
);

export const matchTosses = pgTable(
  'match_tosses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    winnerTeamId: uuid('winner_team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'restrict' }),
    decision: tossDecisionEnum('decision').notNull(),
    conductedAt: timestamp('conducted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchCycleUnique: unique('match_tosses_match_cycle_unique').on(t.matchId, t.cycleId),
    cycleMatchFk: foreignKey({
      name: 'match_tosses_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    winnerTeamFk: foreignKey({
      name: 'match_tosses_winner_team_fk',
      columns: [t.matchId, t.winnerTeamId],
      foreignColumns: [matchTeams.matchId, matchTeams.teamId],
    }).onDelete('restrict'),
  })
);

export const matchResults = pgTable(
  'match_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    resultType: matchResultTypeEnum('result_type').notNull(),
    winnerTeamId: uuid('winner_team_id').references(() => teams.id, { onDelete: 'restrict' }),
    winningMargin: integer('winning_margin'),
    resultDescription: text('result_description').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchCycleUnique: unique('match_results_match_cycle_unique').on(t.matchId, t.cycleId),
    cycleMatchFk: foreignKey({
      name: 'match_results_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    marginNonNeg: check(
      'match_results_margin_non_neg',
      sql`${t.winningMargin} IS NULL OR ${t.winningMargin} >= 0`
    ),
  })
);

/**
 * Single-producer lease fencing for demo simulator workers.
 */
export const simulatorStates = pgTable(
  'simulator_states',
  {
    matchId: uuid('match_id')
      .primaryKey()
      .references(() => matches.id, { onDelete: 'restrict' }),
    desiredStatus: simulatorStatusEnum('desired_status').notNull().default('idle'),
    leaseOwner: text('lease_owner'),
    ownershipGeneration: bigint('ownership_generation', { mode: 'number' }).notNull().default(0),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    lastTickAt: timestamp('last_tick_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    genNonNeg: check('simulator_states_gen_non_neg', sql`${t.ownershipGeneration} >= 0`),
  })
);

export type Team = typeof teams.$inferSelect;
export type NewTeam = typeof teams.$inferInsert;
export type Venue = typeof venues.$inferSelect;
export type Player = typeof players.$inferSelect;
export type Match = typeof matches.$inferSelect;
export type NewMatch = typeof matches.$inferInsert;
export type MatchCycle = typeof matchCycles.$inferSelect;
export type MatchTeam = typeof matchTeams.$inferSelect;
export type MatchSquad = typeof matchSquads.$inferSelect;
export type MatchToss = typeof matchTosses.$inferSelect;
export type MatchResult = typeof matchResults.$inferSelect;
export type SimulatorState = typeof simulatorStates.$inferSelect;
