import '@/lib/load-env';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import WebSocket from 'ws';
import { closePool, db, getPool } from '@/database';
import {
  aiCommentary,
  aiUsageRecords,
  commentaryBatchCursors,
  commentaryLifecycleCursor,
  deliveries,
  deliveryWickets,
  innings,
  matchEvents,
  matches,
  players,
  userRoles,
  users,
  workItems,
} from '@/database/schema';
import { claimWorkItems } from '@/database/repositories/work-item.repo';
import { AiExecutionError } from '@/ai/core/ai.errors';
import type { AiGenerationResult } from '@/ai/core/ai.types';
import { AiCommentaryWorker, type AiCommentaryWorkerOptions } from '@/jobs/workers/ai-commentary.worker';
import { OutboxDispatcher } from '@/realtime/publishers/outbox-dispatcher';
import { createRealtimeServer } from '@/realtime/server/ws-server';
import { signAuthToken } from '@/server/auth/jwt';
import { recordDelivery, type RecordDeliveryInput } from '@/server/services/delivery-service';

function assertLocalDatabase(): void {
  const raw = process.env.DATABASE_URL ?? '';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Integration stopped: DATABASE_URL is invalid.');
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (
    process.env.ALLOW_DEV_DB_TESTS !== 'true' ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.port !== '5433' ||
    database !== 'krikbuzz_live_dev'
  ) {
    throw new Error('Integration stopped: database is not the confirmed local krikbuzz_live_dev target.');
  }
  if (/eu-central-1|tmew/i.test(raw)) {
    throw new Error('Integration stopped: production database marker detected.');
  }

  const directRaw = process.env.DIRECT_DATABASE_URL;
  if (directRaw) {
    const direct = new URL(directRaw);
    if (
      direct.hostname !== '127.0.0.1' ||
      direct.port !== '5433' ||
      decodeURIComponent(direct.pathname.replace(/^\//, '')) !== 'krikbuzz_live_dev'
    ) {
      throw new Error('Integration stopped: migration URL is not the confirmed local dev target.');
    }
  }
}

function waitForOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('fan_client_connect_timeout')), 5_000);
    socket.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function waitForCommentary(socket: WebSocket, deliveryId: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('commentary_fanout_timeout'));
    }, 15_000);
    const onMessage = (raw: WebSocket.RawData) => {
      let value: unknown;
      try {
        value = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!value || typeof value !== 'object') return;
      const event = value as Record<string, unknown>;
      if (event.type !== 'commentary.v1' || event.deliveryId !== deliveryId) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(event);
    };
    socket.on('message', onMessage);
  });
}

function waitForNextCommentary(socket: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('worker_start_commentary_timeout'));
    }, 15_000);
    const onMessage = (raw: WebSocket.RawData) => {
      let value: unknown;
      try { value = JSON.parse(raw.toString()); } catch { return; }
      if (!value || typeof value !== 'object') return;
      const event = value as Record<string, unknown>;
      if (event.type !== 'commentary.v1') return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(event);
    };
    socket.on('message', onMessage);
  });
}

async function claimAndProcess(
  dedupeKey: string,
  workerId: string,
  jobType: 'commentary_evaluate' | 'ai_commentary_batch',
  execute?: AiCommentaryWorkerOptions['execute']
) {
  const claimed = await claimWorkItems(workerId, {
    jobTypes: [jobType],
    dedupeKey,
    batchSize: 1,
    leaseSeconds: 45,
  });
  if (!claimed[0]) throw new Error('expected_commentary_job_not_claimable');
  const worker = new AiCommentaryWorker({ workerId, execute, batchSize: 4 });
  return { item: claimed[0], result: await worker.processWorkItem(claimed[0]) };
}

const fixtureExecute = async (): Promise<AiGenerationResult> => ({
  text: JSON.stringify({
    commentary: 'A steady passage keeps the innings moving.',
    headline: 'Steady progress',
    category: 'general',
    tone: 'neutral',
    importance: 'normal',
    language: 'en',
    highlights: [],
  }),
  provider: 'test',
  model: 'commentary-fixture',
  accountLabel: 'local-test',
  latencyMs: 1,
  providerRequestId: 'local-commentary-fixture',
  usage: { promptTokens: 10, completionTokens: 8, totalTokens: 18 },
});

async function main() {
  assertLocalDatabase();
  const identity = await getPool().query('SELECT current_database() AS database, inet_server_port() AS port');
  if (identity.rows[0]?.database !== 'krikbuzz_live_dev' || Number(identity.rows[0]?.port) !== 5432) {
    throw new Error('Integration stopped: PostgreSQL server identity did not match local Docker.');
  }

  const [match] = await db
    .select({ id: matches.id, publicId: matches.publicId, cycleId: matches.currentCycleId })
    .from(matches)
    .where(eq(matches.publicId, 'upcoming-t20'))
    .limit(1);
  if (!match?.cycleId) throw new Error('Local upcoming-t20 fixture is missing its cycle.');

  const [initialInnings] = await db
    .select({ id: innings.id, battingTeamId: innings.battingTeamId, bowlingTeamId: innings.bowlingTeamId })
    .from(innings)
    .where(and(eq(innings.matchId, match.id), eq(innings.cycleId, match.cycleId)))
    .orderBy(asc(innings.inningsNumber))
    .limit(1);
  if (!initialInnings) throw new Error('Local upcoming-t20 fixture is missing its innings.');

  const roleRows = await db
    .select({ id: users.id, role: userRoles.role, email: users.normalizedEmail })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(eq(userRoles.role, 'fan'));
  const fan1 = roleRows.find(row => row.email === 'fan1@demo.krikbuzz.local');
  const fan2 = roleRows.find(row => row.email === 'fan2@demo.krikbuzz.local');
  if (!fan1 || !fan2) {
    throw new Error('Local integration requires the guarded dev-bootstrap fan accounts.');
  }

  // Start this controlled run at the current persisted tail. Old per-delivery jobs are never replayed.
  const [latestDeliveryEvent] = await db.select({ sequence: matchEvents.sequence }).from(matchEvents)
    .innerJoin(deliveries, eq(matchEvents.aggregateId, deliveries.id))
    .where(and(eq(matchEvents.matchId, match.id), eq(matchEvents.eventType, 'delivery.recorded'), eq(deliveries.inningsId, initialInnings.id)))
    .orderBy(desc(matchEvents.sequence)).limit(1);
  await db.insert(commentaryBatchCursors).values({
    inningsId: initialInnings.id,
    matchId: match.id,
    cycleId: match.cycleId,
    processedThroughSequence: Number(latestDeliveryEvent?.sequence ?? 0),
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: commentaryBatchCursors.inningsId,
    set: { processedThroughSequence: Number(latestDeliveryEvent?.sequence ?? 0), updatedAt: new Date() },
  });

  const [batter, nonStriker] = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.teamId, initialInnings.battingTeamId))
    .orderBy(asc(players.id))
    .limit(2);
  const candidateBowlers = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.teamId, initialInnings.bowlingTeamId))
    .orderBy(asc(players.id));
  let bowler: { id: string } | undefined;
  for (const candidate of candidateBowlers) {
    const recentBowlerDeliveries = await db.select({ bowlerCredited: deliveryWickets.bowlerCredited })
      .from(deliveries).leftJoin(deliveryWickets, eq(deliveryWickets.deliveryId, deliveries.id))
      .where(and(eq(deliveries.inningsId, initialInnings.id), eq(deliveries.bowlerId, candidate.id)))
      .orderBy(desc(deliveries.deliveryOrder)).limit(2);
    if (recentBowlerDeliveries.length < 2 || !recentBowlerDeliveries.every(row => row.bowlerCredited === true)) {
      bowler = candidate;
      break;
    }
  }
  if (!batter || !nonStriker || !bowler) throw new Error('Local demo roster is incomplete.');

  const makeDelivery = async (runsBatter: number, label: string, wicket = false) => {
    const [state] = await db
      .select({ legalBalls: innings.legalBalls })
      .from(innings)
      .where(eq(innings.id, initialInnings.id))
      .limit(1);
    if (!state) throw new Error('Local integration innings disappeared.');
    const legalBalls = Number(state.legalBalls);
    const overNumber = Math.floor(legalBalls / 6) + 1;
    const [orderRow] = await db
      .select({ nextOrder: sql<number>`coalesce(max(${deliveries.deliveryOrder}), 0) + 1` })
      .from(deliveries)
      .where(eq(deliveries.inningsId, initialInnings.id));
    const [attemptRow] = await db
      .select({ count: sql<number>`count(*)` })
      .from(deliveries)
      .where(and(eq(deliveries.inningsId, initialInnings.id), eq(deliveries.overNumber, overNumber)));
    const key = `ai-commentary-local-e2e:${label}:${Date.now()}`;
    const input: RecordDeliveryInput = {
      matchId: match.id,
      cycleId: match.cycleId!,
      inningsId: initialInnings.id,
      deliveryOrder: Number(orderRow.nextOrder),
      overNumber,
      deliveryNumber: Number(attemptRow.count) + 1,
      legalBallInOver: legalBalls % 6 + 1,
      batterId: batter.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      runsBatter,
      extras: {},
      isLegal: true,
      isFreeHit: false,
      idempotencyKey: key,
      ...(wicket ? { wicket: { dismissedPlayerId: batter.id, dismissalType: 'bowled' as const } } : {}),
    };
    const result = await recordDelivery(input);
    return { result, input, key, dedupeKey: `commentary_evaluate:${result.deliveryId}:v1` };
  };

  const [realtimeMatch] = await db
    .select({ sequence: matches.lastEventSequence })
    .from(matches)
    .where(eq(matches.id, match.id))
    .limit(1);
  const replaySince = Number(realtimeMatch.sequence);
  const rt = createRealtimeServer({ port: 0 });
  const boundPort = await rt.listen();
  const token1 = signAuthToken({ userId: fan1.id, role: 'fan' });
  const token2 = signAuthToken({ userId: fan2.id, role: 'fan' });
  const ws1 = new WebSocket(
    `ws://127.0.0.1:${boundPort}/ws?matchId=${match.publicId}&since=${replaySince}`,
    ['krikbuzz.v1', `bearer.${token1}`]
  );
  const ws2 = new WebSocket(
    `ws://127.0.0.1:${boundPort}/ws?matchId=${match.publicId}&since=${replaySince}`,
    ['krikbuzz.v1', `bearer.${token2}`]
  );
  const dispatcher = new OutboxDispatcher(rt.hub, {
    workerId: `ai-commentary-e2e-${process.pid}`,
    pollIntervalMs: 100,
    batchSize: 50,
  });

  try {
    await Promise.all([waitForOpen(ws1), waitForOpen(ws2)]);
    dispatcher.start();
    const workerId = `ai-commentary-e2e-${process.pid}`;
    const batchDeliveries = [] as Awaited<ReturnType<typeof makeDelivery>>[];
    for (const [index, runs] of [0, 0, 0, 0].entries()) {
      const committed = await makeDelivery(runs, `normal-${index + 1}`);
      if (committed.result.deduplicated || !committed.result.eventId) throw new Error('Delivery was not committed as a new event.');
      batchDeliveries.push(committed);
      const [queued] = await db.select({ status: workItems.status }).from(workItems)
        .where(eq(workItems.dedupeKey, committed.dedupeKey)).limit(1);
      if (queued?.status !== 'pending') throw new Error('Committed delivery did not enqueue a pending batch evaluator.');
      const evaluated = await claimAndProcess(committed.dedupeKey, workerId, 'commentary_evaluate', undefined);
      if (index < 3 && evaluated.result !== 'duplicate') throw new Error('A normal batch ran before four deliveries.');
      if (index === 3 && evaluated.result !== 'completed') throw new Error('Four deliveries did not create one batch.');
    }
    const firstSequence = batchDeliveries[0].result.sequence;
    const fourthSequence = batchDeliveries[3].result.sequence;
    const batchKey = `ai_commentary:${match.id}:${initialInnings.id}:${firstSequence}-${fourthSequence}:v1`;
    const [queuedBatch] = await db.select({ status: workItems.status }).from(workItems)
      .where(eq(workItems.dedupeKey, batchKey)).limit(1);
    if (queuedBatch?.status !== 'pending') throw new Error('The four-delivery range was not queued exactly once.');
    const fan1Event = waitForCommentary(ws1, batchDeliveries[3].result.deliveryId);
    const fan2Event = waitForCommentary(ws2, batchDeliveries[3].result.deliveryId);
    const processed = await claimAndProcess(batchKey, workerId, 'ai_commentary_batch', fixtureExecute);
    if (processed.result !== 'completed') throw new Error(`Expected completed batch, got ${processed.result}.`);
    const duplicateBatchClaim = await claimWorkItems(workerId, { jobTypes: ['ai_commentary_batch'], dedupeKey: batchKey, batchSize: 1 });
    if (duplicateBatchClaim.length) throw new Error('Completed batch was claimable a second time.');
    const fanMessages = await Promise.all([fan1Event, fan2Event]);
    if (fanMessages.some(event => event.type !== 'commentary.v1' || event.deliveryId !== batchDeliveries[3].result.deliveryId)) {
      throw new Error('Commentary did not arrive independently at both authenticated fan clients.');
    }

    const [persisted] = await db
      .select()
      .from(aiCommentary)
      .where(and(eq(aiCommentary.inningsId, initialInnings.id), eq(aiCommentary.batchStartSequence, firstSequence), eq(aiCommentary.batchEndSequence, fourthSequence)))
      .limit(1);
    if (!persisted || persisted.generationStatus !== 'completed') {
      throw new Error('Commentary persistence verification failed.');
    }
    const [usageRecord] = await db
      .select()
      .from(aiUsageRecords)
      .where(and(eq(aiUsageRecords.matchId, match.id), eq(aiUsageRecords.featureType, 'commentary'), eq(aiUsageRecords.batchStartSequence, firstSequence), eq(aiUsageRecords.batchEndSequence, fourthSequence)))
      .orderBy(desc(aiUsageRecords.createdAt))
      .limit(1);
    if (!usageRecord || usageRecord.requestStatus !== 'completed' || usageRecord.requestCount !== 1 || usageRecord.deliveryCount !== 4) {
      throw new Error('Commentary usage record was not persisted.');
    }
    if (fanMessages[0].commentary !== fanMessages[1].commentary) {
      throw new Error('Fan clients received different commentary payloads.');
    }

    const replayDelivery = await recordDelivery(batchDeliveries[3].input);
    if (
      !replayDelivery.deduplicated ||
      replayDelivery.deliveryId !== batchDeliveries[3].result.deliveryId ||
      replayDelivery.sequence !== batchDeliveries[3].result.sequence
    ) {
      throw new Error('Duplicate delivery was not deduplicated.');
    }

    const wicketDelivery = await makeDelivery(0, 'priority-wicket', true);
    const wicketFan1 = waitForCommentary(ws1, wicketDelivery.result.deliveryId);
    const wicketFan2 = waitForCommentary(ws2, wicketDelivery.result.deliveryId);
    const wicketEvaluator = await claimAndProcess(wicketDelivery.dedupeKey, workerId, 'commentary_evaluate', undefined);
    if (wicketEvaluator.result !== 'completed') throw new Error('Wicket did not bypass the normal delivery threshold.');
    const wicketStart = wicketDelivery.result.sequence;
    const wicketKey = `ai_commentary:${match.id}:${initialInnings.id}:${wicketStart}-${wicketStart}:v1`;
    const wicketBatch = await claimAndProcess(wicketKey, workerId, 'ai_commentary_batch', fixtureExecute);
    if (wicketBatch.result !== 'completed') throw new Error('Priority wicket commentary did not complete.');
    const wicketMessages = await Promise.all([wicketFan1, wicketFan2]);
    if (wicketMessages.some(event => event.trigger !== 'wicket')) throw new Error('Wicket priority metadata was not broadcast.');
    const [wicketCommentary] = await db.select().from(aiCommentary)
      .where(and(eq(aiCommentary.inningsId, initialInnings.id), eq(aiCommentary.batchStartSequence, wicketStart), eq(aiCommentary.batchEndSequence, wicketStart))).limit(1);
    const [wicketUsage] = await db.select().from(aiUsageRecords)
      .where(and(eq(aiUsageRecords.matchId, match.id), eq(aiUsageRecords.batchStartSequence, wicketStart), eq(aiUsageRecords.batchEndSequence, wicketStart))).limit(1);
    if (!wicketCommentary || wicketUsage?.requestCount !== 1 || wicketUsage.deliveryCount !== 1) {
      throw new Error('Wicket priority commentary or usage record was not persisted once.');
    }

    // A controlled provider outage verifies durable retry without another provider call.
    const failureDelivery = await makeDelivery(0, 'retry-check', true);
    const failureEvaluator = await claimAndProcess(failureDelivery.dedupeKey, `ai-commentary-failure-${process.pid}`, 'commentary_evaluate', undefined);
    if (failureEvaluator.result !== 'completed') throw new Error('Failure-test wicket did not enqueue a batch.');
    const failureWorkerId = `ai-commentary-failure-${process.pid}`;
    const failureKey = `ai_commentary:${match.id}:${initialInnings.id}:${failureDelivery.result.sequence}-${failureDelivery.result.sequence}:v1`;
    const failureClaim = await claimWorkItems(failureWorkerId, {
      jobTypes: ['ai_commentary_batch'],
      dedupeKey: failureKey,
      batchSize: 1,
      leaseSeconds: 45,
    });
    if (!failureClaim[0]) throw new Error('Provider-failure test job was not claimable.');
    const failingWorker = new AiCommentaryWorker({
      workerId: failureWorkerId,
      execute: async () => {
        throw new AiExecutionError('unavailable', 'controlled provider failure', true);
      },
    });
    const failed = await failingWorker.processWorkItem(failureClaim[0]);
    const [retryRow] = await db
      .select({ status: workItems.status })
      .from(workItems)
      .where(eq(workItems.dedupeKey, failureKey))
      .limit(1);
    const [noCommentary] = await db
      .select({ id: aiCommentary.id })
      .from(aiCommentary)
      .where(and(eq(aiCommentary.inningsId, initialInnings.id), eq(aiCommentary.batchStartSequence, failureDelivery.result.sequence), eq(aiCommentary.batchEndSequence, failureDelivery.result.sequence)))
      .limit(1);
    if (failed !== 'failed' || retryRow?.status !== 'pending' || noCommentary) {
      throw new Error('Provider failure did not preserve the committed delivery and schedule retry.');
    }

    const [cursorBeforeWorkerStart] = await db.select().from(commentaryLifecycleCursor)
      .where(eq(commentaryLifecycleCursor.id, 'global')).limit(1);
    const workerStarted = new AiCommentaryWorker({
      workerId: `ai-commentary-start-e2e-${process.pid}`,
      execute: fixtureExecute,
      pollIntervalMs: 60_000,
    });
    const startedFan1 = waitForNextCommentary(ws1);
    const startedFan2 = waitForNextCommentary(ws2);
    workerStarted.start();
    let startedMessages: Record<string, unknown>[];
    try {
      startedMessages = await Promise.all([startedFan1, startedFan2]);
    } finally {
      await workerStarted.stop();
    }
    const [cursorAfterWorkerStart] = await db.select().from(commentaryLifecycleCursor)
      .where(eq(commentaryLifecycleCursor.id, 'global')).limit(1);
    const [workerStartedCommentary] = await db.select().from(aiCommentary)
      .where(and(
        eq(aiCommentary.deliveryId, String(startedMessages[0].deliveryId)),
        eq(aiCommentary.batchStartSequence, Number(startedMessages[0].batchStartSequence)),
        eq(aiCommentary.batchEndSequence, Number(startedMessages[0].batchEndSequence))
      )).limit(1);
    if (!workerStartedCommentary || workerStartedCommentary.provider !== 'test' ||
        startedMessages[0].id !== startedMessages[1].id || startedMessages[0].commentary !== startedMessages[1].commentary ||
        !cursorBeforeWorkerStart || !cursorAfterWorkerStart || cursorAfterWorkerStart.scannedThrough <= cursorBeforeWorkerStart.scannedThrough) {
      throw new Error('Started mocked commentary worker did not advance polling, persist commentary, and fan out identically.');
    }

    process.stdout.write(
      JSON.stringify({
        result: 'passed',
        database: 'krikbuzz_live_dev',
        matchId: match.publicId,
        batchStartSequence: persisted.batchStartSequence,
        batchEndSequence: persisted.batchEndSequence,
        deliveryCount: usageRecord.deliveryCount,
        commentaryEventSequence: fanMessages[0].eventSequence,
        commentaryId: persisted.id,
        wicketCommentaryId: wicketCommentary.id,
        externalProviderRequests: 0,
        deterministicProviderFixture: true,
        provider: persisted.provider,
        model: persisted.model,
        accountLabel: persisted.accountLabel,
        latencyMs: persisted.generationLatencyMs,
        inputTokens: persisted.inputTokens,
        outputTokens: persisted.outputTokens,
        authenticatedFans: 2,
        duplicateDeliverySkipped: true,
        providerFailureRetryScheduled: true,
        mockedWorkerStarted: true,
        lifecycleCursorAdvanced: true,
        workerStartedBatchProvider: workerStartedCommentary.provider,
        workerStartedFanoutCount: 2,
        commentary: persisted.commentaryText,
      }) + '\n'
    );
  } finally {
    ws1.close();
    ws2.close();
    await dispatcher.stop();
    await rt.close();
    await closePool();
  }
}

main().catch(async error => {
  process.stderr.write(
    `Local commentary integration failed: ${error instanceof Error ? error.message : 'unknown'}\n`
  );
  await closePool();
  process.exitCode = 1;
});
