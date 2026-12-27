/**
 * Shared authoritative Cricket Intelligence Service.
 * Consumed by BOTH AI Cricket Analyst and Multilingual AI Ask the Match.
 * Strictly read-only — never mutates match state, deliveries, or scores.
 */

import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
import {
  aiCommentary,
  deliveries,
  deliveryWickets,
  innings,
  matchCycles,
  matchResults,
  matchSquads,
  matchTeams,
  matchTosses,
  matches,
  players,
  teams,
  venues,
} from '@/database/schema';
import { resolveMatchByIdOrPublicId } from '@/server/services/match-management-service';
import { getCachedValue, setCachedValue } from '@/server/redis/redis-cache';
import { redisKeys } from '@/server/redis/redis-keys';
import { redisMetrics } from '@/server/redis/redis-metrics';
import {
  buildInningsIntelligence,
  computeStateHash,
  computeTeamComparison,
  computeTopScorers,
  computeTopWicketTakers,
} from './analytics';
import type {
  HistoricalMatchSummary,
  IntelligenceDeliveryFact,
  IntelligencePlayer,
  IntelligenceTeam,
  MatchIntelligenceSnapshot,
} from './types';

export class CricketIntelligenceError extends Error {
  constructor(
    public readonly code: 'MATCH_NOT_FOUND' | 'INVALID_MATCH_ID',
    public readonly status: 400 | 404,
    message: string
  ) {
    super(message);
    this.name = 'CricketIntelligenceError';
  }
}

export interface LoadIntelligenceOptions {
  includeCommentary?: boolean;
  commentaryLimit?: number;
  bypassCache?: boolean;
}

const CONTEXT_VERSION = '2.0';
const SNAPSHOT_CACHE_TTL_MS = 2_500;
const SNAPSHOT_CACHE_MAX_ENTRIES = 64;

interface CachedSnapshotEntry {
  snapshot: MatchIntelligenceSnapshot;
  storedAt: number;
  lastSeq: number;
  cycleId: string | null;
}

const snapshotCache = new Map<string, CachedSnapshotEntry>();

export function invalidateIntelligenceCache(matchIdentifier?: string): void {
  if (!matchIdentifier) {
    snapshotCache.clear();
    return;
  }
  const needle = matchIdentifier.trim().toLowerCase();
  for (const [key, entry] of snapshotCache.entries()) {
    if (
      key.toLowerCase().startsWith(`${needle}:`) ||
      entry.snapshot.match.id.toLowerCase() === needle ||
      entry.snapshot.match.uuid.toLowerCase() === needle
    ) {
      snapshotCache.delete(key);
    }
  }
}

/**
 * Load a single consistent, authoritative match intelligence snapshot from PostgreSQL.
 * Uses batched queries to eliminate N+1 reads and a bounded short-TTL cache keyed by
 * match identifier & verified against `(lastSeq, cycleId)` when cached.
 */
export async function getMatchIntelligenceSnapshot(
  matchIdentifier: string,
  client: DbClient = db,
  options: LoadIntelligenceOptions = {}
): Promise<MatchIntelligenceSnapshot> {
  const cleanId = matchIdentifier.trim();
  if (!cleanId) {
    throw new CricketIntelligenceError('INVALID_MATCH_ID', 400, 'Match identifier is required.');
  }

  const cacheKey = `${cleanId.toLowerCase()}:${options.includeCommentary !== false ? 'c' : 'n'}:${options.commentaryLimit ?? 3}`;
  if (!options.bypassCache && client === db) {
    const cached = snapshotCache.get(cacheKey);
    if (cached && Date.now() - cached.storedAt <= SNAPSHOT_CACHE_TTL_MS) {
      const ageMs = Math.max(0, Date.now() - cached.storedAt);
      return {
        ...cached.snapshot,
        contextVersion: CONTEXT_VERSION,
        freshness: {
          ageMs,
          staleAfterMs: SNAPSHOT_CACHE_TTL_MS,
          isStale: false,
          source: 'cache',
        },
      };
    }
  }

  const m = await resolveMatchByIdOrPublicId(client, cleanId);
  if (!m) {
    throw new CricketIntelligenceError('MATCH_NOT_FOUND', 404, `Match "${cleanId}" was not found.`);
  }

  // Optional Redis L2 cache keyed strictly by (matchUuid, cycleId, lastSeq, version)
  const l2Key =
    client === db && m.currentCycleId
      ? redisKeys.aiContext(
          m.id,
          m.currentCycleId,
          Number(m.lastEventSequence),
          CONTEXT_VERSION
        )
      : null;
  if (!options.bypassCache && l2Key && options.includeCommentary !== false) {
    const l2Hit = await getCachedValue<MatchIntelligenceSnapshot>(l2Key, {
      bucket: 'ai_context',
      version: 2,
      validate: (v): v is MatchIntelligenceSnapshot =>
        Boolean(
          v &&
            typeof v === 'object' &&
            'match' in v &&
            (v as MatchIntelligenceSnapshot).match?.uuid === m.id &&
            (v as MatchIntelligenceSnapshot).match?.cycleId === m.currentCycleId &&
            (v as MatchIntelligenceSnapshot).match?.lastSeq === Number(m.lastEventSequence)
        ),
    });
    if (l2Hit) {
      redisMetrics.aiContextHit();
      return {
        ...l2Hit,
        contextVersion: CONTEXT_VERSION,
        freshness: {
          ageMs: 0,
          staleAfterMs: 30_000,
          isStale: false,
          source: 'cache',
        },
      };
    }
    redisMetrics.aiContextMiss();
  }

  const [teamRows, venueRows, cycleRows, squadRows, inningsRows, tossRows, resultRows, commentaryRows] =
    await Promise.all([
      client
        .select({
          teamPosition: matchTeams.teamPosition,
          id: teams.id,
          name: teams.name,
          shortName: teams.shortName,
        })
        .from(matchTeams)
        .innerJoin(teams, eq(teams.id, matchTeams.teamId))
        .where(eq(matchTeams.matchId, m.id))
        .orderBy(asc(matchTeams.teamPosition)),
      m.venueId
        ? client
            .select({
              name: venues.name,
              city: venues.city,
              country: venues.country,
              pitchType: venues.pitchType,
            })
            .from(venues)
            .where(eq(venues.id, m.venueId))
            .limit(1)
        : Promise.resolve([]),
      m.currentCycleId
        ? client
            .select({ cycleNumber: matchCycles.cycleNumber })
            .from(matchCycles)
            .where(eq(matchCycles.id, m.currentCycleId))
            .limit(1)
        : Promise.resolve([]),
      client
        .select({
          id: players.id,
          fullName: players.fullName,
          teamId: matchSquads.teamId,
          playingRole: players.playingRole,
          battingOrder: matchSquads.battingOrder,
          isCaptain: matchSquads.isCaptain,
          isWicketkeeper: matchSquads.isWicketkeeper,
        })
        .from(matchSquads)
        .innerJoin(players, eq(players.id, matchSquads.playerId))
        .where(eq(matchSquads.matchId, m.id)),
      m.currentCycleId
        ? client
            .select()
            .from(innings)
            .where(and(eq(innings.matchId, m.id), eq(innings.cycleId, m.currentCycleId)))
            .orderBy(asc(innings.inningsNumber))
        : Promise.resolve([]),
      m.currentCycleId
        ? client
            .select()
            .from(matchTosses)
            .where(and(eq(matchTosses.matchId, m.id), eq(matchTosses.cycleId, m.currentCycleId)))
            .limit(1)
        : Promise.resolve([]),
      m.currentCycleId
        ? client
            .select()
            .from(matchResults)
            .where(and(eq(matchResults.matchId, m.id), eq(matchResults.cycleId, m.currentCycleId)))
            .limit(1)
        : Promise.resolve([]),
      options.includeCommentary === false
        ? Promise.resolve([])
        : client
            .select({
              headline: aiCommentary.headline,
              text: aiCommentary.commentaryText,
              category: aiCommentary.category,
              createdAt: aiCommentary.createdAt,
            })
            .from(aiCommentary)
            .where(eq(aiCommentary.matchId, m.id))
            .orderBy(desc(aiCommentary.createdAt))
            .limit(options.commentaryLimit ?? 3),
    ]);

  const intelligenceTeams: IntelligenceTeam[] = teamRows.map(t => ({
    id: t.id,
    name: t.name,
    shortName: t.shortName,
    position: t.teamPosition,
  }));
  const teamMap = new Map(intelligenceTeams.map(t => [t.id, t]));

  const inningsIds = inningsRows.map(i => i.id);
  const allDeliveries = inningsIds.length
    ? await client
        .select()
        .from(deliveries)
        .where(inArray(deliveries.inningsId, inningsIds))
        .orderBy(asc(deliveries.deliveryOrder))
    : [];

  const deliveryIds = allDeliveries.map(d => d.id);
  const allWickets = deliveryIds.length
    ? await client
        .select()
        .from(deliveryWickets)
        .where(inArray(deliveryWickets.deliveryId, deliveryIds))
    : [];
  const wicketByDelivery = new Map(allWickets.map(w => [w.deliveryId, w]));

  // Resolve all players referenced in squads OR deliveries in one batched query
  const playerIds = new Set<string>(squadRows.map(s => s.id));
  for (const d of allDeliveries) {
    playerIds.add(d.batterId);
    playerIds.add(d.nonStrikerId);
    playerIds.add(d.bowlerId);
  }
  for (const w of allWickets) {
    playerIds.add(w.dismissedPlayerId);
  }

  const playerRows = playerIds.size
    ? await client
        .select({
          id: players.id,
          fullName: players.fullName,
          teamId: players.teamId,
          playingRole: players.playingRole,
        })
        .from(players)
        .where(inArray(players.id, Array.from(playerIds)))
    : [];

  const playerNameMap = new Map(playerRows.map(p => [p.id, p.fullName]));
  const playerTeamMap = new Map<string, string | null>(playerRows.map(p => [p.id, p.teamId]));
  for (const s of squadRows) {
    playerNameMap.set(s.id, s.fullName);
    playerTeamMap.set(s.id, s.teamId);
  }

  // Fallback: if match_squads isn't populated, include team roster players for entity resolution
  let squads: IntelligencePlayer[] = squadRows.map(s => ({
    id: s.id,
    fullName: s.fullName,
    teamId: s.teamId,
    playingRole: s.playingRole,
    battingOrder: s.battingOrder,
    isCaptain: s.isCaptain,
    isWicketkeeper: s.isWicketkeeper,
  }));

  if (squads.length === 0 && intelligenceTeams.length > 0) {
    const teamIds = intelligenceTeams.map(t => t.id);
    const rosterRows = await client
      .select({
        id: players.id,
        fullName: players.fullName,
        teamId: players.teamId,
        playingRole: players.playingRole,
      })
      .from(players)
      .where(inArray(players.teamId, teamIds));
    squads = rosterRows.map(p => ({
      id: p.id,
      fullName: p.fullName,
      teamId: p.teamId,
      playingRole: p.playingRole,
      battingOrder: null,
      isCaptain: false,
      isWicketkeeper: false,
    }));
    for (const p of rosterRows) {
      playerNameMap.set(p.id, p.fullName);
      playerTeamMap.set(p.id, p.teamId);
    }
  }

  // Group deliveries by innings
  const deliveriesByInnings = new Map<string, IntelligenceDeliveryFact[]>();
  for (const d of allDeliveries) {
    const w = wicketByDelivery.get(d.id);
    const fact: IntelligenceDeliveryFact = {
      id: d.id,
      deliveryOrder: d.deliveryOrder,
      overNumber: d.overNumber,
      deliveryNumber: d.deliveryNumber,
      legalBallInOver: d.legalBallInOver,
      batterId: d.batterId,
      batterName: playerNameMap.get(d.batterId) ?? 'Unknown',
      nonStrikerId: d.nonStrikerId,
      nonStrikerName: playerNameMap.get(d.nonStrikerId) ?? 'Unknown',
      bowlerId: d.bowlerId,
      bowlerName: playerNameMap.get(d.bowlerId) ?? 'Unknown',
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
            dismissedPlayerName: playerNameMap.get(w.dismissedPlayerId) ?? 'Unknown',
            dismissalType: w.dismissalType,
            fielderId: w.fielderId,
            bowlerCredited: w.bowlerCredited,
          }
        : null,
    };
    const arr = deliveriesByInnings.get(d.inningsId) ?? [];
    arr.push(fact);
    deliveriesByInnings.set(d.inningsId, arr);
  }

  const inningsIntelligence = inningsRows.map(inn => {
    const battingTeam = teamMap.get(inn.battingTeamId) ?? {
      id: inn.battingTeamId,
      name: 'Batting Team',
      shortName: 'BAT',
      position: 1,
    };
    const bowlingTeam = teamMap.get(inn.bowlingTeamId) ?? {
      id: inn.bowlingTeamId,
      name: 'Bowling Team',
      shortName: 'BOW',
      position: 2,
    };
    return buildInningsIntelligence({
      id: inn.id,
      inningsNumber: inn.inningsNumber,
      status: inn.inningsStatus,
      format: m.matchFormat,
      battingTeam,
      bowlingTeam,
      target: inn.targetRuns,
      deliveries: deliveriesByInnings.get(inn.id) ?? [],
      playerTeamMap,
      playerNameMap,
      squadBowlerIds: squads
        .filter(s => s.teamId === bowlingTeam.id && /bowl|all/i.test(s.playingRole))
        .map(s => s.id),
    });
  });

  const currentInnings =
    inningsIntelligence.find(i => i.status === 'in_progress')
    ?? inningsIntelligence.at(-1)
    ?? null;

  const resultRow = resultRows[0] ?? null;
  const tossRow = tossRows[0] ?? null;
  const venueRow = venueRows[0] ?? null;

  const teamComparison = computeTeamComparison(
    intelligenceTeams,
    inningsIntelligence,
    resultRow?.resultDescription ?? null
  );

  const stateHash = computeStateHash({
    matchUuid: m.id,
    cycleId: m.currentCycleId,
    status: m.matchStatus,
    lastSeq: Number(m.lastEventSequence),
    innings: inningsIntelligence,
  });

  const snapshot: MatchIntelligenceSnapshot = {
    match: {
      id: m.publicId,
      uuid: m.id,
      name: m.matchName,
      format: m.matchFormat,
      source: m.source,
      status: m.matchStatus,
      cycleId: m.currentCycleId,
      cycleNumber: cycleRows[0]?.cycleNumber ?? null,
      lastSeq: Number(m.lastEventSequence),
      venue: venueRow,
      toss: tossRow
        ? {
            winnerTeamName: teamMap.get(tossRow.winnerTeamId)?.name ?? 'Unknown Team',
            decision: tossRow.decision,
          }
        : null,
      result: resultRow
        ? {
            resultType: resultRow.resultType,
            winnerTeamId: resultRow.winnerTeamId,
            winnerTeamName: resultRow.winnerTeamId ? (teamMap.get(resultRow.winnerTeamId)?.name ?? null) : null,
            winningMargin: resultRow.winningMargin,
            resultDescription: resultRow.resultDescription,
          }
        : null,
      startedAt: m.startedAt ? m.startedAt.toISOString() : null,
      completedAt: m.completedAt ? m.completedAt.toISOString() : null,
      updatedAt: m.updatedAt.toISOString(),
    },
    teams: intelligenceTeams,
    squads,
    innings: inningsIntelligence,
    currentInnings,
    teamComparison,
    latestCommentary: commentaryRows.map(c => ({
      headline: c.headline,
      text: c.text,
      category: c.category,
      createdAt: c.createdAt.toISOString(),
    })),
    stateHash,
    capturedAt: new Date().toISOString(),
    contextVersion: CONTEXT_VERSION,
    freshness: {
      ageMs: 0,
      staleAfterMs: SNAPSHOT_CACHE_TTL_MS,
      isStale: false,
      source: 'db',
    },
  };

  if (client === db) {
    if (snapshotCache.size >= SNAPSHOT_CACHE_MAX_ENTRIES) {
      const oldestKey = snapshotCache.keys().next().value;
      if (oldestKey) snapshotCache.delete(oldestKey);
    }
    snapshotCache.set(cacheKey, {
      snapshot,
      storedAt: Date.now(),
      lastSeq: snapshot.match.lastSeq,
      cycleId: snapshot.match.cycleId,
    });
    if (l2Key && options.includeCommentary !== false) {
      void setCachedValue(l2Key, snapshot, {
        bucket: 'ai_context',
        ttlSeconds: snapshot.match.status === 'completed' ? 300 : 15,
        version: 2,
      });
    }
  }

  return snapshot;
}

/**
 * Retrieve the most recent completed match (excluding the given match UUID)
 * for historical questions like "kal ke match mein kisne sabse zyada run banaye?".
 */
export async function getLatestCompletedMatchSummary(
  excludeMatchUuid?: string,
  client: DbClient = db
): Promise<HistoricalMatchSummary | null> {
  const conditions = [eq(matches.matchStatus, 'completed')];
  if (excludeMatchUuid) conditions.push(ne(matches.id, excludeMatchUuid));

  const [completed] = await client
    .select({ publicId: matches.publicId })
    .from(matches)
    .where(and(...conditions))
    .orderBy(desc(matches.completedAt), desc(matches.updatedAt))
    .limit(1);

  if (!completed) return null;

  const snap = await getMatchIntelligenceSnapshot(completed.publicId, client, {
    includeCommentary: false,
  });

  const allBatters = snap.innings.flatMap(inn =>
    inn.batters.map(b => ({ ...b, teamShortName: inn.battingTeamShortName }))
  );
  const allBowlers = snap.innings.flatMap(inn =>
    inn.bowlers.map(bw => ({ ...bw, teamShortName: inn.bowlingTeamShortName }))
  );

  const topBat = computeTopScorers(allBatters).map(b => {
    const found = allBatters.find(x => x.playerId === b.playerId);
    return {
      name: b.name,
      teamShortName: found?.teamShortName ?? '',
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
    };
  });

  const topBowl = computeTopWicketTakers(allBowlers).map(bw => {
    const found = allBowlers.find(x => x.playerId === bw.playerId);
    return {
      name: bw.name,
      teamShortName: found?.teamShortName ?? '',
      wickets: bw.wickets,
      runsConceded: bw.runsConceded,
      overs: bw.overs,
    };
  });

  return {
    matchId: snap.match.id,
    matchName: snap.match.name,
    format: snap.match.format,
    status: snap.match.status,
    completedAt: snap.match.completedAt,
    resultDescription: snap.match.result?.resultDescription ?? null,
    teams: snap.teamComparison.teams.map(t => ({
      name: t.name,
      shortName: t.shortName,
      runs: t.runs,
      wickets: t.wicketsLost,
      overs: t.overs,
    })),
    topScorers: topBat,
    topBowlers: topBowl,
  };
}
