import {
  pgTable,
  uuid,
  integer,
  boolean,
  varchar,
  text,
  timestamp,
  unique,
  index,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { inningsStatusEnum, wicketKindEnum } from './enums';
import { matchCycles, matches, players, teams } from './match';

/**
 * Format-agnostic innings table.
 * - Supports > 2 innings for Test matches and Super Overs.
 * - Unique `(cycle_id, innings_number)` isolates repeated demo cycles cleanly.
 * - Tracks authoritative `legal_balls` integer (never decimal overs rounding errors).
 */
export const innings = pgTable(
  'innings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    inningsNumber: integer('innings_number').notNull(),
    battingTeamId: uuid('batting_team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'restrict' }),
    bowlingTeamId: uuid('bowling_team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'restrict' }),
    inningsStatus: inningsStatusEnum('innings_status').notNull().default('not_started'),
    totalRuns: integer('total_runs').notNull().default(0),
    totalWickets: integer('total_wickets').notNull().default(0),
    legalBalls: integer('legal_balls').notNull().default(0),
    extrasTotal: integer('extras_total').notNull().default(0),
    targetRuns: integer('target_runs'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    cycleInningsUnique: unique('innings_cycle_number_unique').on(t.cycleId, t.inningsNumber),
    idCycleMatchUnique: unique('innings_id_cycle_match_unique').on(t.id, t.cycleId, t.matchId),
    cycleMatchFk: foreignKey({
      name: 'innings_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    inningsPositive: check('innings_number_positive', sql`${t.inningsNumber} >= 1`),
    differentTeams: check('innings_different_teams', sql`${t.battingTeamId} <> ${t.bowlingTeamId}`),
    nonNegativeTotals: check(
      'innings_non_negative_totals',
      sql`${t.totalRuns} >= 0 AND ${t.totalWickets} >= 0 AND ${t.legalBalls} >= 0 AND ${t.extrasTotal} >= 0`
    ),
    targetPositive: check(
      'innings_target_positive',
      sql`${t.targetRuns} IS NULL OR ${t.targetRuns} >= 1`
    ),
  })
);

/**
 * Authoritative immutable delivery log (snake_case extras matching src/cricket/domain/Delivery.ts).
 * - `delivery_order`: 1-based monotonic order within `innings_id` (both legal & illegal deliveries).
 * - `over_number`: 1-based over index (`>= 1`).
 * - `delivery_number`: 1-based ball index within the over across legal & illegal deliveries.
 * - `legal_ball_in_over`: 0..6 completed legal balls in the over *after* this delivery.
 */
export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    inningsId: uuid('innings_id').notNull(),
    deliveryOrder: integer('delivery_order').notNull(),
    overNumber: integer('over_number').notNull(),
    deliveryNumber: integer('delivery_number').notNull(),
    legalBallInOver: integer('legal_ball_in_over').notNull(),
    batterId: uuid('batter_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    nonStrikerId: uuid('non_striker_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    bowlerId: uuid('bowler_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    runsBatter: integer('runs_batter').notNull().default(0),
    wides: integer('wides').notNull().default(0),
    noBalls: integer('no_balls').notNull().default(0),
    byes: integer('byes').notNull().default(0),
    legByes: integer('leg_byes').notNull().default(0),
    penaltyRuns: integer('penalty_runs').notNull().default(0),
    totalRuns: integer('total_runs').notNull(),
    bowlerConcededRuns: integer('bowler_conceded_runs').notNull(),
    isLegal: boolean('is_legal').notNull(),
    isFreeHit: boolean('is_free_hit').notNull().default(false),
    deliveryType: varchar('delivery_type', { length: 40 }).notNull().default('standard'),
    idempotencyKey: text('idempotency_key').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    inningsOrderUnique: unique('deliveries_innings_order_unique').on(t.inningsId, t.deliveryOrder),
    inningsOverPosUnique: unique('deliveries_innings_over_pos_unique').on(
      t.inningsId,
      t.overNumber,
      t.deliveryNumber
    ),
    matchIdempotencyUnique: unique('deliveries_match_idempotency_unique').on(
      t.matchId,
      t.idempotencyKey
    ),
    inningsCycleMatchFk: foreignKey({
      name: 'deliveries_innings_cycle_match_fk',
      columns: [t.inningsId, t.cycleId, t.matchId],
      foreignColumns: [innings.id, innings.cycleId, innings.matchId],
    }).onDelete('restrict'),
    inningsOverIdx: index('deliveries_innings_over_idx').on(
      t.inningsId,
      t.overNumber,
      t.deliveryNumber
    ),
    matchCycleIdx: index('deliveries_match_cycle_idx').on(t.matchId, t.cycleId, t.createdAt),
    batterIdx: index('deliveries_batter_idx').on(t.batterId),
    bowlerIdx: index('deliveries_bowler_idx').on(t.bowlerId),
    orderPositive: check('deliveries_order_positive', sql`${t.deliveryOrder} >= 1`),
    overPositive: check('deliveries_over_positive', sql`${t.overNumber} >= 1`),
    deliveryNumPositive: check('deliveries_num_positive', sql`${t.deliveryNumber} >= 1`),
    legalBallRange: check('deliveries_legal_ball_range', sql`${t.legalBallInOver} BETWEEN 0 AND 6`),
    distinctPlayers: check(
      'deliveries_distinct_players',
      sql`${t.batterId} <> ${t.nonStrikerId} AND ${t.bowlerId} <> ${t.batterId} AND ${t.bowlerId} <> ${t.nonStrikerId}`
    ),
    runsNonNegative: check(
      'deliveries_runs_non_negative',
      sql`${t.runsBatter} >= 0 AND ${t.wides} >= 0 AND ${t.noBalls} IN (0, 1) AND ${t.byes} >= 0 AND ${t.legByes} >= 0 AND ${t.penaltyRuns} >= 0`
    ),
    totalRunsExact: check(
      'deliveries_total_runs_exact',
      sql`${t.totalRuns} = ${t.runsBatter} + ${t.wides} + ${t.noBalls} + ${t.byes} + ${t.legByes} + ${t.penaltyRuns}`
    ),
    bowlerConcededExact: check(
      'deliveries_bowler_conceded_exact',
      sql`${t.bowlerConcededRuns} = ${t.runsBatter} + ${t.wides} + ${t.noBalls}`
    ),
    extrasMutualExclusion: check(
      'deliveries_extras_mutual_exclusion',
      sql`NOT (${t.wides} > 0 AND ${t.noBalls} > 0) AND NOT (${t.byes} > 0 AND ${t.legByes} > 0)`
    ),
    wideExcludesOtherRuns: check(
      'deliveries_wide_rules',
      sql`${t.wides} = 0 OR (${t.runsBatter} = 0 AND ${t.byes} = 0 AND ${t.legByes} = 0 AND ${t.isLegal} = false)`
    ),
    noBallNotLegal: check('deliveries_no_ball_illegal', sql`${t.noBalls} = 0 OR ${t.isLegal} = false`),
    byesExcludeBatRuns: check(
      'deliveries_byes_exclude_bat',
      sql`(${t.byes} = 0 AND ${t.legByes} = 0) OR ${t.runsBatter} = 0`
    ),
    noBallNotBatAndByes: check(
      'deliveries_no_ball_not_bat_and_byes',
      sql`${t.noBalls} = 0 OR NOT (${t.runsBatter} > 0 AND (${t.byes} > 0 OR ${t.legByes} > 0))`
    ),
  })
);

/**
 * Normalized dismissal record linked 1:1 with a wicket delivery.
 * Permits run-outs/stumpings/hit-wicket on illegal deliveries (wides/no-balls).
 */
export const deliveryWickets = pgTable(
  'delivery_wickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    dismissedPlayerId: uuid('dismissed_player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    dismissalType: wicketKindEnum('dismissal_type').notNull(),
    fielderId: uuid('fielder_id').references(() => players.id, { onDelete: 'restrict' }),
    bowlerCredited: boolean('bowler_credited').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    deliveryUnique: unique('delivery_wickets_delivery_unique').on(t.deliveryId),
    dismissedIdx: index('delivery_wickets_dismissed_idx').on(t.dismissedPlayerId),
  })
);

export type Innings = typeof innings.$inferSelect;
export type NewInnings = typeof innings.$inferInsert;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type NewDeliveryRow = typeof deliveries.$inferInsert;
export type DeliveryWicket = typeof deliveryWickets.$inferSelect;
