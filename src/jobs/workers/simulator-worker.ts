import { and, desc, eq, sql } from 'drizzle-orm';
import { withTransaction, type DbTx } from '@/database';
import {
  claimWorkItems,
  completeWorkItem,
  failWorkItem,
  type ClaimedWorkItem,
} from '@/database/repositories/work-item.repo';
import {
  deliveries,
  demoSessions,
  innings,
  matchCycles,
  matchEvents,
  matchResults,
  matches,
  outboxEvents,
  players,
  simulatorStates,
  teams,
  workItems,
} from '@/database/schema';
import { emitDemoSessionEvent } from '@/server/demo/demo-session.events';
import { getFormatConfig, T20_FORMAT } from '@/cricket/domain/FormatConfig';
import { isFreeHitActive } from '@/cricket/engine/scoringEngine';
import { computeLimitedOversResult } from '@/cricket/engine/matchLifecycle';
import {
  DEFAULT_SIMULATOR_INTERVAL_MS,
  DEFAULT_SIMULATOR_LEASE_SECONDS,
  MAX_SIMULATOR_INTERVAL_MS,
  MIN_SIMULATOR_INTERVAL_MS,
} from '@/cricket/simulator/config';
import { generateProposedDelivery } from '@/cricket/simulator/delivery-generator';
import { recordDeliveryTransaction } from '@/server/services/delivery-service';
import { logger } from '@/lib/logger';

export interface SimulatorWorkerOptions {
  workerId: string;
  pollIntervalMs?: number;
  defaultTickIntervalMs?: number;
  leaseSeconds?: number;
  txRunner?: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;
  onTickMetric?: (metric: {
    matchId: string;
    driftMs: number;
    processingMs: number;
    outcome: 'progressed' | 'innings_break' | 'completed' | 'skipped';
  }) => void;
}

/**
 * Long-running demo simulator worker running as a standalone EC2 process.
 * - Uses centralized DEFAULT_SIMULATOR_INTERVAL_MS (3000ms) with safe clamping.
 * - Generates *proposed* deliveries via pure `generateProposedDelivery`.
 * - Persists *exclusively* via `recordDeliveryTransaction` (authoritative engine).
 * - Handles automatic 1st -> 2nd innings transitions with target calculation and
 *   limited-overs match completion with `match_results` persistence.
 * - Records scheduling drift & processing duration for observability.
 */
export class SimulatorWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight: Promise<unknown> | null = null;
  private readonly pollIntervalMs: number;
  private readonly defaultTickIntervalMs: number;
  private readonly leaseSeconds: number;
  private readonly txRunner: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;

  constructor(private readonly options: SimulatorWorkerOptions) {
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.defaultTickIntervalMs = options.defaultTickIntervalMs ?? DEFAULT_SIMULATOR_INTERVAL_MS;
    this.leaseSeconds = options.leaseSeconds ?? DEFAULT_SIMULATOR_LEASE_SECONDS;
    this.txRunner = options.txRunner ?? withTransaction;
  }

  public async processWorkItem(
    item: ClaimedWorkItem
  ): Promise<'progressed' | 'innings_break' | 'completed' | 'skipped'> {
    const startMs = Date.now();
    const matchId = typeof item.payload.matchId === 'string' ? item.payload.matchId : null;
    const demoSessionId =
      typeof item.payload.demoSessionId === 'string' && item.payload.demoSessionId.length > 0
        ? item.payload.demoSessionId
        : null;
    const expectedGen = Number(item.payload.ownershipGeneration ?? 0);
    const rawInterval = Number(item.payload.intervalMs ?? this.defaultTickIntervalMs);
    const intervalMs = Number.isFinite(rawInterval)
      ? Math.min(MAX_SIMULATOR_INTERVAL_MS, Math.max(MIN_SIMULATOR_INTERVAL_MS, Math.round(rawInterval)))
      : this.defaultTickIntervalMs;
    const seed = Number.isInteger(item.payload.seed) ? Number(item.payload.seed) : 42;
    const scheduledForMs =
      typeof item.payload.scheduledFor === 'string'
        ? Date.parse(item.payload.scheduledFor)
        : startMs;
    const driftMs = Number.isFinite(scheduledForMs) ? Math.max(0, startMs - scheduledForMs) : 0;

    if (!matchId) {
      await this.txRunner(tx => completeWorkItem(tx, item.id, item.ownershipGeneration));
      return 'skipped';
    }

    const outcome = await this.txRunner(async tx => {
      // Canonical lock order: simulator_states -> matches -> innings
      const [sim] = await tx
        .select()
        .from(simulatorStates)
        .where(eq(simulatorStates.matchId, matchId))
        .for('update');

      if (!sim || sim.desiredStatus !== 'active' || sim.ownershipGeneration !== expectedGen) {
        await completeWorkItem(tx, item.id, item.ownershipGeneration);
        return 'skipped' as const;
      }

      const [matchRow] = await tx
        .select()
        .from(matches)
        .where(eq(matches.id, matchId))
        .for('update');

      if (!matchRow || matchRow.source !== 'simulator' || !matchRow.currentCycleId) {
        await completeWorkItem(tx, item.id, item.ownershipGeneration);
        return 'skipped' as const;
      }

      // When bound to a demo session, strictly enforce explicit is_demo flag,
      // running session status, cycle alignment, and fencing generation.
      let boundDemoSession: typeof demoSessions.$inferSelect | null = null;
      if (demoSessionId) {
        if (!matchRow.isDemo) {
          await completeWorkItem(tx, item.id, item.ownershipGeneration);
          return 'skipped' as const;
        }
        const [sessionRow] = await tx
          .select()
          .from(demoSessions)
          .where(eq(demoSessions.id, demoSessionId))
          .for('update');
        if (
          !sessionRow ||
          sessionRow.matchId !== matchRow.id ||
          sessionRow.cycleId !== matchRow.currentCycleId ||
          sessionRow.status !== 'running' ||
          Number(sessionRow.ownershipGeneration) !== expectedGen
        ) {
          logger.debug(
            {
              workerId: this.options.workerId,
              matchId,
              demoSessionId,
              expectedGen,
              sessionStatus: sessionRow?.status ?? 'missing',
            },
            'Skipping fenced or stopped demo simulator tick'
          );
          await completeWorkItem(tx, item.id, item.ownershipGeneration);
          return 'skipped' as const;
        }
        boundDemoSession = sessionRow;
      }

      const formatConfig = getFormatConfig(matchRow.matchFormat) ?? T20_FORMAT;

      const allInnings = await tx
        .select()
        .from(innings)
        .where(
          and(
            eq(innings.matchId, matchRow.id),
            eq(innings.cycleId, matchRow.currentCycleId)
          )
        )
        .orderBy(desc(innings.inningsNumber));

      const activeInnings = allInnings[0];
      if (!activeInnings) {
        await completeWorkItem(tx, item.id, item.ownershipGeneration);
        return 'skipped' as const;
      }

      const maxBalls = formatConfig.maxBalls ?? 120;
      const targetReached =
        activeInnings.targetRuns !== null && activeInnings.totalRuns >= activeInnings.targetRuns;
      const inningsExhausted =
        activeInnings.totalWickets >= formatConfig.maxWickets ||
        activeInnings.legalBalls >= maxBalls ||
        targetReached;

      if (inningsExhausted) {
        const now = new Date();
        await tx
          .update(innings)
          .set({ inningsStatus: 'completed', completedAt: now, updatedAt: now })
          .where(eq(innings.id, activeInnings.id));

        // Transition limited-overs 1st innings -> 2nd innings with target = runs + 1
        if (activeInnings.inningsNumber === 1 && formatConfig.maxOvers !== null) {
          const targetRuns = activeInnings.totalRuns + 1;
          const [seqRow] = await tx
            .update(matches)
            .set({
              lastEventSequence: sql`${matches.lastEventSequence} + 1`,
              matchStatus: 'live',
              updatedAt: now,
            })
            .where(eq(matches.id, matchRow.id))
            .returning({ sequence: matches.lastEventSequence });

          const [nextInn] = await tx
            .insert(innings)
            .values({
              matchId: matchRow.id,
              cycleId: matchRow.currentCycleId,
              inningsNumber: 2,
              battingTeamId: activeInnings.bowlingTeamId,
              bowlingTeamId: activeInnings.battingTeamId,
              inningsStatus: 'not_started',
              targetRuns,
            })
            .returning({ id: innings.id });

          const [evt] = await tx
            .insert(matchEvents)
            .values({
              matchId: matchRow.id,
              cycleId: matchRow.currentCycleId,
              sequence: seqRow.sequence,
              eventType: 'innings.started',
              aggregateType: 'innings',
              aggregateId: nextInn.id,
              payload: {
                matchId: matchRow.id,
                publicMatchId: matchRow.publicId,
                cycleId: matchRow.currentCycleId,
                inningsId: nextInn.id,
                inningsNumber: 2,
                targetRuns,
                seq: seqRow.sequence,
              },
            })
            .returning({ id: matchEvents.id });

          await tx.insert(outboxEvents).values({ eventId: evt.id, processingStatus: 'pending' });
          await completeWorkItem(tx, item.id, item.ownershipGeneration);

          const nextScheduled = new Date(Date.now() + intervalMs);
          await tx
            .insert(workItems)
            .values({
              jobType: 'simulator_tick',
              dedupeKey: demoSessionId
                ? `simulator_tick:${matchRow.id}:session:${demoSessionId}:gen:${expectedGen}:seq:${seqRow.sequence}`
                : `simulator_tick:${matchRow.id}:gen:${expectedGen}:seq:${seqRow.sequence}`,
              payload: {
                matchId: matchRow.id,
                publicId: matchRow.publicId,
                cycleId: matchRow.currentCycleId,
                ...(demoSessionId ? { demoSessionId } : {}),
                ownershipGeneration: expectedGen,
                intervalMs,
                seed,
                scheduledFor: nextScheduled.toISOString(),
              },
              availableAt: nextScheduled,
              maxAttempts: 5,
            })
            .onConflictDoNothing();

          return 'innings_break' as const;
        }

        // Complete match and persist authoritative match_results row
        const firstInn = allInnings.find(i => i.inningsNumber === 1) ?? activeInnings;
        const teamRows = await tx
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(
            sql`${teams.id} IN (${firstInn.battingTeamId}, ${activeInnings.battingTeamId})`
          );
        const nameOf = (id: string) => teamRows.find(t => t.id === id)?.name ?? 'Team';

        const resultCalc = computeLimitedOversResult({
          firstInningsTeamId: firstInn.battingTeamId,
          firstInningsTeamName: nameOf(firstInn.battingTeamId),
          firstInningsRuns: firstInn.totalRuns,
          secondInningsTeamId: activeInnings.battingTeamId,
          secondInningsTeamName: nameOf(activeInnings.battingTeamId),
          secondInningsRuns: activeInnings.totalRuns,
          secondInningsWickets: activeInnings.totalWickets,
          formatConfig,
        });

        await tx
          .insert(matchResults)
          .values({
            matchId: matchRow.id,
            cycleId: matchRow.currentCycleId,
            resultType: resultCalc.resultType,
            winnerTeamId: resultCalc.winnerTeamId,
            winningMargin: resultCalc.winningMargin,
            resultDescription: resultCalc.resultDescription,
            completedAt: now,
          })
          .onConflictDoNothing();

        const [seqRow] = await tx
          .update(matches)
          .set({
            lastEventSequence: sql`${matches.lastEventSequence} + 1`,
            matchStatus: 'completed',
            completedAt: now,
            updatedAt: now,
          })
          .where(eq(matches.id, matchRow.id))
          .returning({ sequence: matches.lastEventSequence });

        await tx
          .update(matchCycles)
          .set({ cycleStatus: 'completed', completedAt: now })
          .where(eq(matchCycles.id, matchRow.currentCycleId));

        await tx
          .update(simulatorStates)
          .set({ desiredStatus: 'idle', leaseOwner: null, leaseExpiresAt: null, updatedAt: now })
          .where(eq(simulatorStates.matchId, matchRow.id));

        const [evt] = await tx
          .insert(matchEvents)
          .values({
            matchId: matchRow.id,
            cycleId: matchRow.currentCycleId,
            sequence: seqRow.sequence,
            eventType: 'match.completed',
            aggregateType: 'match',
            aggregateId: matchRow.id,
            payload: {
              matchId: matchRow.id,
              publicMatchId: matchRow.publicId,
              cycleId: matchRow.currentCycleId,
              result: resultCalc,
              seq: seqRow.sequence,
            },
          })
          .returning({ id: matchEvents.id });

        await tx.insert(outboxEvents).values({ eventId: evt.id, processingStatus: 'pending' });
        if (boundDemoSession) {
          await tx
            .update(demoSessions)
            .set({ status: 'completed', completedAt: now, updatedAt: now })
            .where(eq(demoSessions.id, boundDemoSession.id));
          await emitDemoSessionEvent(tx, {
            eventType: 'demo.session.completed',
            sessionId: boundDemoSession.id,
            sessionNumber: boundDemoSession.sessionNumber,
            demoSlot: boundDemoSession.demoSlot,
            matchUuid: matchRow.id,
            publicMatchId: matchRow.publicId,
            cycleId: matchRow.currentCycleId,
            status: 'completed',
          });
        }
        await completeWorkItem(tx, item.id, item.ownershipGeneration);
        return 'completed' as const;
      }

      // Load players deterministically
      const battingPlayers = await tx
        .select({ id: players.id })
        .from(players)
        .where(eq(players.teamId, activeInnings.battingTeamId))
        .limit(11);
      const bowlingPlayers = await tx
        .select({ id: players.id })
        .from(players)
        .where(eq(players.teamId, activeInnings.bowlingTeamId))
        .limit(11);

      if (battingPlayers.length < 2 || bowlingPlayers.length < 1) {
        await failWorkItem(tx, {
          id: item.id,
          ownershipGeneration: item.ownershipGeneration,
          attemptCount: item.attemptCount,
          maxAttempts: item.maxAttempts,
          errorMessage: 'Insufficient players configured for simulator match',
        });
        return 'skipped' as const;
      }

      const [lastDelivery] = await tx
        .select()
        .from(deliveries)
        .where(eq(deliveries.inningsId, activeInnings.id))
        .orderBy(desc(deliveries.deliveryOrder))
        .limit(1);

      const deliveryOrder = lastDelivery ? Number(lastDelivery.deliveryOrder) + 1 : 1;
      const legalBefore = Number(activeInnings.legalBalls);
      const prevWasNoBall = Boolean(lastDelivery && Number(lastDelivery.noBalls) > 0);
      const freeHitNow = isFreeHitActive(prevWasNoBall);
      const overNumber = Math.floor(legalBefore / formatConfig.ballsPerOver) + 1;

      const proposed = generateProposedDelivery({
        seed: seed + activeInnings.inningsNumber * 1000,
        step: deliveryOrder,
        formatConfig,
        overNumber,
        wicketsDown: activeInnings.totalWickets,
        isFreeHit: freeHitNow,
        runsNeeded:
          activeInnings.targetRuns !== null
            ? Math.max(0, activeInnings.targetRuns - activeInnings.totalRuns)
            : null,
        ballsRemaining: formatConfig.maxBalls !== null ? Math.max(0, maxBalls - legalBefore) : null,
      });

      const sameOverAsLast = Boolean(lastDelivery && Number(lastDelivery.overNumber) === overNumber);
      const deliveryNumber = sameOverAsLast ? Number(lastDelivery!.deliveryNumber) + 1 : 1;
      const legalBallsBeforeInOver = legalBefore % formatConfig.ballsPerOver;
      const legalBallInOver = proposed.isLegal ? legalBallsBeforeInOver + 1 : legalBallsBeforeInOver;

      const strikerIdx = Math.min(activeInnings.totalWickets, battingPlayers.length - 1);
      const nonStrikerIdx =
        strikerIdx + 1 < battingPlayers.length ? strikerIdx + 1 : strikerIdx === 0 ? 1 : 0;
      const bowlerIdx = (overNumber - 1) % bowlingPlayers.length;

      const batterId = battingPlayers[strikerIdx].id;
      const nonStrikerId = battingPlayers[nonStrikerIdx].id;
      const bowlerId = bowlingPlayers[bowlerIdx].id;

      const idempotencyKey = `sim:${matchRow.id}:${matchRow.currentCycleId}:${activeInnings.inningsNumber}:${deliveryOrder}`;

      const result = await recordDeliveryTransaction(tx, {
        matchId: matchRow.id,
        cycleId: matchRow.currentCycleId,
        inningsId: activeInnings.id,
        deliveryOrder,
        overNumber,
        deliveryNumber,
        legalBallInOver,
        batterId,
        nonStrikerId,
        bowlerId,
        runsBatter: proposed.runsBatter,
        extras: proposed.extras,
        isLegal: proposed.isLegal,
        isFreeHit: freeHitNow,
        deliveryType: proposed.deliveryType,
        idempotencyKey,
        wicket: proposed.wicketKind
          ? {
              dismissedPlayerId: batterId,
              dismissalType: proposed.wicketKind,
            }
          : null,
        simulatorLease: { ownershipGeneration: expectedGen },
      });

      await tx
        .update(simulatorStates)
        .set({ lastTickAt: new Date(), leaseOwner: this.options.workerId, updatedAt: new Date() })
        .where(eq(simulatorStates.matchId, matchRow.id));

      await completeWorkItem(tx, item.id, item.ownershipGeneration);

      const nextScheduled = new Date(Date.now() + intervalMs);
      await tx
        .insert(workItems)
        .values({
          jobType: 'simulator_tick',
          dedupeKey: demoSessionId
            ? `simulator_tick:${matchRow.id}:session:${demoSessionId}:gen:${expectedGen}:seq:${result.sequence}`
            : `simulator_tick:${matchRow.id}:gen:${expectedGen}:seq:${result.sequence}`,
          payload: {
            matchId: matchRow.id,
            publicId: matchRow.publicId,
            cycleId: matchRow.currentCycleId,
            ...(demoSessionId ? { demoSessionId } : {}),
            ownershipGeneration: expectedGen,
            intervalMs,
            seed,
            scheduledFor: nextScheduled.toISOString(),
          },
          availableAt: nextScheduled,
          maxAttempts: 5,
        })
        .onConflictDoNothing();

      return 'progressed' as const;
    });

    const processingMs = Date.now() - startMs;
    this.options.onTickMetric?.({ matchId, driftMs, processingMs, outcome });
    logger.debug(
      { workerId: this.options.workerId, matchId, outcome, driftMs, processingMs, intervalMs },
      'Simulator tick processed'
    );
    return outcome;
  }

  public async runOnce(): Promise<{
    claimed: number;
    progressed: number;
    inningsBreaks: number;
    skipped: number;
    completed: number;
  }> {
    const items = await claimWorkItems(
      this.options.workerId,
      { jobTypes: ['simulator_tick'], batchSize: 10, leaseSeconds: this.leaseSeconds },
      this.txRunner
    );

    let progressed = 0;
    let inningsBreaks = 0;
    let skipped = 0;
    let completed = 0;

    for (const item of items) {
      try {
        const outcome = await this.processWorkItem(item);
        if (outcome === 'progressed') progressed++;
        else if (outcome === 'innings_break') inningsBreaks++;
        else if (outcome === 'completed') completed++;
        else skipped++;
      } catch (err) {
        logger.error(
          {
            workerId: this.options.workerId,
            itemId: item.id,
            error: err instanceof Error ? err.message : 'unknown',
          },
          'Simulator tick failed'
        );
        await this.txRunner(tx =>
          failWorkItem(tx, {
            id: item.id,
            ownershipGeneration: item.ownershipGeneration,
            attemptCount: item.attemptCount,
            maxAttempts: item.maxAttempts,
            errorMessage: err instanceof Error ? err.message : 'tick_failed',
          })
        );
      }
    }

    return { claimed: items.length, progressed, inningsBreaks, skipped, completed };
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.inFlight = this.runOnce()
        .catch(err => {
          logger.error(
            { workerId: this.options.workerId, error: err instanceof Error ? err.message : 'unknown' },
            'Simulator worker poll error'
          );
        })
        .finally(() => {
          this.inFlight = null;
          if (this.running) {
            this.timer = setTimeout(tick, this.pollIntervalMs);
          }
        });
    };
    tick();
    logger.info(
      {
        workerId: this.options.workerId,
        pollIntervalMs: this.pollIntervalMs,
        defaultTickIntervalMs: this.defaultTickIntervalMs,
      },
      'Simulator worker started'
    );
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
    logger.info({ workerId: this.options.workerId }, 'Simulator worker stopped cleanly');
  }
}

export function generateDeterministicBall(step: number, isFreeHit: boolean) {
  const p = generateProposedDelivery({
    seed: 42,
    step,
    formatConfig: T20_FORMAT,
    overNumber: Math.floor((step - 1) / 6) + 1,
    wicketsDown: 0,
    isFreeHit,
  });
  return {
    runsBatter: p.runsBatter,
    extras: p.extras,
    isLegal: p.isLegal,
    isWicket: p.wicketKind !== null,
    deliveryType: p.deliveryType,
  };
}
