import {
  pgTable,
  uuid,
  integer,
  varchar,
  text,
  timestamp,
  unique,
  index,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import {
  predictionBucketEnum,
  predictionResultTypeEnum,
  predictionRoundStatusEnum,
} from './enums';
import { users } from './identity';
import { matchCycles, matches } from './match';
import { innings } from './delivery';

/**
 * Over-based prediction round (PRD §9: one round per innings over).
 */
export const predictionRounds = pgTable(
  'prediction_rounds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    inningsId: uuid('innings_id').notNull(),
    overNumber: integer('over_number').notNull(),
    lockAt: timestamp('lock_at', { withTimezone: true }),
    roundStatus: predictionRoundStatusEnum('round_status').notNull().default('open'),
    actualRuns: integer('actual_runs'),
    actualBucket: predictionBucketEnum('actual_bucket'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  t => ({
    inningsOverUnique: unique('prediction_rounds_innings_over_unique').on(
      t.inningsId,
      t.overNumber
    ),
    inningsCycleMatchFk: foreignKey({
      name: 'prediction_rounds_innings_cycle_match_fk',
      columns: [t.inningsId, t.cycleId, t.matchId],
      foreignColumns: [innings.id, innings.cycleId, innings.matchId],
    }).onDelete('restrict'),
    statusIdx: index('prediction_rounds_status_idx').on(t.matchId, t.cycleId, t.roundStatus),
    overPositive: check('prediction_rounds_over_positive', sql`${t.overNumber} >= 1`),
    actualRunsNonNeg: check(
      'prediction_rounds_actual_runs_non_neg',
      sql`${t.actualRuns} IS NULL OR ${t.actualRuns} >= 0`
    ),
  })
);

/**
 * Fan prediction submission (one per user per round).
 * Replaces broken prior betting schema that had invalid subquery CHECK constraints.
 */
export const predictions = pgTable(
  'predictions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    predictionRoundId: uuid('prediction_round_id')
      .notNull()
      .references(() => predictionRounds.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    predictedBucket: predictionBucketEnum('predicted_bucket').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    roundUserUnique: unique('predictions_round_user_unique').on(t.predictionRoundId, t.userId),
    idempotencyUnique: unique('predictions_idempotency_unique').on(t.userId, t.idempotencyKey),
    userIdx: index('predictions_user_submitted_idx').on(t.userId, t.submittedAt),
  })
);

/**
 * Immutable 1:1 prediction settlement outcome (10 exact, 3 adjacent, 0 miss/cancelled).
 */
export const predictionResults = pgTable(
  'prediction_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    predictionId: uuid('prediction_id')
      .notNull()
      .references(() => predictions.id, { onDelete: 'restrict' }),
    actualBucket: predictionBucketEnum('actual_bucket'),
    awardedPoints: integer('awarded_points').notNull(),
    resultType: predictionResultTypeEnum('result_type').notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    predictionUnique: unique('prediction_results_prediction_unique').on(t.predictionId),
    pointsAllowed: check(
      'prediction_results_points_allowed',
      sql`${t.awardedPoints} IN (0, 3, 10)`
    ),
  })
);

/**
 * Authoritative append-only points ledger.
 * Corrections use compensating rows rather than mutating historical entries.
 */
export const pointsLedger = pgTable(
  'points_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    sourceType: varchar('source_type', { length: 50 }).notNull(),
    sourceId: uuid('source_id').notNull(),
    pointsDelta: integer('points_delta').notNull(),
    reason: varchar('reason', { length: 200 }).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    idempotencyUnique: unique('points_ledger_idempotency_unique').on(t.idempotencyKey),
    cycleMatchFk: foreignKey({
      name: 'points_ledger_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    userCreatedIdx: index('points_ledger_user_created_idx').on(t.userId, t.createdAt),
    matchCycleUserIdx: index('points_ledger_match_cycle_user_idx').on(
      t.matchId,
      t.cycleId,
      t.userId
    ),
  })
);

/**
 * Rebuildable derived leaderboard projection per match cycle.
 */
export const matchLeaderboardEntries = pgTable(
  'match_leaderboard_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    totalPoints: integer('total_points').notNull().default(0),
    exactCount: integer('exact_count').notNull().default(0),
    settledCount: integer('settled_count').notNull().default(0),
    rank: integer('rank').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchCycleUserUnique: unique('match_leaderboard_match_cycle_user_unique').on(
      t.matchId,
      t.cycleId,
      t.userId
    ),
    cycleMatchFk: foreignKey({
      name: 'match_leaderboard_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    rankIdx: index('match_leaderboard_rank_idx').on(t.matchId, t.cycleId, t.rank),
    validMetrics: check(
      'match_leaderboard_valid_metrics',
      sql`${t.totalPoints} >= 0 AND ${t.exactCount} >= 0 AND ${t.settledCount} >= 0 AND ${t.rank} >= 1`
    ),
  })
);

export type PredictionRound = typeof predictionRounds.$inferSelect;
export type Prediction = typeof predictions.$inferSelect;
export type PredictionResult = typeof predictionResults.$inferSelect;
export type PointsLedgerEntry = typeof pointsLedger.$inferSelect;
export type MatchLeaderboardEntry = typeof matchLeaderboardEntries.$inferSelect;
