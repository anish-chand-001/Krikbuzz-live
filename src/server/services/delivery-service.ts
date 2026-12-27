import { and, eq, sql } from 'drizzle-orm';
import { withTransaction, type DbTx } from '../../database';
import {
  deliveries,
  deliveryWickets,
  innings,
  matchEvents,
  matches,
  outboxEvents,
  simulatorStates,
  workItems,
} from '../../database/schema';
import { getFormatConfig, T20_FORMAT, type FormatConfig } from '../../cricket/domain/FormatConfig';
import { isBowlerCreditedWicket, isValidWicketOnFreeHit, type WicketKind } from '../../cricket/domain/Wicket';
import { invalidateCacheKeys } from '../redis/redis-cache';
import { redisKeys } from '../redis/redis-keys';

export interface RecordDeliveryInput {
  matchId: string; // UUID (matches.id)
  cycleId: string; // UUID (match_cycles.id)
  inningsId: string; // UUID (innings.id)
  deliveryOrder: number; // 1-based monotonic order in innings
  overNumber: number; // 1-based over number
  deliveryNumber: number; // 1-based ball count in over (incl. illegal)
  legalBallInOver: number; // 0..6 completed legal balls *after* this delivery
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBatter: number;
  extras: {
    wides?: number;
    no_balls?: number;
    byes?: number;
    leg_byes?: number;
    penalty_runs?: number;
  };
  isLegal: boolean;
  isFreeHit: boolean;
  deliveryType?: string;
  idempotencyKey: string;
  occurredAt?: Date;
  wicket?: {
    dismissedPlayerId: string;
    dismissalType: WicketKind;
    fielderId?: string | null;
    description?: string | null;
  } | null;
  simulatorLease?: {
    ownershipGeneration: number;
  };
}

export interface RecordDeliveryResult {
  deduplicated: boolean;
  deliveryId: string;
  publicMatchId?: string;
  eventId: string | null;
  sequence: number;
  totalRuns: number;
  bowlerConcededRuns: number;
  extrasTotal: number;
}

export class DeliveryDomainError extends Error {
  constructor(
    public readonly code:
      | 'VALIDATION_ERROR'
      | 'NOT_FOUND'
      | 'INVALID_STATE'
      | 'STALE_OWNERSHIP'
      | 'CONFLICT',
    message: string
  ) {
    super(message);
    this.name = 'DeliveryDomainError';
  }
}

type DbDismissalType = (typeof deliveryWickets.$inferInsert)['dismissalType'];

export function toDbDismissalType(kind: WicketKind): DbDismissalType {
  if (kind === 'caught_fielder' || kind === 'caught_keeper') return 'caught';
  return kind;
}

/**
 * Validate delivery arithmetic & cricket rule invariants purely before opening a DB write lock.
 */
export function prepareAndValidateDelivery(
  input: RecordDeliveryInput,
  formatConfig: FormatConfig = T20_FORMAT
) {
  const wides = input.extras.wides ?? 0;
  const noBalls = input.extras.no_balls ?? 0;
  const byes = input.extras.byes ?? 0;
  const legByes = input.extras.leg_byes ?? 0;
  const penaltyRuns = input.extras.penalty_runs ?? 0;

  if (
    input.runsBatter < 0 ||
    wides < 0 ||
    noBalls < 0 ||
    noBalls > 1 ||
    byes < 0 ||
    legByes < 0 ||
    penaltyRuns < 0
  ) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Runs and extras must be valid non-negative integers');
  }
  if (wides > 0 && noBalls > 0) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Wides and no-balls are mutually exclusive');
  }
  if (byes > 0 && legByes > 0) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Byes and leg-byes are mutually exclusive');
  }
  if (wides > 0 && (input.runsBatter > 0 || byes > 0 || legByes > 0 || input.isLegal)) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Wide cannot include bat runs, byes, leg-byes, or be legal');
  }
  if (noBalls > 0 && input.isLegal) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'No-ball cannot be marked legal');
  }
  if (noBalls > 0 && input.runsBatter > 0 && (byes > 0 || legByes > 0)) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'No-ball cannot combine bat runs with byes/leg-byes');
  }
  if ((byes > 0 || legByes > 0) && input.runsBatter > 0) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Byes/leg-byes cannot combine with batter runs');
  }
  if (input.batterId === input.nonStrikerId || input.bowlerId === input.batterId || input.bowlerId === input.nonStrikerId) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Batter, non-striker, and bowler must be distinct players');
  }
  if (input.deliveryOrder < 1 || input.overNumber < 1 || input.deliveryNumber < 1) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'Order, over, and delivery numbers must be >= 1');
  }
  if (input.legalBallInOver < 0 || input.legalBallInOver > formatConfig.ballsPerOver) {
    throw new DeliveryDomainError(
      'VALIDATION_ERROR',
      `legalBallInOver must be between 0 and ${formatConfig.ballsPerOver}`
    );
  }
  if (!input.idempotencyKey.trim()) {
    throw new DeliveryDomainError('VALIDATION_ERROR', 'idempotencyKey is required');
  }

  let bowlerCredited = false;
  if (input.wicket) {
    if (
      input.wicket.dismissedPlayerId !== input.batterId &&
      input.wicket.dismissedPlayerId !== input.nonStrikerId
    ) {
      throw new DeliveryDomainError(
        'VALIDATION_ERROR',
        'Dismissed player must be the striker or non-striker'
      );
    }
    if (input.isFreeHit && !isValidWicketOnFreeHit({
      kind: input.wicket.dismissalType,
      batterId: input.wicket.dismissedPlayerId,
      bowlerId: input.bowlerId,
    })) {
      throw new DeliveryDomainError(
        'VALIDATION_ERROR',
        `Dismissal ${input.wicket.dismissalType} is not valid on a free hit`
      );
    }
    if (noBalls > 0 && input.wicket.dismissalType !== 'run_out') {
      throw new DeliveryDomainError('VALIDATION_ERROR', 'Only run_out is valid on a no-ball');
    }
    if (
      wides > 0 &&
      !['stumped', 'run_out', 'hit_wicket'].includes(input.wicket.dismissalType)
    ) {
      throw new DeliveryDomainError(
        'VALIDATION_ERROR',
        `Dismissal ${input.wicket.dismissalType} is not valid on a wide`
      );
    }
    bowlerCredited = isBowlerCreditedWicket({
      kind: input.wicket.dismissalType,
      batterId: input.wicket.dismissedPlayerId,
      bowlerId: input.bowlerId,
    });
  }

  const extrasTotal = wides + noBalls + byes + legByes + penaltyRuns;
  const totalRuns = input.runsBatter + extrasTotal;
  const bowlerConcededRuns = input.runsBatter + wides + noBalls;

  return {
    wides,
    noBalls,
    byes,
    legByes,
    penaltyRuns,
    extrasTotal,
    totalRuns,
    bowlerConcededRuns,
    bowlerCredited,
    overCompleted: input.legalBallInOver === formatConfig.ballsPerOver && input.isLegal,
  };
}

/**
 * Atomically record a canonical delivery, update authoritative innings totals,
 * allocate the match-global sequence on `matches.last_event_sequence`, insert
 * canonical `match_events`, enqueue `outbox_events` (by event_id, zero duplicate
 * payload), and enqueue idempotent background `work_items` inside one transaction.
 *
 * Lock order: simulator_states -> matches -> innings -> deliveries/events/outbox/work_items.
 */
export async function recordDeliveryTransaction(
  tx: DbTx,
  input: RecordDeliveryInput
): Promise<RecordDeliveryResult> {
  // 1. Optional simulator lease fencing
  if (input.simulatorLease) {
    const [sim] = await tx
      .select()
      .from(simulatorStates)
      .where(eq(simulatorStates.matchId, input.matchId))
      .for('update');
    if (
      !sim ||
      sim.desiredStatus !== 'active' ||
      sim.ownershipGeneration !== input.simulatorLease.ownershipGeneration
    ) {
      throw new DeliveryDomainError(
        'STALE_OWNERSHIP',
        'Simulator lease is inactive or ownership generation is stale'
      );
    }
  }

  // 2. Check idempotency BEFORE allocating a new match sequence
  const [existing] = await tx
    .select()
    .from(deliveries)
    .where(
      and(
        eq(deliveries.matchId, input.matchId),
        eq(deliveries.idempotencyKey, input.idempotencyKey)
      )
    )
    .limit(1);

  if (existing) {
    const [existingEvent] = await tx
      .select({ id: matchEvents.id, sequence: matchEvents.sequence })
      .from(matchEvents)
      .where(
        and(
          eq(matchEvents.matchId, input.matchId),
          eq(matchEvents.aggregateId, existing.id),
          eq(matchEvents.eventType, 'delivery.recorded')
        )
      )
      .limit(1);

    return {
      deduplicated: true,
      deliveryId: existing.id,
      eventId: existingEvent?.id ?? null,
      sequence: existingEvent?.sequence ?? 0,
      totalRuns: existing.totalRuns,
      bowlerConcededRuns: existing.bowlerConcededRuns,
      extrasTotal:
        existing.wides + existing.noBalls + existing.byes + existing.legByes + existing.penaltyRuns,
    };
  }

  // 3. Load match format and atomically allocate next match-global sequence
  const [lockedMatch] = await tx
    .select()
    .from(matches)
    .where(eq(matches.id, input.matchId))
    .for('update');

  if (!lockedMatch) {
    throw new DeliveryDomainError('NOT_FOUND', `Match ${input.matchId} not found`);
  }

  const formatConfig = getFormatConfig(lockedMatch.matchFormat) ?? T20_FORMAT;
  const calc = prepareAndValidateDelivery(input, formatConfig);

  const [seqRow] = await tx
    .update(matches)
    .set({
      lastEventSequence: sql`${matches.lastEventSequence} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(matches.id, input.matchId))
    .returning({ sequence: matches.lastEventSequence });

  const allocatedSeq = seqRow.sequence;

  // 4. Lock and verify innings belongs to match & cycle
  const [lockedInnings] = await tx
    .select()
    .from(innings)
    .where(
      and(
        eq(innings.id, input.inningsId),
        eq(innings.cycleId, input.cycleId),
        eq(innings.matchId, input.matchId)
      )
    )
    .for('update');

  if (!lockedInnings) {
    throw new DeliveryDomainError('NOT_FOUND', 'Innings not found for specified match and cycle');
  }
  if (lockedInnings.inningsStatus === 'completed' || lockedInnings.inningsStatus === 'abandoned') {
    throw new DeliveryDomainError('INVALID_STATE', 'Cannot record delivery on a finished innings');
  }

  const occurredAt = input.occurredAt ?? new Date();

  // 5. Insert canonical delivery + optional wicket
  const [insertedDelivery] = await tx
    .insert(deliveries)
    .values({
      matchId: input.matchId,
      cycleId: input.cycleId,
      inningsId: input.inningsId,
      deliveryOrder: input.deliveryOrder,
      overNumber: input.overNumber,
      deliveryNumber: input.deliveryNumber,
      legalBallInOver: input.legalBallInOver,
      batterId: input.batterId,
      nonStrikerId: input.nonStrikerId,
      bowlerId: input.bowlerId,
      runsBatter: input.runsBatter,
      wides: calc.wides,
      noBalls: calc.noBalls,
      byes: calc.byes,
      legByes: calc.legByes,
      penaltyRuns: calc.penaltyRuns,
      totalRuns: calc.totalRuns,
      bowlerConcededRuns: calc.bowlerConcededRuns,
      isLegal: input.isLegal,
      isFreeHit: input.isFreeHit,
      deliveryType: input.deliveryType ?? 'standard',
      idempotencyKey: input.idempotencyKey,
      occurredAt,
    })
    .returning({ id: deliveries.id });

  if (input.wicket) {
    await tx.insert(deliveryWickets).values({
      deliveryId: insertedDelivery.id,
      dismissedPlayerId: input.wicket.dismissedPlayerId,
      dismissalType: toDbDismissalType(input.wicket.dismissalType),
      fielderId: input.wicket.fielderId ?? null,
      bowlerCredited: calc.bowlerCredited,
      description: input.wicket.description ?? null,
    });
  }

  // 6. Update authoritative innings totals
  const isDismissal = Boolean(input.wicket && input.wicket.dismissalType !== 'retired_hurt');
  await tx
    .update(innings)
    .set({
      inningsStatus: lockedInnings.inningsStatus === 'not_started' ? 'in_progress' : lockedInnings.inningsStatus,
      totalRuns: lockedInnings.totalRuns + calc.totalRuns,
      totalWickets: lockedInnings.totalWickets + (isDismissal ? 1 : 0),
      legalBalls: lockedInnings.legalBalls + (input.isLegal ? 1 : 0),
      extrasTotal: lockedInnings.extrasTotal + calc.extrasTotal,
      startedAt: lockedInnings.startedAt ?? occurredAt,
      updatedAt: new Date(),
    })
    .where(eq(innings.id, input.inningsId));

  // 7. Append canonical match_events row (authoritative ordered history)
  const eventPayload: Record<string, unknown> = {
    id: insertedDelivery.id,
    matchId: input.matchId,
    publicMatchId: lockedMatch.publicId,
    cycleId: input.cycleId,
    inningsId: input.inningsId,
    seq: allocatedSeq,
    deliveryOrder: input.deliveryOrder,
    overNumber: input.overNumber,
    deliveryNumber: input.deliveryNumber,
    legalBallInOver: input.legalBallInOver,
    batterId: input.batterId,
    nonStrikerId: input.nonStrikerId,
    bowlerId: input.bowlerId,
    runsBatter: input.runsBatter,
    extras: {
      wides: calc.wides,
      no_balls: calc.noBalls,
      byes: calc.byes,
      leg_byes: calc.legByes,
      penalty_runs: calc.penaltyRuns,
      total: calc.extrasTotal,
    },
    totalRuns: calc.totalRuns,
    bowlerConcededRuns: calc.bowlerConcededRuns,
    isLegal: input.isLegal,
    isFreeHit: input.isFreeHit,
    wicket: input.wicket
      ? {
          dismissedPlayerId: input.wicket.dismissedPlayerId,
          dismissalType: input.wicket.dismissalType,
          fielderId: input.wicket.fielderId ?? null,
          bowlerCredited: calc.bowlerCredited,
        }
      : null,
    occurredAt: occurredAt.toISOString(),
  };

  const [insertedEvent] = await tx
    .insert(matchEvents)
    .values({
      matchId: input.matchId,
      cycleId: input.cycleId,
      sequence: allocatedSeq,
      eventType: 'delivery.recorded',
      aggregateType: 'delivery',
      aggregateId: insertedDelivery.id,
      payload: eventPayload,
    })
    .returning({ id: matchEvents.id });

  // 8. Enqueue transactional outbox record referencing canonical event_id (zero duplicate payload)
  await tx.insert(outboxEvents).values({
    eventId: insertedEvent.id,
    processingStatus: 'pending',
    attemptCount: 0,
    maxAttempts: 20,
  });

  // 9. Queue only a cheap persisted-event evaluator. Gnani runs once per owned batch,
  // never once per delivery; scoring and persistence remain independent of AI availability.
  await tx
    .insert(workItems)
    .values({
      jobType: 'commentary_evaluate',
      dedupeKey: `commentary_evaluate:${insertedDelivery.id}:v1`,
      payload: {
        matchId: input.matchId,
        cycleId: input.cycleId,
        deliveryId: insertedDelivery.id,
        eventId: insertedEvent.id,
        sequence: allocatedSeq,
      },
      priority: input.wicket ? 10 : input.runsBatter >= 6 ? 20 : input.runsBatter === 4 ? 30 : input.runsBatter > 0 ? 50 : 80,
      maxAttempts: 5,
    })
    .onConflictDoNothing();

  if (calc.overCompleted) {
    await tx
      .insert(workItems)
      .values({
        jobType: 'prediction_settle',
        dedupeKey: `prediction_settle:${input.inningsId}:${input.overNumber}`,
        payload: {
          matchId: input.matchId,
          cycleId: input.cycleId,
          inningsId: input.inningsId,
          overNumber: input.overNumber,
        },
        maxAttempts: 10,
      })
      .onConflictDoNothing();
  }

  return {
    deduplicated: false,
    deliveryId: insertedDelivery.id,
    publicMatchId: lockedMatch.publicId,
    eventId: insertedEvent.id,
    sequence: allocatedSeq,
    totalRuns: calc.totalRuns,
    bowlerConcededRuns: calc.bowlerConcededRuns,
    extrasTotal: calc.extrasTotal,
  };
}

export async function recordDelivery(input: RecordDeliveryInput): Promise<RecordDeliveryResult> {
  const result = await withTransaction(tx => recordDeliveryTransaction(tx, input));
  if (!result.deduplicated) {
    // Post-commit invalidation ONLY (awaited so immediate re-reads never observe stale scores)
    const keys = [
      redisKeys.matchDetail(input.matchId),
      redisKeys.matchScorecard(input.matchId, input.cycleId),
      redisKeys.matchScorecard(input.matchId, 'current'),
      redisKeys.matchOvers(input.matchId, input.cycleId),
      redisKeys.matchOvers(input.matchId, 'current'),
    ];
    if (result.publicMatchId) {
      keys.push(
        redisKeys.matchDetail(result.publicMatchId),
        redisKeys.matchScorecard(result.publicMatchId, input.cycleId),
        redisKeys.matchScorecard(result.publicMatchId, 'current'),
        redisKeys.matchOvers(result.publicMatchId, input.cycleId),
        redisKeys.matchOvers(result.publicMatchId, 'current')
      );
    }
    await invalidateCacheKeys(keys, 'match');
  }
  return result;
}
