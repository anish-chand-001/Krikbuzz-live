import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, withTransaction, type DbTx } from '@/database';
import {
  adminAuditLogs,
  demoSessions,
  innings,
  matchCycles,
  matchTeams,
  matches,
  simulatorStates,
  workItems,
} from '@/database/schema';
import { logger } from '@/lib/logger';
import { getOrLoadCached } from '@/server/redis/redis-cache';
import {
  invalidateDemoSessionCache,
  invalidateMatchReadCaches,
} from '@/server/redis/cache-invalidation';
import { redisKeys } from '@/server/redis/redis-keys';
import { emitDemoSessionEvent } from './demo-session.events';
import {
  ACTIVE_DEMO_STATUSES,
  assertDemoTransition,
} from './demo-session.lifecycle';
import { assertEligibleDemoMatch } from './demo-session.policy';
import {
  acquireDemoSlotLock,
  buildDemoSessionViews,
  findActiveDemoSession,
  findEligibleDemoMatch,
  findSessionByIdempotencyKey,
  getNextDemoSessionNumber,
  getNextMatchCycleNumber,
  listDemoSessionHistoryRows,
} from './demo-session.repo';
import {
  DEMO_SLOT_PRIMARY,
  DemoSessionError,
  normalizeDemoConfig,
  type DemoSessionMutationResult,
  type DemoSessionStatus,
  type DemoSessionView,
  type RestartDemoSessionInput,
  type StartDemoSessionInput,
  type StopDemoSessionInput,
} from './demo-session.schemas';

type TxRunner = <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;

export async function getCurrentDemoSession(
  demoSlot = DEMO_SLOT_PRIMARY,
  txRunner: TxRunner = withTransaction
): Promise<{ active: DemoSessionView | null; latest: DemoSessionView | null; demoMatchAvailable: boolean }> {
  const loader = () =>
    txRunner(async tx => {
      const activeRow = await findActiveDemoSession(tx, demoSlot);
      const history = await listDemoSessionHistoryRows(demoSlot, 1, tx);
      const demoMatch = await findEligibleDemoMatch(tx);
      const views = await buildDemoSessionViews(
        activeRow ? [activeRow] : history.slice(0, 1),
        tx
      );
      return {
        active: activeRow ? views[0] ?? null : null,
        latest: views[0] ?? null,
        demoMatchAvailable: Boolean(demoMatch && demoMatch.source === 'simulator' && demoMatch.isDemo),
      };
    });

  // Disposable short-TTL read cache ONLY when using default production transaction runner;
  // never trusted for simulator authorization or fencing.
  if (txRunner !== withTransaction) {
    return loader();
  }
  return getOrLoadCached(redisKeys.demoActiveSession(demoSlot), loader, {
    bucket: 'demo_active',
    ttlSeconds: 3,
  });
}

export async function getDemoSessionHistory(
  params: { demoSlot?: string; limit?: number } = {}
): Promise<{ demoSlot: string; sessions: DemoSessionView[] }> {
  const demoSlot = params.demoSlot ?? DEMO_SLOT_PRIMARY;
  const rows = await listDemoSessionHistoryRows(demoSlot, params.limit ?? 20, db);
  const views = await buildDemoSessionViews(rows, db);
  return { demoSlot, sessions: views };
}

/**
 * Create a brand-new isolated match cycle + fresh innings 1 + demo session row inside `tx`.
 * NEVER deletes or resets historical deliveries, cycles, predictions, or AI records.
 */
async function createAndActivateFreshSessionTx(
  tx: DbTx,
  params: {
    adminUserId: string;
    demoSlot: string;
    matchIdentifier?: string;
    intervalMs?: number;
    seed?: number;
    idempotencyKey?: string;
    auditAction: 'demo_session.start' | 'demo_session.restart';
    previousSessionId?: string | null;
  }
): Promise<DemoSessionView> {
  const matchLookup = await findEligibleDemoMatch(tx, params.matchIdentifier);
  assertEligibleDemoMatch(matchLookup);
  const eligible = matchLookup!;

  // Canonical lock order: simulator_states -> matches -> demo_sessions/match_cycles/innings
  await tx
    .insert(simulatorStates)
    .values({ matchId: eligible.id, desiredStatus: 'idle', ownershipGeneration: 0 })
    .onConflictDoNothing();

  const [lockedSim] = await tx
    .select()
    .from(simulatorStates)
    .where(eq(simulatorStates.matchId, eligible.id))
    .for('update');

  const [lockedMatch] = await tx
    .select()
    .from(matches)
    .where(eq(matches.id, eligible.id))
    .for('update');

  assertEligibleDemoMatch(lockedMatch);

  const mTeams = await tx
    .select({ teamId: matchTeams.teamId, teamPosition: matchTeams.teamPosition })
    .from(matchTeams)
    .where(eq(matchTeams.matchId, lockedMatch.id));

  const team1 = mTeams.find(t => t.teamPosition === 1);
  const team2 = mTeams.find(t => t.teamPosition === 2);
  if (!team1 || !team2) {
    throw new DemoSessionError(
      'NOT_ELIGIBLE',
      422,
      'Demo match must have two configured teams before starting a session.'
    );
  }

  const now = new Date();
  const cfg = normalizeDemoConfig({ intervalMs: params.intervalMs, seed: params.seed });
  const nextCycleNumber = await getNextMatchCycleNumber(tx, lockedMatch.id);
  const nextSessionNumber = await getNextDemoSessionNumber(tx, params.demoSlot);
  const nextGen = Number(lockedSim.ownershipGeneration) + 1;

  // 1. Create a fresh match_cycles row (monotonic cycle_number)
  const [newCycle] = await tx
    .insert(matchCycles)
    .values({
      matchId: lockedMatch.id,
      cycleNumber: nextCycleNumber,
      cycleStatus: 'live',
      startedAt: now,
    })
    .returning();

  // 2. Initialize fresh innings 1 on the new cycle (0/0, 0 balls)
  await tx.insert(innings).values({
    matchId: lockedMatch.id,
    cycleId: newCycle.id,
    inningsNumber: 1,
    battingTeamId: team1.teamId,
    bowlingTeamId: team2.teamId,
    inningsStatus: 'not_started',
  });

  // 3. Create demo session record transitioning created -> starting -> running inside same TX
  const [session] = await tx
    .insert(demoSessions)
    .values({
      demoSlot: params.demoSlot,
      matchId: lockedMatch.id,
      cycleId: newCycle.id,
      sessionNumber: nextSessionNumber,
      status: 'running',
      ownershipGeneration: nextGen,
      startedBy: params.adminUserId,
      idempotencyKey: params.idempotencyKey ?? null,
      configuration: {
        intervalMs: cfg.intervalMs,
        seed: cfg.seed,
        format: lockedMatch.matchFormat,
      },
      metadata: {
        publicMatchId: lockedMatch.publicId,
        previousSessionId: params.previousSessionId ?? null,
      },
      startedAt: now,
    })
    .returning();

  // 4. Advance simulator fencing generation and activate desired_status = 'active'
  await tx
    .update(simulatorStates)
    .set({
      desiredStatus: 'active',
      ownershipGeneration: nextGen,
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: now,
    })
    .where(eq(simulatorStates.matchId, lockedMatch.id));

  // 5. Point match root to new cycle and set live (last_event_sequence NEVER resets!)
  await tx
    .update(matches)
    .set({
      matchStatus: 'live',
      currentCycleId: newCycle.id,
      startedAt: lockedMatch.startedAt ?? now,
      completedAt: null,
      updatedAt: now,
    })
    .where(eq(matches.id, lockedMatch.id));

  // 6. Enqueue fenced simulator_tick work item bound to match + cycle + session + generation
  await tx
    .insert(workItems)
    .values({
      jobType: 'simulator_tick',
      dedupeKey: `simulator_tick:${lockedMatch.id}:session:${session.id}:gen:${nextGen}:seq:${lockedMatch.lastEventSequence}`,
      payload: {
        matchId: lockedMatch.id,
        publicId: lockedMatch.publicId,
        cycleId: newCycle.id,
        demoSessionId: session.id,
        ownershipGeneration: nextGen,
        intervalMs: cfg.intervalMs,
        seed: cfg.seed,
        scheduledFor: now.toISOString(),
      },
      maxAttempts: 5,
    })
    .onConflictDoNothing();

  // 7. Audit log + transactional outbox events
  await tx.insert(adminAuditLogs).values({
    adminUserId: params.adminUserId,
    action: params.auditAction,
    entityType: 'demo_session',
    entityId: session.id,
    metadata: {
      demoSlot: params.demoSlot,
      matchId: lockedMatch.publicId,
      cycleId: newCycle.id,
      cycleNumber: nextCycleNumber,
      sessionNumber: nextSessionNumber,
      ownershipGeneration: nextGen,
      intervalMs: cfg.intervalMs,
      previousSessionId: params.previousSessionId ?? null,
    },
  });

  await emitDemoSessionEvent(tx, {
    eventType: 'demo.session.started',
    sessionId: session.id,
    sessionNumber: nextSessionNumber,
    demoSlot: params.demoSlot,
    matchUuid: lockedMatch.id,
    publicMatchId: lockedMatch.publicId,
    cycleId: newCycle.id,
    status: 'running',
  });

  const [view] = await buildDemoSessionViews([session], tx);
  return view;
}

/**
 * Fence and stop an active demo session cleanly without deleting any deliveries,
 * predictions, chat messages, or AI records.
 */
async function stopSessionTx(
  tx: DbTx,
  params: {
    session: typeof demoSessions.$inferSelect;
    adminUserId: string;
    reason?: string;
    auditAction: 'demo_session.stop' | 'demo_session.restart_stop';
  }
): Promise<DemoSessionView> {
  const fromStatus = params.session.status as DemoSessionStatus;
  if (fromStatus === 'running' || fromStatus === 'starting') {
    assertDemoTransition(fromStatus, 'stopping');
    assertDemoTransition('stopping', 'stopped');
  } else if (fromStatus === 'stopping' || fromStatus === 'created') {
    assertDemoTransition(fromStatus, 'stopped');
  } else {
    const [view] = await buildDemoSessionViews([params.session], tx);
    return view;
  }

  const now = new Date();

  // Canonical lock order: simulator_states -> matches -> demo_sessions
  const [lockedSim] = await tx
    .select()
    .from(simulatorStates)
    .where(eq(simulatorStates.matchId, params.session.matchId))
    .for('update');

  const [lockedMatch] = await tx
    .select()
    .from(matches)
    .where(eq(matches.id, params.session.matchId))
    .for('update');

  const nextGen = lockedSim ? Number(lockedSim.ownershipGeneration) + 1 : 1;

  if (lockedSim) {
    await tx
      .update(simulatorStates)
      .set({
        desiredStatus: 'idle',
        ownershipGeneration: nextGen,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(simulatorStates.matchId, params.session.matchId));
  }

  // Mark cycle interrupted (preserving ALL historical data while halting live state)
  await tx
    .update(matchCycles)
    .set({ cycleStatus: 'interrupted', completedAt: now })
    .where(and(eq(matchCycles.id, params.session.cycleId), eq(matchCycles.cycleStatus, 'live')));

  if (lockedMatch && lockedMatch.currentCycleId === params.session.cycleId && lockedMatch.matchStatus === 'live') {
    await tx
      .update(matches)
      .set({ matchStatus: 'interrupted', updatedAt: now })
      .where(eq(matches.id, lockedMatch.id));
  }

  const [stopped] = await tx
    .update(demoSessions)
    .set({
      status: 'stopped',
      ownershipGeneration: nextGen,
      stoppedBy: params.adminUserId,
      stoppedAt: now,
      failureReason: params.reason ? params.reason.slice(0, 240) : null,
      updatedAt: now,
    })
    .where(eq(demoSessions.id, params.session.id))
    .returning();

  await tx.insert(adminAuditLogs).values({
    adminUserId: params.adminUserId,
    action: params.auditAction,
    entityType: 'demo_session',
    entityId: stopped.id,
    metadata: {
      demoSlot: stopped.demoSlot,
      publicMatchId: lockedMatch?.publicId ?? stopped.matchId,
      cycleId: stopped.cycleId,
      ownershipGeneration: nextGen,
      reason: params.reason ?? null,
    },
  });

  await emitDemoSessionEvent(tx, {
    eventType: 'demo.session.stopped',
    sessionId: stopped.id,
    sessionNumber: stopped.sessionNumber,
    demoSlot: stopped.demoSlot,
    matchUuid: stopped.matchId,
    publicMatchId: lockedMatch?.publicId ?? stopped.matchId,
    cycleId: stopped.cycleId,
    status: 'stopped',
  });

  const [view] = await buildDemoSessionViews([stopped], tx);
  return view;
}

export async function startDemoSession(
  params: { adminUserId: string; input: StartDemoSessionInput },
  txRunner: TxRunner = withTransaction
): Promise<DemoSessionMutationResult> {
  const result = await txRunner(async tx => {
    await acquireDemoSlotLock(tx, params.input.demoSlot);

    if (params.input.idempotencyKey) {
      const prior = await findSessionByIdempotencyKey(tx, params.adminUserId, params.input.idempotencyKey);
      if (prior) {
        const [view] = await buildDemoSessionViews([prior], tx);
        return { session: view, deduplicated: true };
      }
    }

    const active = await findActiveDemoSession(tx, params.input.demoSlot);
    if (active) {
      const [view] = await buildDemoSessionViews([active], tx);
      return { session: view, deduplicated: true };
    }

    const view = await createAndActivateFreshSessionTx(tx, {
      adminUserId: params.adminUserId,
      demoSlot: params.input.demoSlot,
      matchIdentifier: params.input.matchId,
      intervalMs: params.input.intervalMs,
      seed: params.input.seed,
      idempotencyKey: params.input.idempotencyKey,
      auditAction: 'demo_session.start',
    });

    return { session: view, deduplicated: false };
  });

  if (!result.deduplicated) {
    await invalidateDemoSessionCache(params.input.demoSlot);
    await invalidateMatchReadCaches({
      matchUuid: result.session.matchUuid,
      publicMatchId: result.session.matchId,
      cycleId: result.session.cycleId,
    });
  }
  return result;
}

export async function stopDemoSession(
  params: { adminUserId: string; input: StopDemoSessionInput },
  txRunner: TxRunner = withTransaction
): Promise<DemoSessionMutationResult> {
  const result = await txRunner(async tx => {
    await acquireDemoSlotLock(tx, params.input.demoSlot);

    const active = await findActiveDemoSession(tx, params.input.demoSlot);
    if (!active) {
      if (params.input.sessionId) {
        const [existing] = await tx
          .select()
          .from(demoSessions)
          .where(eq(demoSessions.id, params.input.sessionId))
          .limit(1);
        if (existing) {
          const [view] = await buildDemoSessionViews([existing], tx);
          return { session: view, deduplicated: true };
        }
      }
      throw new DemoSessionError('NOT_FOUND', 404, 'No active demo session to stop.');
    }

    if (params.input.sessionId && active.id !== params.input.sessionId) {
      throw new DemoSessionError(
        'CONFLICT',
        409,
        'Active demo session has changed. Refresh and try again.'
      );
    }

    const view = await stopSessionTx(tx, {
      session: active,
      adminUserId: params.adminUserId,
      reason: params.input.reason,
      auditAction: 'demo_session.stop',
    });

    return { session: view, deduplicated: false };
  });

  await invalidateDemoSessionCache(params.input.demoSlot);
  await invalidateMatchReadCaches({
    matchUuid: result.session.matchUuid,
    publicMatchId: result.session.matchId,
    cycleId: result.session.cycleId,
  });
  return result;
}

export async function restartDemoSession(
  params: { adminUserId: string; input: RestartDemoSessionInput },
  txRunner: TxRunner = withTransaction
): Promise<DemoSessionMutationResult> {
  const result = await txRunner(async tx => {
    await acquireDemoSlotLock(tx, params.input.demoSlot);

    if (params.input.idempotencyKey) {
      const prior = await findSessionByIdempotencyKey(tx, params.adminUserId, params.input.idempotencyKey);
      if (prior) {
        const [view] = await buildDemoSessionViews([prior], tx);
        return { session: view, deduplicated: true };
      }
    }

    const active = await findActiveDemoSession(tx, params.input.demoSlot);
    let previousSessionId: string | null = null;
    if (active) {
      previousSessionId = active.id;
      await stopSessionTx(tx, {
        session: active,
        adminUserId: params.adminUserId,
        reason: 'Restarted by coordinator',
        auditAction: 'demo_session.restart_stop',
      });
    }

    const nextView = await createAndActivateFreshSessionTx(tx, {
      adminUserId: params.adminUserId,
      demoSlot: params.input.demoSlot,
      matchIdentifier: params.input.matchId,
      intervalMs: params.input.intervalMs,
      seed: params.input.seed,
      idempotencyKey: params.input.idempotencyKey,
      auditAction: 'demo_session.restart',
      previousSessionId,
    });

    return { session: nextView, deduplicated: false, previousSessionId };
  });

  await invalidateDemoSessionCache(params.input.demoSlot);
  await invalidateMatchReadCaches({
    matchUuid: result.session.matchUuid,
    publicMatchId: result.session.matchId,
    cycleId: result.session.cycleId,
  });
  return result;
}

/**
 * Startup reconciliation invoked by SimulatorWorker.
 * - Never blindly creates a new session or duplicates active simulators.
 * - Reconciles orphaned `starting` / `stopping` states safely.
 * - Re-enqueues a fenced `simulator_tick` ONLY if a `running` session belongs to an eligible
 *   demo match with `desiredStatus = 'active'` and no pending/leased tick exists.
 */
export async function recoverInterruptedDemoSessions(
  txRunner: TxRunner = withTransaction
): Promise<{ checked: number; resumed: number; reconciledFailed: number; reconciledStopped: number }> {
  return txRunner(async tx => {
    const activeRows = await tx
      .select()
      .from(demoSessions)
      .where(inArray(demoSessions.status, [...ACTIVE_DEMO_STATUSES]));

    let resumed = 0;
    let reconciledFailed = 0;
    let reconciledStopped = 0;

    for (const session of activeRows) {
      const now = new Date();
      const [sim] = await tx
        .select()
        .from(simulatorStates)
        .where(eq(simulatorStates.matchId, session.matchId))
        .for('update');
      const [m] = await tx
        .select()
        .from(matches)
        .where(eq(matches.id, session.matchId))
        .for('update');

      if (!m || m.source !== 'simulator' || !m.isDemo) {
        const failureReason = 'Match no longer eligible for demo simulation';
        await tx
          .update(demoSessions)
          .set({ status: 'failed', failureReason, updatedAt: now })
          .where(eq(demoSessions.id, session.id));
        if (m) {
          await emitDemoSessionEvent(tx, {
            eventType: 'demo.session.failed',
            sessionId: session.id,
            sessionNumber: session.sessionNumber,
            demoSlot: session.demoSlot,
            matchUuid: m.id,
            publicMatchId: m.publicId,
            cycleId: session.cycleId,
            status: 'failed',
            failureReason,
          });
        }
        reconciledFailed += 1;
        continue;
      }

      if (session.status === 'stopping') {
        await tx
          .update(demoSessions)
          .set({ status: 'stopped', stoppedAt: now, updatedAt: now })
          .where(eq(demoSessions.id, session.id));
        await emitDemoSessionEvent(tx, {
          eventType: 'demo.session.stopped',
          sessionId: session.id,
          sessionNumber: session.sessionNumber,
          demoSlot: session.demoSlot,
          matchUuid: m.id,
          publicMatchId: m.publicId,
          cycleId: session.cycleId,
          status: 'stopped',
        });
        reconciledStopped += 1;
        continue;
      }

      if (session.status === 'starting' || session.status === 'created') {
        const failureReason = 'Interrupted before entering running state';
        await tx
          .update(demoSessions)
          .set({ status: 'failed', failureReason, updatedAt: now })
          .where(eq(demoSessions.id, session.id));
        await emitDemoSessionEvent(tx, {
          eventType: 'demo.session.failed',
          sessionId: session.id,
          sessionNumber: session.sessionNumber,
          demoSlot: session.demoSlot,
          matchUuid: m.id,
          publicMatchId: m.publicId,
          cycleId: session.cycleId,
          status: 'failed',
          failureReason,
        });
        reconciledFailed += 1;
        continue;
      }

      // Running session: verify simulator fencing & cycle alignment before resuming
      if (
        !sim ||
        sim.desiredStatus !== 'active' ||
        Number(sim.ownershipGeneration) !== Number(session.ownershipGeneration) ||
        m.currentCycleId !== session.cycleId
      ) {
        if (m.matchStatus === 'completed') {
          await tx
            .update(demoSessions)
            .set({ status: 'completed', completedAt: now, updatedAt: now })
            .where(eq(demoSessions.id, session.id));
          await emitDemoSessionEvent(tx, {
            eventType: 'demo.session.completed',
            sessionId: session.id,
            sessionNumber: session.sessionNumber,
            demoSlot: session.demoSlot,
            matchUuid: m.id,
            publicMatchId: m.publicId,
            cycleId: session.cycleId,
            status: 'completed',
          });
        } else {
          const failureReason = 'Simulator lease or cycle diverged while worker was offline';
          await tx
            .update(demoSessions)
            .set({
              status: 'failed',
              failureReason,
              updatedAt: now,
            })
            .where(eq(demoSessions.id, session.id));
          await emitDemoSessionEvent(tx, {
            eventType: 'demo.session.failed',
            sessionId: session.id,
            sessionNumber: session.sessionNumber,
            demoSlot: session.demoSlot,
            matchUuid: m.id,
            publicMatchId: m.publicId,
            cycleId: session.cycleId,
            status: 'failed',
            failureReason,
          });
          reconciledFailed += 1;
        }
        continue;
      }

      // Check if any pending or unexpired leased tick exists for this session
      const existingTicks = await tx
        .select({ id: workItems.id })
        .from(workItems)
        .where(
          and(
            eq(workItems.jobType, 'simulator_tick'),
            sql`${workItems.payload}->>'demoSessionId' = ${session.id}`,
            inArray(workItems.status, ['pending', 'leased'])
          )
        )
        .limit(1);

      if (existingTicks.length === 0) {
        const cfg = normalizeDemoConfig({
          intervalMs: Number((session.configuration ?? {}).intervalMs) || undefined,
          seed: Number((session.configuration ?? {}).seed) || undefined,
        });
        await tx
          .insert(workItems)
          .values({
            jobType: 'simulator_tick',
            dedupeKey: `simulator_tick:${m.id}:session:${session.id}:gen:${session.ownershipGeneration}:recover:${m.lastEventSequence}`,
            payload: {
              matchId: m.id,
              publicId: m.publicId,
              cycleId: session.cycleId,
              demoSessionId: session.id,
              ownershipGeneration: Number(session.ownershipGeneration),
              intervalMs: cfg.intervalMs,
              seed: cfg.seed,
              scheduledFor: now.toISOString(),
            },
            maxAttempts: 5,
          })
          .onConflictDoNothing();
        resumed += 1;
      }
    }

    if (activeRows.length > 0) {
      logger.info(
        { checked: activeRows.length, resumed, reconciledFailed, reconciledStopped },
        'Demo session startup recovery completed'
      );
    }

    return { checked: activeRows.length, resumed, reconciledFailed, reconciledStopped };
  });
}
