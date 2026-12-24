import 'dotenv/config';
import assert from 'node:assert/strict';
import { eq, inArray, sql } from 'drizzle-orm';
import { checkDatabaseHealth, closePool, db, getPool, withTransaction } from '../../src/database';
import {
  deliveries,
  deliveryWickets,
  innings,
  matchCycles,
  matchEvents,
  matches,
  matchTeams,
  outboxEvents,
  players,
  simulatorStates,
  teams,
  workItems,
} from '../../src/database/schema';
import {
  DeliveryDomainError,
  recordDelivery,
  recordDeliveryTransaction,
} from '../../src/server/services/delivery-service';
import {
  claimOutboxBatch,
  markOutboxFailed,
  markOutboxPublished,
} from '../../src/database/repositories/outbox.repo';
import {
  claimWorkItems,
  completeWorkItem,
} from '../../src/database/repositories/work-item.repo';
import { replayMatchEvents, ReplayCursorError } from '../../src/database/repositories/replay.repo';

const results: Array<{ id: string; name: string; status: 'PASS' | 'FAIL'; detail: string }> = [];

async function runCase(id: string, name: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ id, name, status: 'PASS', detail });
    console.log(`[PASS] ${id} — ${name}: ${detail}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, status: 'FAIL', detail: msg });
    console.error(`[FAIL] ${id} — ${name}: ${msg}`);
  }
}

async function main() {
  const suffix = Date.now().toString();
  const publicId = `p7-it-${suffix}`;
  let matchId = '';
  let cycleId = '';
  let inningsId = '';
  let teamAId = '';
  let teamBId = '';
  let batterId = '';
  let nonStrikerId = '';
  let bowlerId = '';
  const createdWorkKeys: string[] = [];

  try {
    // IT-01: Pool & health check over runtime URL (6543 transaction pooler)
    await runCase('IT-01', 'Database health check (port 6543 pooler)', async () => {
      const h = await checkDatabaseHealth();
      assert.equal(h.ok, true);
      return `ok=true, latencyMs=${h.latencyMs}`;
    });

    // Fixture setup (isolated from 'demo')
    const existingTeams = await db.select().from(teams).limit(2);
    assert.equal(existingTeams.length, 2, 'Expected 2 seeded demo teams');
    teamAId = existingTeams[0].id;
    teamBId = existingTeams[1].id;
    const teamAPlayers = await db.select().from(players).where(eq(players.teamId, teamAId)).limit(2);
    const teamBPlayers = await db.select().from(players).where(eq(players.teamId, teamBId)).limit(1);
    batterId = teamAPlayers[0].id;
    nonStrikerId = teamAPlayers[1].id;
    bowlerId = teamBPlayers[0].id;

    const [m] = await db
      .insert(matches)
      .values({
        publicId,
        matchName: `Phase 7 IT ${suffix}`,
        matchFormat: 't20',
        source: 'simulator',
        matchStatus: 'live',
        lastEventSequence: 0,
      })
      .returning();
    matchId = m.id;
    await db.insert(matchTeams).values([
      { matchId, teamId: teamAId, teamPosition: 1 },
      { matchId, teamId: teamBId, teamPosition: 2 },
    ]);
    const [cy] = await db
      .insert(matchCycles)
      .values({ matchId, cycleNumber: 1, cycleStatus: 'live' })
      .returning();
    cycleId = cy.id;
    await db.update(matches).set({ currentCycleId: cycleId }).where(eq(matches.id, matchId));
    const [inn] = await db
      .insert(innings)
      .values({
        matchId,
        cycleId,
        inningsNumber: 1,
        battingTeamId: teamAId,
        bowlingTeamId: teamBId,
        inningsStatus: 'in_progress',
      })
      .returning();
    inningsId = inn.id;
    await db.insert(simulatorStates).values({
      matchId,
      desiredStatus: 'active',
      ownershipGeneration: 2,
      leaseOwner: 'it-worker',
    });

    // IT-02: Atomic delivery commit
    let firstDeliveryId = '';
    await runCase('IT-02', 'Atomic delivery + event + outbox + work_item commit', async () => {
      const r = await recordDelivery({
        matchId,
        cycleId,
        inningsId,
        deliveryOrder: 1,
        overNumber: 1,
        deliveryNumber: 1,
        legalBallInOver: 1,
        batterId,
        nonStrikerId,
        bowlerId,
        runsBatter: 4,
        extras: {},
        isLegal: true,
        isFreeHit: false,
        idempotencyKey: `it:${suffix}:1`,
      });
      firstDeliveryId = r.deliveryId;
      assert.equal(r.deduplicated, false);
      assert.equal(r.sequence, 1);
      assert.equal(r.totalRuns, 4);
      const [ev] = await db.select().from(matchEvents).where(eq(matchEvents.matchId, matchId));
      const [ob] = await db.select().from(outboxEvents).where(eq(outboxEvents.eventId, ev.id));
      assert.equal(ob.processingStatus, 'pending');
      return `seq=${r.sequence}, totalRuns=${r.totalRuns}, outbox=${ob.processingStatus}`;
    });

    // IT-03: Full rollback on mid-transaction failure
    await runCase('IT-03', 'Transaction rollback leaves zero partial state', async () => {
      let threw = false;
      try {
        await withTransaction(async tx => {
          await recordDeliveryTransaction(tx, {
            matchId,
            cycleId,
            inningsId,
            deliveryOrder: 2,
            overNumber: 1,
            deliveryNumber: 2,
            legalBallInOver: 2,
            batterId,
            nonStrikerId,
            bowlerId,
            runsBatter: 6,
            extras: {},
            isLegal: true,
            isFreeHit: false,
            idempotencyKey: `it:${suffix}:rollback`,
          });
          throw new Error('forced_mid_tx_failure');
        });
      } catch (e) {
        threw = (e as Error).message === 'forced_mid_tx_failure';
      }
      assert.equal(threw, true);
      const [mAfter] = await db.select().from(matches).where(eq(matches.id, matchId));
      const [iAfter] = await db.select().from(innings).where(eq(innings.id, inningsId));
      assert.equal(mAfter.lastEventSequence, 1);
      assert.equal(iAfter.totalRuns, 4);
      return `rolled_back=true, lastSeq=${mAfter.lastEventSequence}, inningsRuns=${iAfter.totalRuns}`;
    });

    // IT-04: Delivery idempotency
    await runCase('IT-04', 'Duplicate idempotency_key returns existing result safely', async () => {
      const r = await recordDelivery({
        matchId,
        cycleId,
        inningsId,
        deliveryOrder: 1,
        overNumber: 1,
        deliveryNumber: 1,
        legalBallInOver: 1,
        batterId,
        nonStrikerId,
        bowlerId,
        runsBatter: 4,
        extras: {},
        isLegal: true,
        isFreeHit: false,
        idempotencyKey: `it:${suffix}:1`,
      });
      assert.equal(r.deduplicated, true);
      assert.equal(r.deliveryId, firstDeliveryId);
      assert.equal(r.sequence, 1);
      return `deduplicated=true, seq=${r.sequence}`;
    });

    // IT-05: Concurrent delivery persistence on same match (5 parallel txns)
    await runCase('IT-05', 'Concurrent deliveries allocate unique contiguous sequences', async () => {
      const batch = await Promise.all(
        [2, 3, 4, 5, 6].map(n =>
          recordDelivery({
            matchId,
            cycleId,
            inningsId,
            deliveryOrder: n,
            overNumber: 1,
            deliveryNumber: n,
            legalBallInOver: n,
            batterId,
            nonStrikerId,
            bowlerId,
            runsBatter: 1,
            extras: {},
            isLegal: true,
            isFreeHit: false,
            idempotencyKey: `it:${suffix}:${n}`,
          })
        )
      );
      const seqs = batch.map(b => b.sequence).sort((a, b) => a - b);
      assert.deepEqual(seqs, [2, 3, 4, 5, 6]);
      const [iAfter] = await db.select().from(innings).where(eq(innings.id, inningsId));
      assert.equal(iAfter.totalRuns, 9); // 4 + 5*1
      assert.equal(iAfter.legalBalls, 6);
      return `seqs=${seqs.join(',')}, totalRuns=${iAfter.totalRuns}, legalBalls=${iAfter.legalBalls}`;
    });

    // IT-06: Wide + run_out on ball 0 of over 2
    await runCase('IT-06', 'Wide with run_out allowed at legal_ball_in_over=0 (bowler_credited=false)', async () => {
      const r = await recordDelivery({
        matchId,
        cycleId,
        inningsId,
        deliveryOrder: 7,
        overNumber: 2,
        deliveryNumber: 1,
        legalBallInOver: 0,
        batterId,
        nonStrikerId,
        bowlerId,
        runsBatter: 0,
        extras: { wides: 2 },
        isLegal: false,
        isFreeHit: false,
        idempotencyKey: `it:${suffix}:wide_ro`,
        wicket: { dismissedPlayerId: nonStrikerId, dismissalType: 'run_out' },
      });
      const [w] = await db
        .select()
        .from(deliveryWickets)
        .where(eq(deliveryWickets.deliveryId, r.deliveryId));
      assert.equal(w.bowlerCredited, false);
      assert.equal(w.dismissalType, 'run_out');
      return `seq=${r.sequence}, totalRuns=${r.totalRuns}, bowlerCredited=${w.bowlerCredited}`;
    });

    // IT-07: DB CHECK constraint enforcement
    await runCase('IT-07', 'PostgreSQL rejects invalid total_runs CHECK violation', async () => {
      let code = '';
      try {
        await db.execute(sql`
          INSERT INTO deliveries (
            match_id, cycle_id, innings_id, delivery_order, over_number, delivery_number,
            legal_ball_in_over, batter_id, non_striker_id, bowler_id,
            runs_batter, wides, no_balls, byes, leg_byes, penalty_runs,
            total_runs, bowler_conceded_runs, is_legal, idempotency_key
          ) VALUES (
            ${matchId}, ${cycleId}, ${inningsId}, 99, 99, 1,
            1, ${batterId}, ${nonStrikerId}, ${bowlerId},
            4, 0, 0, 0, 0, 0,
            999, 4, true, ${'bad-check-' + suffix}
          )
        `);
      } catch (e: unknown) {
        const err = e as { code?: string; cause?: { code?: string } };
        code = err.code ?? err.cause?.code ?? '';
      }
      assert.equal(code, '23514');
      return `pg_error_code=${code} (check_violation)`;
    });

    // IT-08: FK ON DELETE RESTRICT enforcement
    await runCase('IT-08', 'PostgreSQL enforces ON DELETE RESTRICT on matches with history', async () => {
      let code = '';
      try {
        await db.delete(matches).where(eq(matches.id, matchId));
      } catch (e: unknown) {
        const err = e as { code?: string; cause?: { code?: string } };
        code = err.code ?? err.cause?.code ?? '';
      }
      assert.equal(code, '23503');
      return `pg_error_code=${code} (foreign_key_violation)`;
    });

    // IT-09: Simulator ownership fencing
    await runCase('IT-09', 'Simulator stale ownership_generation rejected, valid accepted', async () => {
      let staleRejected = false;
      try {
        await recordDelivery({
          matchId,
          cycleId,
          inningsId,
          deliveryOrder: 8,
          overNumber: 2,
          deliveryNumber: 2,
          legalBallInOver: 1,
          batterId,
          nonStrikerId,
          bowlerId,
          runsBatter: 0,
          extras: {},
          isLegal: true,
          isFreeHit: false,
          idempotencyKey: `it:${suffix}:stale`,
          simulatorLease: { ownershipGeneration: 1 }, // stale (DB is 2)
        });
      } catch (e) {
        staleRejected = e instanceof DeliveryDomainError && e.code === 'STALE_OWNERSHIP';
      }
      assert.equal(staleRejected, true);

      const ok = await recordDelivery({
        matchId,
        cycleId,
        inningsId,
        deliveryOrder: 8,
        overNumber: 2,
        deliveryNumber: 2,
        legalBallInOver: 1,
        batterId,
        nonStrikerId,
        bowlerId,
        runsBatter: 2,
        extras: {},
        isLegal: true,
        isFreeHit: false,
        idempotencyKey: `it:${suffix}:valid_lease`,
        simulatorLease: { ownershipGeneration: 2 },
      });
      assert.equal(ok.sequence, 8);
      return `staleRejected=true, validSeq=${ok.sequence}`;
    });

    // IT-10: Outbox concurrent claim (SKIP LOCKED), stale ack rejection, dead_letter
    await runCase('IT-10', 'Outbox SKIP LOCKED concurrent claim, stale ack & dead-letter', async () => {
      const [c1, c2] = await Promise.all([
        claimOutboxBatch('worker-A', 4, 30),
        claimOutboxBatch('worker-B', 4, 30),
      ]);
      const ids1 = new Set(c1.map(r => r.outboxId));
      const overlap = c2.filter(r => ids1.has(r.outboxId));
      assert.equal(overlap.length, 0, 'SKIP LOCKED must prevent overlapping claims');
      const totalClaimed = c1.length + c2.length;
      assert.ok(totalClaimed >= 8, `Expected >=8 claimed, got ${totalClaimed}`);

      const target = c1[0] ?? c2[0];
      const staleAck = await withTransaction(tx => markOutboxPublished(tx, target.outboxId, 'wrong-worker'));
      assert.equal(staleAck, false);

      const realOwner = c1.includes(target) ? 'worker-A' : 'worker-B';
      const deadOutcome = await withTransaction(tx =>
        markOutboxFailed(tx, {
          outboxId: target.outboxId,
          workerId: realOwner,
          attemptCount: target.maxAttempts,
          maxAttempts: target.maxAttempts,
          errorMessage: 'it_dead_letter_test',
        })
      );
      assert.equal(deadOutcome, 'dead_letter');
      return `wA=${c1.length}, wB=${c2.length}, overlap=0, staleAck=false, deadLetter=${deadOutcome}`;
    });

    // IT-11: Work item ownership_generation fencing
    await runCase('IT-11', 'Work item ownership_generation fencing rejects stale worker', async () => {
      const dedupeKey = `it_work:${suffix}`;
      createdWorkKeys.push(dedupeKey);
      await db.insert(workItems).values({
        jobType: 'it_test_job',
        dedupeKey,
        payload: { test: true },
        maxAttempts: 3,
      });
      const claimed = await claimWorkItems('wi-worker', { jobTypes: ['it_test_job'], batchSize: 5 });
      const mine = claimed.find(w => w.dedupeKey === dedupeKey);
      assert.ok(mine, 'Expected claimed test work item');
      const staleOk = await withTransaction(tx =>
        completeWorkItem(tx, mine.id, mine.ownershipGeneration - 1)
      );
      assert.equal(staleOk, false);
      const validOk = await withTransaction(tx =>
        completeWorkItem(tx, mine.id, mine.ownershipGeneration)
      );
      assert.equal(validOk, true);
      return `gen=${mine.ownershipGeneration}, staleOk=false, validOk=true`;
    });

    // IT-12: Replay query correctness & EXPLAIN (ANALYZE, BUFFERS)
    await runCase('IT-12', 'Replay ordering, pagination, cursor rejection & EXPLAIN', async () => {
      const page1 = await replayMatchEvents(db, {
        matchIdentifier: publicId,
        since: 0,
        limit: 5,
        eventType: 'delivery.recorded',
      });
      assert.deepEqual(
        page1.events.map(e => e.sequence),
        [1, 2, 3, 4, 5]
      );
      assert.equal(page1.hasMore, true);
      assert.equal(page1.nextCursor, 5);

      const page2 = await replayMatchEvents(db, {
        matchIdentifier: publicId,
        since: page1.nextCursor,
        limit: 5,
        eventType: 'delivery.recorded',
      });
      assert.deepEqual(
        page2.events.map(e => e.sequence),
        [6, 7, 8]
      );
      assert.equal(page2.hasMore, false);

      let futureRejected = false;
      try {
        await replayMatchEvents(db, { matchIdentifier: publicId, since: 99 });
      } catch (e) {
        futureRejected = e instanceof ReplayCursorError && e.code === 'INVALID_CURSOR';
      }
      assert.equal(futureRejected, true);

      const expReplay = await db.execute(sql`
        EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
        SELECT sequence, event_type FROM match_events
        WHERE match_id = ${matchId} AND sequence > 2
        ORDER BY sequence ASC LIMIT 50
      `);
      const expLines = (expReplay.rows as Array<{ 'QUERY PLAN': string }>).map(r => r['QUERY PLAN']).join(' | ');
      return `p1=[1..5], p2=[6..8], futureRejected=true, plan="${expLines}"`;
    });
  } finally {
    // Clean up temporary integration test match (leaving 'demo' untouched)
    if (matchId) {
      await db.execute(sql`DELETE FROM work_items WHERE payload->>'matchId' = ${matchId}`);
      if (createdWorkKeys.length > 0) {
        await db.delete(workItems).where(inArray(workItems.dedupeKey, createdWorkKeys));
      }
      await db.execute(sql`
        DELETE FROM outbox_events WHERE event_id IN (SELECT id FROM match_events WHERE match_id = ${matchId})
      `);
      await db.delete(matchEvents).where(eq(matchEvents.matchId, matchId));
      await db.execute(sql`
        DELETE FROM delivery_wickets WHERE delivery_id IN (SELECT id FROM deliveries WHERE match_id = ${matchId})
      `);
      await db.delete(deliveries).where(eq(deliveries.matchId, matchId));
      await db.delete(innings).where(eq(innings.matchId, matchId));
      await db.delete(simulatorStates).where(eq(simulatorStates.matchId, matchId));
      await db.delete(matchCycles).where(eq(matchCycles.matchId, matchId));
      await db.delete(matchTeams).where(eq(matchTeams.matchId, matchId));
      await db.delete(matches).where(eq(matches.id, matchId));
    }
    const poolEnd = closePool();
    await poolEnd;
    console.log('CLEANUP_AND_POOL_CLOSE=OK');
  }

  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) process.exit(1);
}

main().catch(async err => {
  console.error('FATAL:', err instanceof Error ? err.message : String(err));
  await closePool().catch(() => {});
  process.exit(1);
});
