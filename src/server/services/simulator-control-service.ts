import { and, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { withTransaction, type DbTx } from '@/database';
import {
  adminAuditLogs,
  innings,
  matchCycles,
  matchTeams,
  matches,
  simulatorStates,
  workItems,
} from '@/database/schema';
import {
  DEFAULT_SIMULATOR_INTERVAL_MS,
  MAX_SIMULATOR_INTERVAL_MS,
  MIN_SIMULATOR_INTERVAL_MS,
} from '@/cricket/simulator/config';

export const simulateActionSchema = z
  .object({
    action: z.enum(['start', 'pause', 'resume', 'stop', 'status', 'configure']),
    intervalMs: z
      .number()
      .int()
      .min(MIN_SIMULATOR_INTERVAL_MS)
      .max(MAX_SIMULATOR_INTERVAL_MS)
      .optional(),
    seed: z.number().int().min(1).max(2_147_483_646).optional(),
  })
  .strict();

export type SimulateAction = z.infer<typeof simulateActionSchema>['action'];

export interface SimulateControlResult {
  matchId: string; // public_id
  matchUuid: string;
  cycleId: string | null;
  cycleNumber: number | null;
  simulatorStatus: 'idle' | 'active' | 'paused';
  intervalMs: number;
  seed: number;
  lastSeq: number;
  ownershipGeneration: number;
  updatedAt: string;
}

export class SimulatorControlError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'INVALID_STATE_TRANSITION',
    public readonly status: 404 | 409,
    message: string
  ) {
    super(message);
    this.name = 'SimulatorControlError';
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pure state-transition validator supporting start/pause/resume/stop/status/configure.
 */
export function resolveSimulatorTransition(
  current: 'idle' | 'active' | 'paused',
  action: SimulateAction
): { next: 'idle' | 'active' | 'paused'; changed: boolean; incrementGeneration: boolean } {
  if (action === 'status' || action === 'configure') {
    return { next: current, changed: action === 'configure', incrementGeneration: false };
  }
  if (action === 'start') {
    if (current === 'active') {
      return { next: 'active', changed: false, incrementGeneration: false };
    }
    if (current === 'paused') {
      throw new SimulatorControlError(
        'INVALID_STATE_TRANSITION',
        409,
        'Simulation is paused; use action "resume" to continue'
      );
    }
    return { next: 'active', changed: true, incrementGeneration: true };
  }
  if (action === 'pause') {
    if (current === 'paused') {
      return { next: 'paused', changed: false, incrementGeneration: false };
    }
    if (current === 'idle') {
      throw new SimulatorControlError(
        'INVALID_STATE_TRANSITION',
        409,
        'Cannot pause a simulation that has not been started'
      );
    }
    return { next: 'paused', changed: true, incrementGeneration: false };
  }
  if (action === 'stop') {
    if (current === 'idle') {
      return { next: 'idle', changed: false, incrementGeneration: false };
    }
    return { next: 'idle', changed: true, incrementGeneration: true };
  }
  // resume
  if (current === 'active') {
    return { next: 'active', changed: false, incrementGeneration: false };
  }
  if (current === 'idle') {
    throw new SimulatorControlError(
      'INVALID_STATE_TRANSITION',
      409,
      'Cannot resume an idle simulation; use action "start" first'
    );
  }
  return { next: 'active', changed: true, incrementGeneration: true };
}

/**
 * Execute an admin simulator control command inside a single transaction.
 * Lock order: simulator_states -> matches (matches delivery-service.ts to prevent deadlocks).
 */
export async function controlMatchSimulationTransaction(
  tx: DbTx,
  params: {
    matchIdentifier: string;
    action: SimulateAction;
    adminUserId: string;
    intervalMs?: number;
    seed?: number;
  }
): Promise<SimulateControlResult> {
  const intervalMs = params.intervalMs ?? DEFAULT_SIMULATOR_INTERVAL_MS;
  const seed = params.seed ?? 42;

  const filter = UUID_REGEX.test(params.matchIdentifier)
    ? or(eq(matches.id, params.matchIdentifier), eq(matches.publicId, params.matchIdentifier))
    : eq(matches.publicId, params.matchIdentifier);

  const [matchLookup] = await tx
    .select({ id: matches.id, source: matches.source })
    .from(matches)
    .where(filter)
    .limit(1);

  if (!matchLookup) {
    throw new SimulatorControlError('NOT_FOUND', 404, `Match ${params.matchIdentifier} not found`);
  }
  if (matchLookup.source !== 'simulator') {
    throw new SimulatorControlError(
      'INVALID_STATE_TRANSITION',
      409,
      'Only simulator-backed matches can be controlled via /simulate'
    );
  }

  await tx
    .insert(simulatorStates)
    .values({ matchId: matchLookup.id, desiredStatus: 'idle', ownershipGeneration: 0 })
    .onConflictDoNothing();

  const [lockedSim] = await tx
    .select()
    .from(simulatorStates)
    .where(eq(simulatorStates.matchId, matchLookup.id))
    .for('update');

  const [lockedMatch] = await tx
    .select()
    .from(matches)
    .where(eq(matches.id, matchLookup.id))
    .for('update');

  const transition = resolveSimulatorTransition(lockedSim.desiredStatus, params.action);
  const now = new Date();

  let activeCycleId = lockedMatch.currentCycleId;
  let activeCycleNumber: number | null = null;

  if (activeCycleId) {
    const [cycleRow] = await tx
      .select({ id: matchCycles.id, cycleNumber: matchCycles.cycleNumber })
      .from(matchCycles)
      .where(and(eq(matchCycles.id, activeCycleId), eq(matchCycles.matchId, lockedMatch.id)))
      .limit(1);
    activeCycleNumber = cycleRow ? Number(cycleRow.cycleNumber) : null;
  }

  if (params.action === 'start' && !activeCycleId) {
    const [newCycle] = await tx
      .insert(matchCycles)
      .values({
        matchId: lockedMatch.id,
        cycleNumber: 1,
        cycleStatus: 'live',
        startedAt: now,
      })
      .returning({ id: matchCycles.id, cycleNumber: matchCycles.cycleNumber });

    activeCycleId = newCycle.id;
    activeCycleNumber = Number(newCycle.cycleNumber);

    const mTeams = await tx
      .select({ teamId: matchTeams.teamId, teamPosition: matchTeams.teamPosition })
      .from(matchTeams)
      .where(eq(matchTeams.matchId, lockedMatch.id));

    const team1 = mTeams.find(t => t.teamPosition === 1);
    const team2 = mTeams.find(t => t.teamPosition === 2);
    if (team1 && team2) {
      await tx.insert(innings).values({
        matchId: lockedMatch.id,
        cycleId: activeCycleId,
        inningsNumber: 1,
        battingTeamId: team1.teamId,
        bowlingTeamId: team2.teamId,
        inningsStatus: 'not_started',
      });
    }
  }

  let nextGen = Number(lockedSim.ownershipGeneration);
  let updatedAt = lockedSim.updatedAt;

  if (transition.changed) {
    nextGen = transition.incrementGeneration ? nextGen + 1 : nextGen;
    const clearLease = transition.next === 'paused' || transition.next === 'idle';
    const [updatedSim] = await tx
      .update(simulatorStates)
      .set({
        desiredStatus: transition.next,
        ownershipGeneration: nextGen,
        leaseOwner: clearLease ? null : lockedSim.leaseOwner,
        leaseExpiresAt: clearLease ? null : lockedSim.leaseExpiresAt,
        updatedAt: now,
      })
      .where(eq(simulatorStates.matchId, lockedMatch.id))
      .returning({ updatedAt: simulatorStates.updatedAt });
    updatedAt = updatedSim.updatedAt;

    if (transition.next === 'active') {
      await tx
        .update(matches)
        .set({
          matchStatus: 'live',
          currentCycleId: activeCycleId,
          startedAt: lockedMatch.startedAt ?? now,
          updatedAt: now,
        })
        .where(eq(matches.id, lockedMatch.id));

      if (activeCycleId) {
        await tx
          .update(matchCycles)
          .set({ cycleStatus: 'live', startedAt: now })
          .where(eq(matchCycles.id, activeCycleId));

        await tx
          .insert(workItems)
          .values({
            jobType: 'simulator_tick',
            dedupeKey: `simulator_tick:${lockedMatch.id}:gen:${nextGen}:seq:${lockedMatch.lastEventSequence}`,
            payload: {
              matchId: lockedMatch.id,
              publicId: lockedMatch.publicId,
              cycleId: activeCycleId,
              ownershipGeneration: nextGen,
              intervalMs,
              seed,
              scheduledFor: now.toISOString(),
            },
            maxAttempts: 5,
          })
          .onConflictDoNothing();
      }
    }

    await tx.insert(adminAuditLogs).values({
      adminUserId: params.adminUserId,
      action: `simulator.${params.action}`,
      entityType: 'match',
      entityId: lockedMatch.id,
      metadata: {
        publicId: lockedMatch.publicId,
        previousStatus: lockedSim.desiredStatus,
        nextStatus: transition.next,
        ownershipGeneration: nextGen,
        intervalMs,
        seed,
      },
    });
  }

  return {
    matchId: lockedMatch.publicId,
    matchUuid: lockedMatch.id,
    cycleId: activeCycleId,
    cycleNumber: activeCycleNumber,
    simulatorStatus: transition.next,
    intervalMs,
    seed,
    lastSeq: Number(lockedMatch.lastEventSequence),
    ownershipGeneration: nextGen,
    updatedAt: updatedAt.toISOString(),
  };
}

export async function controlMatchSimulation(
  params: {
    matchIdentifier: string;
    action: SimulateAction;
    adminUserId: string;
    intervalMs?: number;
    seed?: number;
  },
  txRunner: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T> = withTransaction
): Promise<SimulateControlResult> {
  return txRunner(tx => controlMatchSimulationTransaction(tx, params));
}
