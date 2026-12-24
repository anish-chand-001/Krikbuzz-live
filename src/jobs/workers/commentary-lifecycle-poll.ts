import { and, asc, desc, eq, gte, lte, or, sql } from 'drizzle-orm';
import { withTransaction, type DbTx } from '@/database';
import { commentaryLifecycleCursor, deliveries, innings, matchEvents, workItems } from '@/database/schema';

export type CommentaryLifecycleTxRunner = <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;

export interface CommentaryLifecyclePollResult {
  cursorBefore: Date;
  scanEnd: Date;
  scannedEventIds: string[];
  queuedCount: number;
}

export function commentaryLifecycleTransitionPredicate(scannedThrough: Date, scanEnd: Date) {
  return and(
    or(eq(matchEvents.eventType, 'match.completed'), eq(matchEvents.eventType, 'innings.started')),
    gte(matchEvents.createdAt, sql`${scannedThrough}::timestamptz - interval '5 seconds'`),
    lte(matchEvents.createdAt, sql`${scanEnd}::timestamptz`)
  )!;
}

/**
 * Select lifecycle events with an inclusive five-second overlap. Timestamp values
 * are explicitly cast so PostgreSQL cannot infer the lower parameter as `interval`.
 */
export function selectCommentaryLifecycleTransitions(tx: DbTx, scannedThrough: Date, scanEnd: Date) {
  return tx.select().from(matchEvents)
    .where(commentaryLifecycleTransitionPredicate(scannedThrough, scanEnd))
    .orderBy(asc(matchEvents.createdAt)).limit(1000);
}

/** Scan canonical transition events and advance the locked cursor in the same transaction. */
export async function scanCommentaryLifecycleTransitions(
  txRunner: CommentaryLifecycleTxRunner = withTransaction,
  now: () => Date = () => new Date()
): Promise<CommentaryLifecyclePollResult> {
  return txRunner(async tx => {
    await tx.insert(commentaryLifecycleCursor).values({ id: 'global', scannedThrough: now() }).onConflictDoNothing();
    const [scanCursor] = await tx.select().from(commentaryLifecycleCursor)
      .where(eq(commentaryLifecycleCursor.id, 'global')).for('update');
    if (!scanCursor) throw new Error('commentary_lifecycle_cursor_missing');
    const scanEnd = now();
    const transitions = await selectCommentaryLifecycleTransitions(tx, scanCursor.scannedThrough, scanEnd);
    let queuedCount = 0;

    for (const event of transitions) {
      let targetInnings = null as typeof innings.$inferSelect | null;
      let trigger: 'innings_complete' | 'match_complete' | null = null;
      if (event.eventType === 'match.completed') {
        const [latestInnings] = await tx.select().from(innings)
          .where(and(eq(innings.matchId, event.matchId), eq(innings.cycleId, event.cycleId)))
          .orderBy(desc(innings.inningsNumber)).limit(1);
        if (latestInnings?.inningsStatus === 'completed') {
          targetInnings = latestInnings;
          trigger = 'match_complete';
        }
      } else {
        const inningsNumber = Number(event.payload.inningsNumber);
        if (!Number.isInteger(inningsNumber) || inningsNumber < 2) continue;
        const [previousInnings] = await tx.select().from(innings).where(and(
          eq(innings.matchId, event.matchId), eq(innings.cycleId, event.cycleId),
          eq(innings.inningsNumber, inningsNumber - 1)
        )).limit(1);
        if (previousInnings?.inningsStatus === 'completed') {
          targetInnings = previousInnings;
          trigger = 'innings_complete';
        }
      }
      if (!targetInnings || !trigger) continue;

      const [lastDelivery] = await tx.select().from(deliveries).where(eq(deliveries.inningsId, targetInnings.id))
        .orderBy(desc(deliveries.deliveryOrder)).limit(1);
      if (!lastDelivery) continue;
      const [deliveryEvent] = await tx.select({ sequence: matchEvents.sequence }).from(matchEvents)
        .where(and(eq(matchEvents.aggregateId, lastDelivery.id), eq(matchEvents.eventType, 'delivery.recorded'))).limit(1);
      if (!deliveryEvent) continue;

      const inserted = await tx.insert(workItems).values({
        jobType: 'commentary_evaluate_transition',
        dedupeKey: `commentary_transition_event:${event.id}`,
        payload: {
          matchId: event.matchId, cycleId: event.cycleId, inningsId: targetInnings.id,
          deliveryId: lastDelivery.id, anchorSequence: Number(deliveryEvent.sequence),
          sequence: Number(event.sequence), trigger,
        },
        priority: 5,
        maxAttempts: 5,
      }).onConflictDoNothing().returning({ id: workItems.id });
      queuedCount += inserted.length;
    }

    await tx.update(commentaryLifecycleCursor).set({ scannedThrough: scanEnd })
      .where(eq(commentaryLifecycleCursor.id, 'global'));
    return {
      cursorBefore: scanCursor.scannedThrough,
      scanEnd,
      scannedEventIds: transitions.map(event => event.id),
      queuedCount,
    };
  });
}
