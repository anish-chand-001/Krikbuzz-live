import {
  pgTable,
  uuid,
  varchar,
  integer,
  bigint,
  jsonb,
  timestamp,
  unique,
  index,
  uniqueIndex,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './identity';
import { matchCycles, matches } from './match';

/**
 * Production-safe Demo Session Management ledger.
 * - Tracks explicit logical demo sessions bound to an eligible demo match (`is_demo = true`, `source = 'simulator'`).
 * - Enforces at database level via partial unique index that AT MOST ONE active session exists per `demo_slot`.
 * - Terminal sessions (`stopped`, `completed`, `failed`) are immutable history; restart creates a new row & cycle.
 */
export const demoSessions = pgTable(
  'demo_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    demoSlot: varchar('demo_slot', { length: 40 }).notNull().default('primary'),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    sessionNumber: integer('session_number').notNull(),
    status: varchar('status', { length: 24 }).notNull().default('created'),
    ownershipGeneration: bigint('ownership_generation', { mode: 'number' }).notNull().default(0),
    startedBy: uuid('started_by').references(() => users.id, { onDelete: 'restrict' }),
    stoppedBy: uuid('stopped_by').references(() => users.id, { onDelete: 'restrict' }),
    idempotencyKey: varchar('idempotency_key', { length: 120 }),
    failureReason: varchar('failure_reason', { length: 240 }),
    configuration: jsonb('configuration').$type<Record<string, unknown>>().notNull().default({}),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    startedAt: timestamp('started_at', { withTimezone: true }),
    stoppedAt: timestamp('stopped_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    cycleMatchFk: foreignKey({
      name: 'demo_sessions_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    slotNumberUnique: unique('demo_sessions_slot_number_unique').on(t.demoSlot, t.sessionNumber),
    startedByIdempUnique: unique('demo_sessions_started_by_idemp_unique').on(
      t.startedBy,
      t.idempotencyKey
    ),
    oneActivePerSlot: uniqueIndex('demo_sessions_one_active_slot_idx')
      .on(t.demoSlot)
      .where(sql`${t.status} IN ('created', 'starting', 'running', 'stopping')`),
    slotCreatedIdx: index('demo_sessions_slot_created_idx').on(t.demoSlot, t.createdAt),
    matchCycleIdx: index('demo_sessions_match_cycle_idx').on(t.matchId, t.cycleId),
    sessionNumberPositive: check('demo_sessions_number_positive', sql`${t.sessionNumber} >= 1`),
    genNonNeg: check('demo_sessions_gen_non_neg', sql`${t.ownershipGeneration} >= 0`),
    statusValid: check(
      'demo_sessions_status_valid',
      sql`${t.status} IN ('created', 'starting', 'running', 'stopping', 'stopped', 'completed', 'failed')`
    ),
  })
);

export type DemoSession = typeof demoSessions.$inferSelect;
export type NewDemoSession = typeof demoSessions.$inferInsert;
