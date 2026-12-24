import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, withTransaction, type DbClient, type DbTx } from '@/database';
import {
  deliveries,
  innings,
  matchEvents,
  matchLeaderboardEntries,
  matches,
  outboxEvents,
  pointsLedger,
  predictionResults,
  predictionRounds,
  predictions,
} from '@/database/schema';
import { resolveMatchByIdOrPublicId } from './match-management-service';

export type PredictionBucket = '0-5' | '6-10' | '11+';
export const PREDICTION_BUCKETS: ReadonlyArray<PredictionBucket> = ['0-5', '6-10', '11+'];

export const submitPredictionSchema = z
  .object({
    innings: z.number().int().min(1).max(4),
    over: z.number().int().min(1).max(100),
    bucket: z.enum(['0-5', '6-10', '11+']),
    idempotencyKey: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const settleOverSchema = z
  .object({
    innings: z.number().int().min(1).max(4),
    over: z.number().int().min(1).max(100),
  })
  .strict();

export class PredictionError extends Error {
  constructor(
    public readonly code:
      | 'NOT_FOUND'
      | 'OVER_CLOSED'
      | 'DUPLICATE_PREDICTION'
      | 'VALIDATION_ERROR'
      | 'INVALID_STATE',
    public readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message);
    this.name = 'PredictionError';
  }
}

/**
 * Pure deterministic free-to-play scoring rules (PRD §9).
 */
export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(
  predicted: PredictionBucket,
  actual: PredictionBucket
): { awardedPoints: 0 | 3 | 10; resultType: 'exact' | 'adjacent' | 'miss' } {
  const pi = PREDICTION_BUCKETS.indexOf(predicted);
  const ai = PREDICTION_BUCKETS.indexOf(actual);
  const diff = Math.abs(pi - ai);
  if (diff === 0) return { awardedPoints: 10, resultType: 'exact' };
  if (diff === 1) return { awardedPoints: 3, resultType: 'adjacent' };
  return { awardedPoints: 0, resultType: 'miss' };
}

export async function submitPrediction(params: {
  matchIdentifier: string;
  userId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  idempotencyKey?: string;
}) {
  return withTransaction(async tx => {
    const match = await resolveMatchByIdOrPublicId(tx, params.matchIdentifier);
    if (!match || !match.currentCycleId) {
      throw new PredictionError('NOT_FOUND', 404, `Match ${params.matchIdentifier} not found`);
    }

    // Lock match first -> innings (canonical lock order)
    const [lockedMatch] = await tx.select().from(matches).where(eq(matches.id, match.id)).for('update');
    const [inn] = await tx
      .select()
      .from(innings)
      .where(
        and(
          eq(innings.matchId, lockedMatch.id),
          eq(innings.cycleId, lockedMatch.currentCycleId!),
          eq(innings.inningsNumber, params.inningsNumber)
        )
      )
      .for('update');

    if (!inn) {
      throw new PredictionError('NOT_FOUND', 404, `Innings ${params.inningsNumber} not found`);
    }
    if (inn.inningsStatus === 'completed' || inn.inningsStatus === 'abandoned') {
      throw new PredictionError('OVER_CLOSED', 409, 'Innings is already finished');
    }

    // Check if the target over has already started (any delivery recorded for this over)
    const [startedDelivery] = await tx
      .select({ id: deliveries.id })
      .from(deliveries)
      .where(and(eq(deliveries.inningsId, inn.id), eq(deliveries.overNumber, params.overNumber)))
      .limit(1);

    if (startedDelivery) {
      throw new PredictionError('OVER_CLOSED', 409, `Over ${params.overNumber} has already started`);
    }

    // Ensure prediction round exists
    await tx
      .insert(predictionRounds)
      .values({
        matchId: lockedMatch.id,
        cycleId: lockedMatch.currentCycleId!,
        inningsId: inn.id,
        overNumber: params.overNumber,
        roundStatus: 'open',
      })
      .onConflictDoNothing();

    const [round] = await tx
      .select()
      .from(predictionRounds)
      .where(
        and(
          eq(predictionRounds.inningsId, inn.id),
          eq(predictionRounds.overNumber, params.overNumber)
        )
      )
      .for('update');

    if (round.roundStatus !== 'open') {
      throw new PredictionError('OVER_CLOSED', 409, 'Prediction round is closed');
    }

    const idemKey =
      params.idempotencyKey ?? `pred:${round.id}:${params.userId}`;

    const [existing] = await tx
      .select()
      .from(predictions)
      .where(and(eq(predictions.predictionRoundId, round.id), eq(predictions.userId, params.userId)))
      .limit(1);

    if (existing) {
      if (existing.idempotencyKey === idemKey) {
        return {
          id: existing.id,
          matchId: lockedMatch.publicId,
          cycleId: lockedMatch.currentCycleId,
          innings: params.inningsNumber,
          over: params.overNumber,
          bucket: existing.predictedBucket,
          status: 'pending',
          deduplicated: true,
          createdAt: existing.submittedAt.toISOString(),
        };
      }
      throw new PredictionError(
        'DUPLICATE_PREDICTION',
        409,
        `You already submitted a prediction for innings ${params.inningsNumber}, over ${params.overNumber}`
      );
    }

    const [inserted] = await tx
      .insert(predictions)
      .values({
        predictionRoundId: round.id,
        userId: params.userId,
        predictedBucket: params.bucket,
        idempotencyKey: idemKey,
      })
      .returning();

    return {
      id: inserted.id,
      matchId: lockedMatch.publicId,
      cycleId: lockedMatch.currentCycleId,
      innings: params.inningsNumber,
      over: params.overNumber,
      bucket: inserted.predictedBucket,
      status: 'pending',
      deduplicated: false,
      createdAt: inserted.submittedAt.toISOString(),
    };
  });
}

/**
 * Rebuild `match_leaderboard_entries` deterministically from authoritative `points_ledger`.
 */
export async function rebuildMatchLeaderboardTransaction(
  tx: DbTx,
  matchId: string,
  cycleId: string
): Promise<void> {
  const agg = await tx.execute(sql`
    SELECT
      p.user_id AS "userId",
      COALESCE(SUM(pl.points_delta), 0)::int AS "totalPoints",
      COUNT(*) FILTER (WHERE pr.result_type = 'exact')::int AS "exactCount",
      COUNT(pr.id)::int AS "settledCount"
    FROM prediction_rounds r
    INNER JOIN predictions p ON p.prediction_round_id = r.id
    LEFT JOIN prediction_results pr ON pr.prediction_id = p.id
    LEFT JOIN points_ledger pl
      ON pl.match_id = ${matchId}
      AND pl.cycle_id = ${cycleId}
      AND pl.user_id = p.user_id
    WHERE r.match_id = ${matchId} AND r.cycle_id = ${cycleId}
    GROUP BY p.user_id
    ORDER BY "totalPoints" DESC, "exactCount" DESC, "settledCount" ASC, p.user_id ASC
  `);

  await tx
    .delete(matchLeaderboardEntries)
    .where(
      and(
        eq(matchLeaderboardEntries.matchId, matchId),
        eq(matchLeaderboardEntries.cycleId, cycleId)
      )
    );

  const rows = agg.rows as Array<{
    userId: string;
    totalPoints: number;
    exactCount: number;
    settledCount: number;
  }>;

  if (rows.length > 0) {
    await tx.insert(matchLeaderboardEntries).values(
      rows.map((r, idx) => ({
        matchId,
        cycleId,
        userId: r.userId,
        totalPoints: Math.max(0, Number(r.totalPoints)),
        exactCount: Number(r.exactCount),
        settledCount: Number(r.settledCount),
        rank: idx + 1,
        updatedAt: new Date(),
      }))
    );
  }
}

/**
 * Idempotent, atomic prediction settlement for a completed over.
 * Double-awarding points is impossible due to UNIQUE constraints on both
 * `prediction_results.prediction_id` and `points_ledger.idempotency_key`.
 */
export async function settleOverPredictions(params: {
  matchIdentifier: string;
  inningsNumber: number;
  overNumber: number;
}) {
  return withTransaction(async tx => {
    const match = await resolveMatchByIdOrPublicId(tx, params.matchIdentifier);
    if (!match || !match.currentCycleId) {
      throw new PredictionError('NOT_FOUND', 404, `Match ${params.matchIdentifier} not found`);
    }

    const [lockedMatch] = await tx.select().from(matches).where(eq(matches.id, match.id)).for('update');
    const [inn] = await tx
      .select()
      .from(innings)
      .where(
        and(
          eq(innings.matchId, lockedMatch.id),
          eq(innings.cycleId, lockedMatch.currentCycleId!),
          eq(innings.inningsNumber, params.inningsNumber)
        )
      )
      .limit(1);
    if (!inn) throw new PredictionError('NOT_FOUND', 404, 'Innings not found');

    const [round] = await tx
      .select()
      .from(predictionRounds)
      .where(
        and(
          eq(predictionRounds.inningsId, inn.id),
          eq(predictionRounds.overNumber, params.overNumber)
        )
      )
      .for('update');

    if (!round) {
      return { settled: 0, actualRuns: 0, actualBucket: null, alreadySettled: false };
    }
    if (round.roundStatus === 'settled') {
      return {
        settled: 0,
        actualRuns: round.actualRuns ?? 0,
        actualBucket: round.actualBucket,
        alreadySettled: true,
      };
    }

    const overDeliveries = await tx
      .select({ totalRuns: deliveries.totalRuns })
      .from(deliveries)
      .where(and(eq(deliveries.inningsId, inn.id), eq(deliveries.overNumber, params.overNumber)));

    if (overDeliveries.length === 0) {
      throw new PredictionError('INVALID_STATE', 409, 'Cannot settle an over with no recorded deliveries');
    }

    const actualRuns = overDeliveries.reduce((acc, d) => acc + Number(d.totalRuns), 0);
    const actualBucket = runsToBucket(actualRuns);

    const roundPredictions = await tx
      .select()
      .from(predictions)
      .where(eq(predictions.predictionRoundId, round.id))
      .orderBy(asc(predictions.submittedAt));

    let settledCount = 0;
    const now = new Date();

    for (const pred of roundPredictions) {
      const outcome = scorePrediction(pred.predictedBucket, actualBucket);

      await tx
        .insert(predictionResults)
        .values({
          predictionId: pred.id,
          actualBucket,
          awardedPoints: outcome.awardedPoints,
          resultType: outcome.resultType,
          settledAt: now,
        })
        .onConflictDoNothing();

      if (outcome.awardedPoints > 0) {
        await tx
          .insert(pointsLedger)
          .values({
            userId: pred.userId,
            matchId: lockedMatch.id,
            cycleId: lockedMatch.currentCycleId!,
            sourceType: 'prediction',
            sourceId: pred.id,
            pointsDelta: outcome.awardedPoints,
            reason: `Over ${params.overNumber} prediction (${outcome.resultType}: predicted ${pred.predictedBucket}, actual ${actualBucket})`,
            idempotencyKey: `pred_settle:${pred.id}`,
          })
          .onConflictDoNothing();
      }
      settledCount++;
    }

    await tx
      .update(predictionRounds)
      .set({
        roundStatus: 'settled',
        actualRuns,
        actualBucket,
        settledAt: now,
      })
      .where(eq(predictionRounds.id, round.id));

    await rebuildMatchLeaderboardTransaction(tx, lockedMatch.id, lockedMatch.currentCycleId!);

    const [seqRow] = await tx
      .update(matches)
      .set({
        lastEventSequence: sql`${matches.lastEventSequence} + 1`,
        updatedAt: now,
      })
      .where(eq(matches.id, lockedMatch.id))
      .returning({ sequence: matches.lastEventSequence });

    const [evt] = await tx
      .insert(matchEvents)
      .values({
        matchId: lockedMatch.id,
        cycleId: lockedMatch.currentCycleId!,
        sequence: seqRow.sequence,
        eventType: 'prediction.settled',
        aggregateType: 'prediction_round',
        aggregateId: round.id,
        payload: {
          matchId: lockedMatch.id,
          publicMatchId: lockedMatch.publicId,
          innings: params.inningsNumber,
          over: params.overNumber,
          actualRuns,
          actualBucket,
          settledCount,
          seq: seqRow.sequence,
        },
      })
      .returning({ id: matchEvents.id });

    await tx.insert(outboxEvents).values({ eventId: evt.id, processingStatus: 'pending' });

    return { settled: settledCount, actualRuns, actualBucket, alreadySettled: false };
  });
}

export async function getUserMatchPredictions(
  matchIdentifier: string,
  userId: string,
  client: DbClient = db
) {
  const match = await resolveMatchByIdOrPublicId(client, matchIdentifier);
  if (!match || !match.currentCycleId) {
    throw new PredictionError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);
  }

  const rows = await client
    .select({
      id: predictions.id,
      inningsNumber: innings.inningsNumber,
      overNumber: predictionRounds.overNumber,
      bucket: predictions.predictedBucket,
      roundStatus: predictionRounds.roundStatus,
      actualRuns: predictionRounds.actualRuns,
      actualBucket: predictionRounds.actualBucket,
      awardedPoints: predictionResults.awardedPoints,
      resultType: predictionResults.resultType,
      createdAt: predictions.submittedAt,
    })
    .from(predictions)
    .innerJoin(predictionRounds, eq(predictionRounds.id, predictions.predictionRoundId))
    .innerJoin(innings, eq(innings.id, predictionRounds.inningsId))
    .leftJoin(predictionResults, eq(predictionResults.predictionId, predictions.id))
    .where(
      and(
        eq(predictionRounds.matchId, match.id),
        eq(predictionRounds.cycleId, match.currentCycleId),
        eq(predictions.userId, userId)
      )
    )
    .orderBy(desc(predictions.submittedAt));

  let totalPoints = 0;
  let settledCount = 0;
  let exactCount = 0;
  for (const r of rows) {
    if (r.resultType) {
      settledCount++;
      totalPoints += Number(r.awardedPoints ?? 0);
      if (r.resultType === 'exact') exactCount++;
    }
  }

  return {
    matchId: match.publicId,
    summary: {
      totalPoints,
      settledCount,
      exactCount,
      accuracy: settledCount > 0 ? Math.round((exactCount / settledCount) * 10000) / 100 : 0,
    },
    predictions: rows.map(r => ({
      id: r.id,
      innings: r.inningsNumber,
      over: r.overNumber,
      bucket: r.bucket,
      status: r.resultType ? 'settled' : r.roundStatus,
      actualRuns: r.actualRuns,
      actualBucket: r.actualBucket,
      points: r.awardedPoints,
      resultType: r.resultType,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
