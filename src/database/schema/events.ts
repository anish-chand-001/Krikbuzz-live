import {
  pgTable,
  uuid,
  bigint,
  integer,
  varchar,
  text,
  jsonb,
  timestamp,
  unique,
  index,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { matchEventTypeEnum, outboxStatusEnum, workStatusEnum } from './enums';
import { users } from './identity';
import { matchCycles, matches } from './match';

/**
 * Append-only canonical match event history.
 * `sequence` is match-global monotonic (allocated from `matches.last_event_sequence`).
 */
export const matchEvents = pgTable(
  'match_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    sequence: bigint('sequence', { mode: 'number' }).notNull(),
    eventType: matchEventTypeEnum('event_type').notNull(),
    aggregateType: varchar('aggregate_type', { length: 60 }).notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchSeqUnique: unique('match_events_match_seq_unique').on(t.matchId, t.sequence),
    cycleMatchFk: foreignKey({
      name: 'match_events_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    replayIdx: index('match_events_match_type_seq_idx').on(t.matchId, t.eventType, t.sequence),
    seqPositive: check('match_events_seq_positive', sql`${t.sequence} >= 1`),
  })
);

/**
 * Transactional outbox referencing canonical `match_events.id` without duplicating payload.
 * Guarantees at-least-once publication with lease expiry & bounded retries.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => matchEvents.id, { onDelete: 'restrict' }),
    processingStatus: outboxStatusEnum('processing_status').notNull().default('pending'),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(20),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    eventUnique: unique('outbox_events_event_unique').on(t.eventId),
    claimIdx: index('outbox_events_claim_idx').on(t.processingStatus, t.availableAt),
    leaseIdx: index('outbox_events_lease_idx').on(t.processingStatus, t.leaseExpiresAt),
    attemptsNonNeg: check(
      'outbox_events_attempts_non_neg',
      sql`${t.attemptCount} >= 0 AND ${t.maxAttempts} >= 1`
    ),
  })
);

/**
 * Shared PostgreSQL-backed background work queue (AI commentary, prediction settlement, etc.).
 */
export const workItems = pgTable(
  'work_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jobType: varchar('job_type', { length: 80 }).notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: workStatusEnum('status').notNull().default('pending'),
    priority: integer('priority').notNull().default(100),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    leaseOwner: text('lease_owner'),
    ownershipGeneration: bigint('ownership_generation', { mode: 'number' }).notNull().default(0),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    lastError: text('last_error'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    dedupeUnique: unique('work_items_dedupe_unique').on(t.dedupeKey),
    claimIdx: index('work_items_claim_idx').on(t.status, t.availableAt, t.priority),
    leaseIdx: index('work_items_lease_idx').on(t.status, t.leaseExpiresAt),
    attemptsNonNeg: check(
      'work_items_attempts_non_neg',
      sql`${t.attemptCount} >= 0 AND ${t.maxAttempts} >= 1 AND ${t.ownershipGeneration} >= 0`
    ),
  })
);

/**
 * Auditable correction log for explicit post-commit historical adjustments.
 */
export const dataCorrectionLogs = pgTable(
  'data_correction_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id').references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').references(() => matchCycles.id, { onDelete: 'restrict' }),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    correctionType: varchar('correction_type', { length: 80 }).notNull(),
    previousValue: jsonb('previous_value').$type<Record<string, unknown>>(),
    correctedValue: jsonb('corrected_value').$type<Record<string, unknown>>().notNull(),
    reason: text('reason').notNull(),
    performedBy: uuid('performed_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    entityIdx: index('data_correction_logs_entity_idx').on(t.entityType, t.entityId),
    matchCycleIdx: index('data_correction_logs_match_cycle_idx').on(t.matchId, t.cycleId),
  })
);

export type MatchEvent = typeof matchEvents.$inferSelect;
export type NewMatchEvent = typeof matchEvents.$inferInsert;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type NewOutboxEvent = typeof outboxEvents.$inferInsert;
export type WorkItem = typeof workItems.$inferSelect;
export type NewWorkItem = typeof workItems.$inferInsert;
export type DataCorrectionLog = typeof dataCorrectionLogs.$inferSelect;
