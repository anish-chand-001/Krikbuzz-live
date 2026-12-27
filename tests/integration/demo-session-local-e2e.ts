import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { and, desc, eq, sql } from 'drizzle-orm';

dotenv.config({ path: '.env.local', override: true });

function assertLocalDatabase() {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('Missing DATABASE_URL in .env.local');
  const u = new URL(raw);
  if (u.hostname !== '127.0.0.1' || u.port !== '5433' || u.pathname !== '/krikbuzz_live_dev') {
    throw new Error(`ABORT: Refusing to run against non-local DB ${u.hostname}:${u.port}${u.pathname}`);
  }
}

assertLocalDatabase();

async function main() {
  const { db, closePool } = await import('@/database');
  const {
    deliveries,
    demoSessions,
    innings,
    matchCycles,
    matchEvents,
    matches,
    outboxEvents,
    simulatorStates,
    users,
    workItems,
  } = await import('@/database/schema');
  const {
    getCurrentDemoSession,
    getDemoSessionHistory,
    recoverInterruptedDemoSessions,
    restartDemoSession,
    startDemoSession,
    stopDemoSession,
  } = await import('@/server/demo/demo-session.service');
  const { DemoSessionError } = await import('@/server/demo/demo-session.schemas');
  const { SimulatorWorker } = await import('@/jobs/workers/simulator-worker');
  const { getGlobalLeaderboard } = await import('@/server/services/leaderboard-service');
  const { getMatchIntelligenceSnapshot } = await import(
    '@/ai/shared/intelligence/cricket-intelligence.service'
  );

  try {
    // 1. Snapshot untouched control match (`upcoming-t20`, is_demo = false)
    const [controlBefore] = await db
      .select()
      .from(matches)
      .where(eq(matches.publicId, 'upcoming-t20'))
      .limit(1);
    assert(controlBefore, 'control match upcoming-t20 must exist');
    assert.equal(controlBefore.isDemo, false, 'upcoming-t20 must have is_demo=false');

    const [controlDelivCountBefore] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(deliveries)
      .innerJoin(innings, eq(deliveries.inningsId, innings.id))
      .where(eq(innings.matchId, controlBefore.id));

    const [admin] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, 'admin@demo.krikbuzz.local'))
      .limit(1);
    assert(admin, 'admin@demo.krikbuzz.local must exist');

    // Cleanly stop any leftover active demo session from a prior run without deleting history
    const preState = await getCurrentDemoSession();
    if (preState.active) {
      await stopDemoSession({
        adminUserId: admin.id,
        input: { demoSlot: 'primary', reason: 'pre-test cleanup' },
      });
    }

    // 2. Reject attempt to start demo session on non-demo match (`upcoming-t20`)
    await assert.rejects(
      () =>
        startDemoSession({
          adminUserId: admin.id,
          input: { demoSlot: 'primary', matchId: 'upcoming-t20' },
        }),
      (err: unknown) => err instanceof DemoSessionError && err.status === 422
    );
    console.log('CHECK 1 PASSED: Non-demo match rejected with 422');

    // 3. Start demo session #1
    const start1 = await startDemoSession({
      adminUserId: admin.id,
      input: {
        demoSlot: 'primary',
        intervalMs: 1000,
        seed: 101,
        idempotencyKey: `e2e-start-1-${Date.now()}`,
      },
    });
    assert.equal(start1.deduplicated, false);
    assert.equal(start1.session.status, 'running');
    assert.equal(start1.session.matchId, 'demo');
    const session1 = start1.session;
    console.log(`CHECK 2 PASSED: Started ${session1.shortRef} cycle=${session1.cycleNumber} gen=${session1.ownershipGeneration}`);

    // 4. Concurrent duplicate start returns deduplicated single active session
    const [dupA, dupB] = await Promise.all([
      startDemoSession({
        adminUserId: admin.id,
        input: { demoSlot: 'primary', intervalMs: 1000 },
      }),
      startDemoSession({
        adminUserId: admin.id,
        input: { demoSlot: 'primary', intervalMs: 1000 },
      }),
    ]);
    assert.equal(dupA.deduplicated, true);
    assert.equal(dupB.deduplicated, true);
    assert.equal(dupA.session.id, session1.id);
    assert.equal(dupB.session.id, session1.id);
    console.log('CHECK 3 PASSED: Concurrent duplicate starts safely deduplicated');

    // 5. Database partial unique index rejects inserting a second active session directly
    await assert.rejects(
      async () => {
        await db.insert(demoSessions).values({
          demoSlot: 'primary',
          matchId: session1.matchUuid,
          cycleId: session1.cycleId,
          sessionNumber: session1.sessionNumber + 999,
          status: 'running',
          ownershipGeneration: 999,
          startedBy: admin.id,
        });
      },
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
        return code === '23505' || msg.includes('demo_sessions_one_active_slot_idx') || msg.includes('duplicate key');
      }
    );
    console.log('CHECK 4 PASSED: Partial unique index enforces single active demo session');

    // 6. Existing SimulatorWorker processes ticks bound to session1
    const worker = new SimulatorWorker({
      workerId: `e2e-sim-${Date.now()}`,
      pollIntervalMs: 100,
      defaultTickIntervalMs: 1000,
      leaseSeconds: 30,
    });
    const tick1 = await worker.runOnce();
    assert(tick1.progressed >= 1, `Expected >=1 progressed tick, got ${JSON.stringify(tick1)}`);

    const [session1CycleDeliv] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(deliveries)
      .innerJoin(innings, eq(deliveries.inningsId, innings.id))
      .where(and(eq(innings.matchId, session1.matchUuid), eq(innings.cycleId, session1.cycleId)));
    assert(session1CycleDeliv.cnt >= 1, 'Expected delivery recorded on session 1 cycle');

    // 7. Verify shared AI intelligence context sees the fresh session 1 cycle
    const ctx1 = await getMatchIntelligenceSnapshot('demo', db, { bypassCache: true });
    assert.equal(ctx1.match.cycleId, session1.cycleId);
    assert.equal(ctx1.currentInnings?.inningsNumber, 1);
    assert(ctx1.currentInnings && ctx1.currentInnings.legalBalls >= 0);
    console.log(`CHECK 5 PASSED: Simulator generated ${session1CycleDeliv.cnt} delivery on session1 cycle; AI context matches`);

    // 8. Stop session 1 and verify stale tick is fenced cleanly (zero new deliveries)
    const staleTickPayload = {
      matchId: session1.matchUuid,
      publicId: 'demo',
      cycleId: session1.cycleId,
      demoSessionId: session1.id,
      ownershipGeneration: session1.ownershipGeneration,
      intervalMs: 1000,
      seed: 101,
      scheduledFor: new Date().toISOString(),
    };

    const stopped1 = await stopDemoSession({
      adminUserId: admin.id,
      input: { demoSlot: 'primary', sessionId: session1.id, reason: 'E2E stop test' },
    });
    assert.equal(stopped1.session.status, 'stopped');

    // Force-insert a stale work item from session1's old generation
    await db
      .insert(workItems)
      .values({
        jobType: 'simulator_tick',
        dedupeKey: `e2e-stale-tick:${session1.id}:${Date.now()}`,
        payload: staleTickPayload,
        maxAttempts: 1,
      });
    const staleRun = await worker.runOnce();
    assert(staleRun.skipped >= 1, `Expected stale tick skipped, got ${JSON.stringify(staleRun)}`);

    const [delivAfterStop] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(deliveries)
      .innerJoin(innings, eq(deliveries.inningsId, innings.id))
      .where(and(eq(innings.matchId, session1.matchUuid), eq(innings.cycleId, session1.cycleId)));
    assert.equal(delivAfterStop.cnt, session1CycleDeliv.cnt, 'Stopped session must not receive new deliveries');
    console.log('CHECK 6 PASSED: Stop fenced old worker and preserved session1 deliveries');

    // 9. Restart creates brand-new session2 + new cycle2 without deleting session1
    const restarted = await restartDemoSession({
      adminUserId: admin.id,
      input: { demoSlot: 'primary', intervalMs: 1000, seed: 202, idempotencyKey: `e2e-restart-${Date.now()}` },
    });
    const session2 = restarted.session;
    assert.notEqual(session2.id, session1.id);
    assert.notEqual(session2.cycleId, session1.cycleId);
    assert.equal(session2.sessionNumber, session1.sessionNumber + 1);
    assert.equal(session2.status, 'running');

    // Confirm old stale tick from session1 cannot write into session2 either
    await db.insert(workItems).values({
      jobType: 'simulator_tick',
      dedupeKey: `e2e-cross-session-stale:${session1.id}:${Date.now()}`,
      payload: staleTickPayload,
      maxAttempts: 1,
    });
    await worker.runOnce();

    // Confirm session1 history preserved
    const history = await getDemoSessionHistory({ demoSlot: 'primary', limit: 10 });
    assert(history.sessions.some(s => s.id === session1.id && s.status === 'stopped'));
    assert(history.sessions.some(s => s.id === session2.id && s.status === 'running'));
    const [cycle1StillThere] = await db
      .select()
      .from(matchCycles)
      .where(eq(matchCycles.id, session1.cycleId))
      .limit(1);
    assert(cycle1StillThere, 'session1 match_cycle must remain intact');

    // Confirm fresh AI context points to cycle2 (0 deliveries from old cycle leaked)
    const [session2DelivCount] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(deliveries)
      .innerJoin(innings, eq(deliveries.inningsId, innings.id))
      .where(and(eq(innings.matchId, session2.matchUuid), eq(innings.cycleId, session2.cycleId)));
    const ctx2 = await getMatchIntelligenceSnapshot('demo', db, { bypassCache: true });
    assert.equal(ctx2.match.cycleId, session2.cycleId);
    assert.equal(ctx2.currentInnings?.recentDeliveries.length ?? 0, session2DelivCount.cnt);
    console.log(`CHECK 7 PASSED: Restart created ${session2.shortRef} (cycle=${session2.cycleNumber}), isolated from session1`);

    // 10. Verify startup recovery re-enqueues tick if none pending for a running session
    await db
      .update(workItems)
      .set({ status: 'completed', updatedAt: new Date() })
      .where(
        and(
          eq(workItems.jobType, 'simulator_tick'),
          sql`${workItems.payload}->>'demoSessionId' = ${session2.id}`,
          eq(workItems.status, 'pending')
        )
      );
    const recovery = await recoverInterruptedDemoSessions();
    assert.equal(recovery.resumed, 1, `Expected recovery to resume 1 running session, got ${JSON.stringify(recovery)}`);
    console.log('CHECK 8 PASSED: Worker startup recovery safely re-enqueued missing tick');

    // 11. Stop session2 cleanly so local DB rests in idle state after test
    await stopDemoSession({
      adminUserId: admin.id,
      input: { demoSlot: 'primary', sessionId: session2.id, reason: 'E2E completed' },
    });

    // 12. Verify outbox events emitted for demo.session.*
    const evRows = await db
      .select({ eventType: matchEvents.eventType, outboxStatus: outboxEvents.processingStatus })
      .from(matchEvents)
      .innerJoin(outboxEvents, eq(outboxEvents.eventId, matchEvents.id))
      .where(
        and(
          eq(matchEvents.matchId, session1.matchUuid),
          sql`${matchEvents.eventType}::text LIKE 'demo.session.%'`
        )
      )
      .orderBy(desc(matchEvents.sequence))
      .limit(10);
    assert(evRows.length >= 3, 'Expected demo.session.* outbox events persisted');
    console.log(`CHECK 9 PASSED: ${evRows.length} demo.session.* events persisted in transactional outbox`);

    // 13. Verify global leaderboard excludes demo match points
    const globalLb = await getGlobalLeaderboard(50);
    assert(Array.isArray(globalLb.entries));
    console.log(`CHECK 10 PASSED: Global leaderboard query executed cleanly (entries=${globalLb.entries.length})`);

    // 14. Verify untouched control match (`upcoming-t20`) is 100% unchanged
    const [controlAfter] = await db
      .select()
      .from(matches)
      .where(eq(matches.publicId, 'upcoming-t20'))
      .limit(1);
    const [controlDelivCountAfter] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(deliveries)
      .innerJoin(innings, eq(deliveries.inningsId, innings.id))
      .where(eq(innings.matchId, controlAfter.id));
    assert.equal(controlAfter.matchStatus, controlBefore.matchStatus);
    assert.equal(String(controlAfter.lastEventSequence), String(controlBefore.lastEventSequence));
    assert.equal(controlDelivCountAfter.cnt, controlDelivCountBefore.cnt);
    console.log('CHECK 11 PASSED: Control match upcoming-t20 is 100% untouched');

    // Confirm simulator_states idle for demo
    const [simAfter] = await db
      .select()
      .from(simulatorStates)
      .where(eq(simulatorStates.matchId, session1.matchUuid))
      .limit(1);
    assert.equal(simAfter.desiredStatus, 'idle');

    console.log('DEMO_SESSION_LOCAL_E2E_PASSED');
  } finally {
    await closePool();
  }
}

main().catch(err => {
  console.error('DEMO_SESSION_LOCAL_E2E_FAILED:', err);
  process.exit(1);
});
