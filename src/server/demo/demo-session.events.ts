import { eq, sql } from 'drizzle-orm';
import type { DbTx } from '@/database';
import { matchEvents, matches, outboxEvents } from '@/database/schema';
import type { DemoSessionStatus } from './demo-session.schemas';

export type DemoLifecycleEventType =
  | 'demo.session.created'
  | 'demo.session.started'
  | 'demo.session.stopping'
  | 'demo.session.stopped'
  | 'demo.session.completed'
  | 'demo.session.failed';

/**
 * Append a canonical `demo.session.*` event and transactional outbox record inside the
 * caller's database transaction. Never leaks coordinator email/credentials or PII.
 */
export async function emitDemoSessionEvent(
  tx: DbTx,
  params: {
    eventType: DemoLifecycleEventType;
    sessionId: string;
    sessionNumber: number;
    demoSlot: string;
    matchUuid: string;
    publicMatchId: string;
    cycleId: string;
    status: DemoSessionStatus;
    failureReason?: string | null;
  }
): Promise<{ eventId: string; sequence: number }> {
  const [seqRow] = await tx
    .update(matches)
    .set({ lastEventSequence: sql`${matches.lastEventSequence} + 1`, updatedAt: new Date() })
    .where(eq(matches.id, params.matchUuid))
    .returning({ sequence: matches.lastEventSequence });

  const nowIso = new Date().toISOString();
  const [event] = await tx
    .insert(matchEvents)
    .values({
      matchId: params.matchUuid,
      cycleId: params.cycleId,
      sequence: seqRow.sequence,
      eventType: params.eventType,
      aggregateType: 'demo_session',
      aggregateId: params.sessionId,
      payload: {
        sessionId: params.sessionId,
        shortRef: `D-${params.sessionNumber}`,
        sessionNumber: params.sessionNumber,
        demoSlot: params.demoSlot,
        matchId: params.matchUuid,
        publicMatchId: params.publicMatchId,
        cycleId: params.cycleId,
        status: params.status,
        failureReason: params.failureReason ?? null,
        seq: Number(seqRow.sequence),
        timestamp: nowIso,
      },
    })
    .returning({ id: matchEvents.id });

  await tx.insert(outboxEvents).values({
    eventId: event.id,
    processingStatus: 'pending',
    attemptCount: 0,
    maxAttempts: 20,
  });

  return { eventId: event.id, sequence: Number(seqRow.sequence) };
}
