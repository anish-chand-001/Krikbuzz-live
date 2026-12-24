import '@/lib/load-env';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { closePool, db, getPool, withTransaction, type DbTx } from '@/database';
import { commentaryLifecycleCursor, matchEvents, matches, workItems } from '@/database/schema';
import {
  scanCommentaryLifecycleTransitions,
  type CommentaryLifecycleTxRunner,
} from '@/jobs/workers/commentary-lifecycle-poll';

function assertLocalDatabase(): void {
  const raw = process.env.DATABASE_URL ?? '';
  const url = new URL(raw);
  if (url.hostname !== '127.0.0.1' || url.port !== '5433' || url.pathname !== '/krikbuzz_live_dev') {
    throw new Error('Lifecycle polling test refuses a non-local database.');
  }
  const directRaw = process.env.DIRECT_DATABASE_URL;
  if (directRaw) {
    const direct = new URL(directRaw);
    if (direct.hostname !== '127.0.0.1' || direct.port !== '5433' || direct.pathname !== '/krikbuzz_live_dev') {
      throw new Error('Lifecycle polling test refuses a non-local direct database.');
    }
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const rollbackMarker = new Error('ROLLBACK_LIFECYCLE_POLL_FIXTURES');

async function main() {
  assertLocalDatabase();
  const identity = await getPool().query('select current_database() as database, inet_server_port() as port');
  assert(identity.rows[0]?.database === 'krikbuzz_live_dev' && Number(identity.rows[0]?.port) === 5432,
    'Lifecycle polling test requires the local Docker PostgreSQL server.');
  const [match] = await db.select({ id: matches.id, cycleId: matches.currentCycleId })
    .from(matches).where(eq(matches.publicId, 'demo')).limit(1);
  assert(match?.cycleId, 'Completed local demo match with cycle is required.');
  const [existingLifecycleEvent] = await db.select({ id: matchEvents.id, createdAt: matchEvents.createdAt })
    .from(matchEvents).where(and(eq(matchEvents.matchId, match.id), eq(matchEvents.eventType, 'match.completed')))
    .orderBy(desc(matchEvents.sequence)).limit(1);
  assert(existingLifecycleEvent, 'A committed local match.completed event is required.');

  const wall = Date.now();
  const cursorAt = new Date(wall - 60_000);
  const firstScanEnd = new Date(wall - 50_000);
  const lowerBoundary = new Date(cursorAt.getTime() - 5_000);
  const eventTimes = [
    new Date(lowerBoundary.getTime() - 1),
    lowerBoundary,
    firstScanEnd,
    new Date(firstScanEnd.getTime() + 10_000),
  ];
  const eventIds: string[] = [];
  let firstScanCount = 0;
  let secondScanCount = 0;
  let firstQueued = 0;
  let repeatedQueued = 0;
  let emptyScanCount = -1;
  let existingEventDiscovered = false;

  try {
    await withTransaction(async tx => {
      const [lastEvent] = await tx.select({ sequence: matchEvents.sequence }).from(matchEvents)
        .where(eq(matchEvents.matchId, match.id)).orderBy(desc(matchEvents.sequence)).limit(1);
      const baseSequence = Number(lastEvent?.sequence ?? 0);
      const inserted = await tx.insert(matchEvents).values(eventTimes.map((createdAt, index) => ({
        matchId: match.id,
        cycleId: match.cycleId!,
        sequence: baseSequence + index + 1,
        eventType: index === 1 ? 'innings.started' as const : 'match.completed' as const,
        aggregateType: 'lifecycle_poll_regression',
        aggregateId: randomUUID(),
        payload: index === 1 ? { inningsNumber: 1 } : { fixture: 'timestamp-boundary' },
        createdAt,
      }))).returning({ id: matchEvents.id });
      eventIds.push(...inserted.map(event => event.id));

      const transactionRunner: CommentaryLifecycleTxRunner = <T>(fn: (connection: DbTx) => Promise<T>) => fn(tx);
      const existingCursor = new Date(existingLifecycleEvent.createdAt.getTime() - 1_000);
      const existingScanEnd = new Date(existingLifecycleEvent.createdAt.getTime() + 1_000);
      await tx.insert(commentaryLifecycleCursor).values({ id: 'global', scannedThrough: cursorAt })
        .onConflictDoUpdate({ target: commentaryLifecycleCursor.id, set: { scannedThrough: cursorAt } });
      await tx.update(commentaryLifecycleCursor).set({ scannedThrough: existingCursor })
        .where(eq(commentaryLifecycleCursor.id, 'global'));
      const existingPoll = await scanCommentaryLifecycleTransitions(transactionRunner, () => existingScanEnd);
      existingEventDiscovered = existingPoll.scannedEventIds.includes(existingLifecycleEvent.id);
      assert(existingEventDiscovered, 'Poll did not discover the committed local lifecycle event.');
      const [existingCursorAfterScan] = await tx.select().from(commentaryLifecycleCursor)
        .where(eq(commentaryLifecycleCursor.id, 'global')).limit(1);
      assert(existingCursorAfterScan?.scannedThrough.getTime() === existingScanEnd.getTime(),
        'Poll did not advance beyond the discovered committed event.');

      await tx.update(commentaryLifecycleCursor).set({ scannedThrough: cursorAt })
        .where(eq(commentaryLifecycleCursor.id, 'global'));
      const first = await scanCommentaryLifecycleTransitions(transactionRunner, () => firstScanEnd);
      firstScanCount = first.scannedEventIds.length;
      firstQueued = first.queuedCount;
      assert(firstQueued >= 1, 'Eligible match-completed event was not queued.');
      assert(first.cursorBefore.getTime() === cursorAt.getTime(), 'Poll did not use the locked cursor.');
      assert(first.scanEnd.getTime() === firstScanEnd.getTime(), 'Poll upper bound differs from its cursor advancement.');
      for (const included of [eventIds[1], eventIds[2]]) {
        assert(first.scannedEventIds.includes(included), 'Inclusive lower/upper boundary event was missed.');
      }
      for (const excluded of [eventIds[0], eventIds[3]]) {
        assert(!first.scannedEventIds.includes(excluded), 'Event outside the inclusive polling window was included.');
      }

      const [advancedCursor] = await tx.select().from(commentaryLifecycleCursor)
        .where(eq(commentaryLifecycleCursor.id, 'global')).limit(1);
      assert(advancedCursor?.scannedThrough.getTime() === firstScanEnd.getTime(), 'Lifecycle cursor did not advance to scanEnd.');

      const secondScanEnd = new Date(firstScanEnd.getTime() + 1_000);
      const second = await scanCommentaryLifecycleTransitions(transactionRunner, () => secondScanEnd);
      secondScanCount = second.scannedEventIds.length;
      repeatedQueued = second.queuedCount;
      assert(second.scannedEventIds.includes(eventIds[2]), 'Overlapping repeat poll did not rediscover the boundary event.');
      assert(!second.scannedEventIds.includes(eventIds[1]), 'Repeat poll widened the five-second overlap.');

      const dedupeKey = `commentary_transition_event:${eventIds[2]}`;
      const duplicateJobs = await tx.select({ id: workItems.id }).from(workItems).where(eq(workItems.dedupeKey, dedupeKey));
      assert(duplicateJobs.length === 1, 'Repeated polling created more than one transition work item.');
      assert(repeatedQueued === 0, 'Repeated polling reported a duplicate transition as newly queued.');

      const futureCursor = new Date('2099-01-01T00:00:00.000Z');
      const emptyEnd = new Date('2099-01-01T00:00:10.000Z');
      await tx.update(commentaryLifecycleCursor).set({ scannedThrough: futureCursor })
        .where(eq(commentaryLifecycleCursor.id, 'global'));
      const empty = await scanCommentaryLifecycleTransitions(transactionRunner, () => emptyEnd);
      emptyScanCount = empty.scannedEventIds.length;
      assert(emptyScanCount === 0, 'Empty lifecycle window returned events.');
      const [emptyCursor] = await tx.select().from(commentaryLifecycleCursor)
        .where(eq(commentaryLifecycleCursor.id, 'global')).limit(1);
      assert(emptyCursor?.scannedThrough.getTime() === emptyEnd.getTime(), 'Empty poll failed to advance the cursor.');

      throw rollbackMarker;
    });
  } catch (error) {
    if (error !== rollbackMarker) throw error;
  }

  process.stdout.write(JSON.stringify({
    result: 'passed',
    database: 'krikbuzz_live_dev',
    serverPort: 5432,
    existingCommittedLifecycleEventDiscovered: existingEventDiscovered,
    boundaryEventsDiscovered: 2,
    eventsOutsideWindowExcluded: 2,
    firstScanEventCount: firstScanCount,
    repeatedScanEventCount: secondScanCount,
    firstEligibleWorkItemsQueued: firstQueued,
    repeatedWorkItemsQueued: repeatedQueued,
    emptyWindowEventCount: emptyScanCount,
    fixturesRolledBack: true,
  }) + '\n');
}

main().catch(async error => {
  process.stderr.write(`Lifecycle polling regression failed: ${error instanceof Error ? error.message : 'unknown'}\n`);
  await closePool();
  process.exitCode = 1;
}).finally(async () => closePool());
