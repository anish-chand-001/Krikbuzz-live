import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, withTransaction, type DbClient, type DbTx } from '@/database';
import {
  adminAuditLogs,
  deliveries,
  deliveryWickets,
  innings,
  matchCycles,
  matchEvents,
  matchResults,
  matchTeams,
  matchTosses,
  matches,
  players,
  simulatorStates,
  teams,
  venues,
} from '@/database/schema';
import { getFormatConfig, T20_FORMAT } from '@/cricket/domain/FormatConfig';
import {
  canTransitionMatchStatus,
  deriveInningsScorecard,
  formatOversDisplay,
  isMatchTerminal,
  type CanonicalMatchStatus,
} from '@/cricket/engine/matchLifecycle';
import { MATCH_FORMAT_VALUES, MATCH_STATUS_VALUES } from './match-service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MatchDomainError extends Error {
  constructor(
    public readonly code:
      | 'NOT_FOUND'
      | 'VALIDATION_ERROR'
      | 'INVALID_STATE_TRANSITION'
      | 'CONFLICT',
    public readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message);
    this.name = 'MatchDomainError';
  }
}

export const createTeamSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    shortName: z.string().trim().min(2).max(10).transform(s => s.toUpperCase()),
    teamType: z.string().trim().min(1).max(40).default('club'),
    logoUrl: z.string().url().optional().nullable(),
    colorPrimary: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable(),
    colorSecondary: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().nullable(),
  })
  .strict();

export const createPlayerSchema = z
  .object({
    fullName: z.string().trim().min(1).max(150),
    teamId: z.string().uuid().optional().nullable(),
    playingRole: z.enum(['batter', 'bowler', 'all_rounder', 'wicket_keeper']),
    battingStyle: z.string().trim().max(50).optional().nullable(),
    bowlingStyle: z.string().trim().max(50).optional().nullable(),
    jerseyNumber: z.number().int().min(1).max(999).optional().nullable(),
  })
  .strict();

export const createMatchSchema = z
  .object({
    publicId: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9-]+$/i, 'publicId must contain only alphanumeric characters and hyphens'),
    matchName: z.string().trim().min(3).max(200),
    matchFormat: z.enum(MATCH_FORMAT_VALUES).default('t20'),
    source: z.enum(['simulator', 'provider']).default('simulator'),
    team1Id: z.string().uuid(),
    team2Id: z.string().uuid(),
    venueId: z.string().uuid().optional().nullable(),
    scheduledStartAt: z.string().datetime().optional().nullable(),
  })
  .strict()
  .refine(d => d.team1Id !== d.team2Id, {
    message: 'team1Id and team2Id must be distinct teams',
    path: ['team2Id'],
  });

export const updateMatchSchema = z
  .object({
    matchName: z.string().trim().min(3).max(200).optional(),
    matchFormat: z.enum(MATCH_FORMAT_VALUES).optional(),
    venueId: z.string().uuid().optional().nullable(),
    scheduledStartAt: z.string().datetime().optional().nullable(),
  })
  .strict();

export const recordTossSchema = z
  .object({
    winnerTeamId: z.string().uuid(),
    decision: z.enum(['bat_first', 'field_first']),
  })
  .strict();

export const transitionStatusSchema = z
  .object({
    status: z.enum(MATCH_STATUS_VALUES),
    reason: z.string().trim().max(250).optional(),
  })
  .strict();

export async function resolveMatchByIdOrPublicId(client: DbClient | DbTx, matchIdentifier: string) {
  const filter = UUID_REGEX.test(matchIdentifier)
    ? or(eq(matches.id, matchIdentifier), eq(matches.publicId, matchIdentifier))
    : eq(matches.publicId, matchIdentifier);

  const [row] = await client.select().from(matches).where(filter).limit(1);
  return row ?? null;
}

export async function createMatch(
  input: z.infer<typeof createMatchSchema>,
  adminUserId: string
) {
  return withTransaction(async tx => {
    const teamRows = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(inArray(teams.id, [input.team1Id, input.team2Id]));
    if (teamRows.length !== 2) {
      throw new MatchDomainError('VALIDATION_ERROR', 400, 'One or both specified teams do not exist');
    }

    if (input.venueId) {
      const [v] = await tx
        .select({ id: venues.id })
        .from(venues)
        .where(eq(venues.id, input.venueId))
        .limit(1);
      if (!v) {
        throw new MatchDomainError('VALIDATION_ERROR', 400, 'Specified venue does not exist');
      }
    }

    const [created] = await tx
      .insert(matches)
      .values({
        publicId: input.publicId.toLowerCase(),
        matchName: input.matchName,
        matchFormat: input.matchFormat,
        source: input.source,
        matchStatus: 'scheduled',
        venueId: input.venueId ?? null,
        scheduledStartAt: input.scheduledStartAt ? new Date(input.scheduledStartAt) : null,
        lastEventSequence: 0,
      })
      .returning();

    await tx.insert(matchTeams).values([
      { matchId: created.id, teamId: input.team1Id, teamPosition: 1 },
      { matchId: created.id, teamId: input.team2Id, teamPosition: 2 },
    ]);

    const [cycle] = await tx
      .insert(matchCycles)
      .values({ matchId: created.id, cycleNumber: 1, cycleStatus: 'scheduled' })
      .returning({ id: matchCycles.id, cycleNumber: matchCycles.cycleNumber });

    await tx
      .update(matches)
      .set({ currentCycleId: cycle.id })
      .where(eq(matches.id, created.id));

    await tx.insert(innings).values({
      matchId: created.id,
      cycleId: cycle.id,
      inningsNumber: 1,
      battingTeamId: input.team1Id,
      bowlingTeamId: input.team2Id,
      inningsStatus: 'not_started',
    });

    if (input.source === 'simulator') {
      await tx.insert(simulatorStates).values({
        matchId: created.id,
        desiredStatus: 'idle',
        ownershipGeneration: 0,
      });
    }

    await tx.insert(adminAuditLogs).values({
      adminUserId,
      action: 'match.created',
      entityType: 'match',
      entityId: created.id,
      metadata: {
        publicId: created.publicId,
        matchFormat: created.matchFormat,
        source: created.source,
      },
    });

    return {
      id: created.publicId,
      matchUuid: created.id,
      matchName: created.matchName,
      format: created.matchFormat,
      source: created.source,
      status: created.matchStatus,
      cycleId: cycle.id,
      cycleNumber: cycle.cycleNumber,
      lastSeq: 0,
      createdAt: created.createdAt.toISOString(),
    };
  });
}

export async function getMatchDetail(matchIdentifier: string, client: DbClient = db) {
  const m = await resolveMatchByIdOrPublicId(client, matchIdentifier);
  if (!m) {
    throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);
  }

  const teamRows = await client
    .select({
      teamPosition: matchTeams.teamPosition,
      id: teams.id,
      name: teams.name,
      shortName: teams.shortName,
      logoUrl: teams.logoUrl,
    })
    .from(matchTeams)
    .innerJoin(teams, eq(teams.id, matchTeams.teamId))
    .where(eq(matchTeams.matchId, m.id))
    .orderBy(asc(matchTeams.teamPosition));

  const venueRow = m.venueId
    ? (await client.select().from(venues).where(eq(venues.id, m.venueId)).limit(1))[0] ?? null
    : null;

  const inningsRows = m.currentCycleId
    ? await client
        .select()
        .from(innings)
        .where(and(eq(innings.matchId, m.id), eq(innings.cycleId, m.currentCycleId)))
        .orderBy(asc(innings.inningsNumber))
    : [];

  const tossRow = m.currentCycleId
    ? (
        await client
          .select()
          .from(matchTosses)
          .where(and(eq(matchTosses.matchId, m.id), eq(matchTosses.cycleId, m.currentCycleId)))
          .limit(1)
      )[0] ?? null
    : null;

  const resultRow = m.currentCycleId
    ? (
        await client
          .select()
          .from(matchResults)
          .where(and(eq(matchResults.matchId, m.id), eq(matchResults.cycleId, m.currentCycleId)))
          .limit(1)
      )[0] ?? null
    : null;

  const formatCfg = getFormatConfig(m.matchFormat) ?? T20_FORMAT;
  const activeInn = inningsRows[inningsRows.length - 1] ?? null;

  return {
    id: m.publicId,
    matchUuid: m.id,
    matchName: m.matchName,
    format: m.matchFormat,
    source: m.source,
    status: m.matchStatus,
    cycleId: m.currentCycleId,
    lastSeq: Number(m.lastEventSequence),
    venue: venueRow
      ? { id: venueRow.id, name: venueRow.name, city: venueRow.city, country: venueRow.country }
      : null,
    teams: teamRows,
    toss: tossRow
      ? {
          winnerTeamId: tossRow.winnerTeamId,
          decision: tossRow.decision,
          conductedAt: tossRow.conductedAt.toISOString(),
        }
      : null,
    result: resultRow
      ? {
          resultType: resultRow.resultType,
          winnerTeamId: resultRow.winnerTeamId,
          winningMargin: resultRow.winningMargin,
          resultDescription: resultRow.resultDescription,
        }
      : null,
    innings: inningsRows.map(i => ({
      id: i.id,
      inningsNumber: i.inningsNumber,
      battingTeamId: i.battingTeamId,
      bowlingTeamId: i.bowlingTeamId,
      status: i.inningsStatus,
      totalRuns: i.totalRuns,
      totalWickets: i.totalWickets,
      legalBalls: i.legalBalls,
      overs: formatOversDisplay(i.legalBalls, formatCfg.ballsPerOver),
      extrasTotal: i.extrasTotal,
      targetRuns: i.targetRuns,
    })),
    currentInnings: activeInn
      ? {
          inningsNumber: activeInn.inningsNumber,
          battingTeamId: activeInn.battingTeamId,
          bowlingTeamId: activeInn.bowlingTeamId,
          runs: activeInn.totalRuns,
          wickets: activeInn.totalWickets,
          legalBalls: activeInn.legalBalls,
          overs: formatOversDisplay(activeInn.legalBalls, formatCfg.ballsPerOver),
          targetRuns: activeInn.targetRuns,
        }
      : null,
    scheduledStartAt: m.scheduledStartAt ? m.scheduledStartAt.toISOString() : null,
    startedAt: m.startedAt ? m.startedAt.toISOString() : null,
    completedAt: m.completedAt ? m.completedAt.toISOString() : null,
    updatedAt: m.updatedAt.toISOString(),
  };
}

export async function updatePreMatchConfig(
  matchIdentifier: string,
  input: z.infer<typeof updateMatchSchema>,
  adminUserId: string
) {
  return withTransaction(async tx => {
    const m = await resolveMatchByIdOrPublicId(tx, matchIdentifier);
    if (!m) throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

    const [locked] = await tx.select().from(matches).where(eq(matches.id, m.id)).for('update');
    if (locked.lastEventSequence > 0 || locked.matchStatus === 'live' || isMatchTerminal(locked.matchStatus)) {
      throw new MatchDomainError(
        'INVALID_STATE_TRANSITION',
        409,
        'Cannot modify match configuration after play has begun'
      );
    }

    const [updated] = await tx
      .update(matches)
      .set({
        ...(input.matchName !== undefined ? { matchName: input.matchName } : {}),
        ...(input.matchFormat !== undefined ? { matchFormat: input.matchFormat } : {}),
        ...(input.venueId !== undefined ? { venueId: input.venueId } : {}),
        ...(input.scheduledStartAt !== undefined
          ? { scheduledStartAt: input.scheduledStartAt ? new Date(input.scheduledStartAt) : null }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(matches.id, locked.id))
      .returning();

    await tx.insert(adminAuditLogs).values({
      adminUserId,
      action: 'match.updated',
      entityType: 'match',
      entityId: locked.id,
      metadata: { fields: Object.keys(input) },
    });

    return {
      id: updated.publicId,
      matchUuid: updated.id,
      matchName: updated.matchName,
      format: updated.matchFormat,
      status: updated.matchStatus,
      updatedAt: updated.updatedAt.toISOString(),
    };
  });
}

export async function recordMatchToss(
  matchIdentifier: string,
  input: z.infer<typeof recordTossSchema>,
  adminUserId: string
) {
  return withTransaction(async tx => {
    const m = await resolveMatchByIdOrPublicId(tx, matchIdentifier);
    if (!m) throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

    const [locked] = await tx.select().from(matches).where(eq(matches.id, m.id)).for('update');
    if (!locked.currentCycleId) {
      throw new MatchDomainError('INVALID_STATE_TRANSITION', 409, 'Match has no active cycle');
    }
    if (locked.lastEventSequence > 0 || locked.matchStatus === 'live' || isMatchTerminal(locked.matchStatus)) {
      throw new MatchDomainError(
        'INVALID_STATE_TRANSITION',
        409,
        'Cannot record or change toss after play has begun'
      );
    }

    const mTeams = await tx
      .select({ teamId: matchTeams.teamId })
      .from(matchTeams)
      .where(eq(matchTeams.matchId, locked.id));
    if (!mTeams.some(t => t.teamId === input.winnerTeamId)) {
      throw new MatchDomainError('VALIDATION_ERROR', 400, 'Toss winner must be one of the match teams');
    }
    const otherTeam = mTeams.find(t => t.teamId !== input.winnerTeamId)!;

    const battingFirstId = input.decision === 'bat_first' ? input.winnerTeamId : otherTeam.teamId;
    const bowlingFirstId = battingFirstId === input.winnerTeamId ? otherTeam.teamId : input.winnerTeamId;

    const [toss] = await tx
      .insert(matchTosses)
      .values({
        matchId: locked.id,
        cycleId: locked.currentCycleId,
        winnerTeamId: input.winnerTeamId,
        decision: input.decision,
      })
      .returning();

    // Update opening innings batting/bowling teams to reflect toss decision
    await tx
      .update(innings)
      .set({
        battingTeamId: battingFirstId,
        bowlingTeamId: bowlingFirstId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(innings.matchId, locked.id),
          eq(innings.cycleId, locked.currentCycleId),
          eq(innings.inningsNumber, 1)
        )
      );

    await tx
      .update(matches)
      .set({ matchStatus: 'toss_completed', updatedAt: new Date() })
      .where(eq(matches.id, locked.id));

    await tx.insert(adminAuditLogs).values({
      adminUserId,
      action: 'match.toss_recorded',
      entityType: 'match',
      entityId: locked.id,
      metadata: { winnerTeamId: input.winnerTeamId, decision: input.decision },
    });

    return {
      matchId: locked.publicId,
      winnerTeamId: toss.winnerTeamId,
      decision: toss.decision,
      battingFirstTeamId: battingFirstId,
      bowlingFirstTeamId: bowlingFirstId,
      conductedAt: toss.conductedAt.toISOString(),
    };
  });
}

export async function transitionMatchStatus(
  matchIdentifier: string,
  targetStatus: CanonicalMatchStatus,
  adminUserId: string,
  reason?: string
) {
  return withTransaction(async tx => {
    const m = await resolveMatchByIdOrPublicId(tx, matchIdentifier);
    if (!m) throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

    const [locked] = await tx.select().from(matches).where(eq(matches.id, m.id)).for('update');
    if (!canTransitionMatchStatus(locked.matchStatus, targetStatus)) {
      throw new MatchDomainError(
        'INVALID_STATE_TRANSITION',
        409,
        `Cannot transition match from ${locked.matchStatus} to ${targetStatus}`
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(matches)
      .set({
        matchStatus: targetStatus,
        startedAt: targetStatus === 'live' ? (locked.startedAt ?? now) : locked.startedAt,
        completedAt: isMatchTerminal(targetStatus) ? (locked.completedAt ?? now) : locked.completedAt,
        updatedAt: now,
      })
      .where(eq(matches.id, locked.id))
      .returning();

    await tx.insert(adminAuditLogs).values({
      adminUserId,
      action: 'match.status_changed',
      entityType: 'match',
      entityId: locked.id,
      metadata: { from: locked.matchStatus, to: targetStatus, reason: reason ?? null },
    });

    return {
      matchId: updated.publicId,
      previousStatus: locked.matchStatus,
      status: updated.matchStatus,
      updatedAt: updated.updatedAt.toISOString(),
    };
  });
}

/**
 * Derive authoritative match scorecard strictly from persisted `deliveries` + `delivery_wickets`.
 */
export async function getMatchScorecard(matchIdentifier: string, client: DbClient = db) {
  const m = await resolveMatchByIdOrPublicId(client, matchIdentifier);
  if (!m) throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

  const formatCfg = getFormatConfig(m.matchFormat) ?? T20_FORMAT;
  const inningsRows = m.currentCycleId
    ? await client
        .select()
        .from(innings)
        .where(and(eq(innings.matchId, m.id), eq(innings.cycleId, m.currentCycleId)))
        .orderBy(asc(innings.inningsNumber))
    : [];

  if (inningsRows.length === 0) {
    return { matchId: m.publicId, status: m.matchStatus, format: m.matchFormat, innings: [] };
  }

  const inningsIds = inningsRows.map(i => i.id);
  const allDeliveries = await client
    .select()
    .from(deliveries)
    .where(inArray(deliveries.inningsId, inningsIds))
    .orderBy(asc(deliveries.deliveryOrder));

  const deliveryIds = allDeliveries.map(d => d.id);
  const wicketRows =
    deliveryIds.length > 0
      ? await client
          .select()
          .from(deliveryWickets)
          .where(inArray(deliveryWickets.deliveryId, deliveryIds))
      : [];
  const wicketByDelivery = new Map(wicketRows.map(w => [w.deliveryId, w]));

  const playerIds = new Set<string>();
  for (const d of allDeliveries) {
    playerIds.add(d.batterId);
    playerIds.add(d.nonStrikerId);
    playerIds.add(d.bowlerId);
  }
  const playerRows =
    playerIds.size > 0
      ? await client
          .select({ id: players.id, fullName: players.fullName })
          .from(players)
          .where(inArray(players.id, Array.from(playerIds)))
      : [];
  const playerNameMap = new Map(playerRows.map(p => [p.id, p.fullName]));

  const teamIds = Array.from(new Set(inningsRows.flatMap(i => [i.battingTeamId, i.bowlingTeamId])));
  const teamRows = await client
    .select({ id: teams.id, name: teams.name, shortName: teams.shortName })
    .from(teams)
    .where(inArray(teams.id, teamIds));
  const teamMap = new Map(teamRows.map(t => [t.id, t]));

  const resultRow = m.currentCycleId
    ? (
        await client
          .select()
          .from(matchResults)
          .where(and(eq(matchResults.matchId, m.id), eq(matchResults.cycleId, m.currentCycleId)))
          .limit(1)
      )[0] ?? null
    : null;

  return {
    matchId: m.publicId,
    matchUuid: m.id,
    matchName: m.matchName,
    format: m.matchFormat,
    status: m.matchStatus,
    lastSeq: Number(m.lastEventSequence),
    result: resultRow
      ? {
          resultType: resultRow.resultType,
          winnerTeamId: resultRow.winnerTeamId,
          winningMargin: resultRow.winningMargin,
          resultDescription: resultRow.resultDescription,
        }
      : null,
    innings: inningsRows.map(inn => {
      const innDeliveries = allDeliveries
        .filter(d => d.inningsId === inn.id)
        .map(d => {
          const w = wicketByDelivery.get(d.id);
          return {
            deliveryOrder: d.deliveryOrder,
            overNumber: d.overNumber,
            deliveryNumber: d.deliveryNumber,
            legalBallInOver: d.legalBallInOver,
            batterId: d.batterId,
            nonStrikerId: d.nonStrikerId,
            bowlerId: d.bowlerId,
            runsBatter: d.runsBatter,
            wides: d.wides,
            noBalls: d.noBalls,
            byes: d.byes,
            legByes: d.legByes,
            penaltyRuns: d.penaltyRuns,
            totalRuns: d.totalRuns,
            bowlerConcededRuns: d.bowlerConcededRuns,
            isLegal: d.isLegal,
            isFreeHit: d.isFreeHit,
            wicket: w
              ? {
                  dismissedPlayerId: w.dismissedPlayerId,
                  dismissalType: w.dismissalType,
                  fielderId: w.fielderId,
                  bowlerCredited: w.bowlerCredited,
                }
              : null,
          };
        });

      const derived = deriveInningsScorecard(innDeliveries, formatCfg);
      const batTeam = teamMap.get(inn.battingTeamId);
      const bowlTeam = teamMap.get(inn.bowlingTeamId);

      return {
        inningsId: inn.id,
        inningsNumber: inn.inningsNumber,
        status: inn.inningsStatus,
        targetRuns: inn.targetRuns,
        battingTeam: batTeam ?? { id: inn.battingTeamId, name: 'Team', shortName: 'TM' },
        bowlingTeam: bowlTeam ?? { id: inn.bowlingTeamId, name: 'Team', shortName: 'TM' },
        ...derived,
        batters: derived.batters.map(b => ({ ...b, name: playerNameMap.get(b.playerId) ?? 'Batter' })),
        bowlers: derived.bowlers.map(bw => ({ ...bw, name: playerNameMap.get(bw.playerId) ?? 'Bowler' })),
        fallOfWickets: derived.fallOfWickets.map(f => ({
          ...f,
          dismissedPlayerName: playerNameMap.get(f.dismissedPlayerId) ?? 'Batter',
        })),
      };
    }),
  };
}

export async function getMatchTimeline(
  matchIdentifier: string,
  limit = 100,
  client: DbClient = db
) {
  const m = await resolveMatchByIdOrPublicId(client, matchIdentifier);
  if (!m) throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

  const boundedLimit = Math.min(Math.max(1, limit), 200);
  const events = await client
    .select({
      id: matchEvents.id,
      cycleId: matchEvents.cycleId,
      sequence: matchEvents.sequence,
      eventType: matchEvents.eventType,
      payload: matchEvents.payload,
      createdAt: matchEvents.createdAt,
    })
    .from(matchEvents)
    .where(eq(matchEvents.matchId, m.id))
    .orderBy(desc(matchEvents.sequence))
    .limit(boundedLimit);

  return {
    matchId: m.publicId,
    lastSeq: Number(m.lastEventSequence),
    events: events.map(e => ({
      ...e,
      sequence: Number(e.sequence),
      createdAt: e.createdAt.toISOString(),
    })),
  };
}
