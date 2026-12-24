import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbClient } from '@/database';
import { innings, matchCycles, matchTeams, matches, teams } from '@/database/schema';
import { formatOvers } from '@/cricket/engine/scoringEngine';

export const MATCH_STATUS_VALUES = [
  'scheduled',
  'ready',
  'toss_completed',
  'live',
  'innings_break',
  'super_over_pending',
  'super_over_in_progress',
  'interrupted',
  'completed',
  'abandoned',
  'no_result',
] as const;

export const MATCH_FORMAT_VALUES = ['t10', 't20', 'odi', 't50', 'test'] as const;

export const listMatchesQuerySchema = z.object({
  status: z.enum(MATCH_STATUS_VALUES).optional(),
  format: z.enum(MATCH_FORMAT_VALUES).optional(),
  sort: z.enum(['scheduled_start_at', 'updated_at', 'last_event_sequence']).default('scheduled_start_at'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export type ListMatchesQuery = z.infer<typeof listMatchesQuerySchema>;

export interface MatchSummary {
  id: string; // public_id (e.g. 'demo')
  matchUuid: string;
  matchName: string;
  cycleId: string | null;
  cycleNumber: number | null;
  lastSeq: number;
  format: (typeof MATCH_FORMAT_VALUES)[number];
  source: 'simulator' | 'provider';
  status: (typeof MATCH_STATUS_VALUES)[number];
  currentInnings: number | null;
  teams: Array<{ id: string; name: string; shortName: string; logoUrl: string | null }>;
  battingTeamId: string | null;
  bowlingTeamId: string | null;
  target: number | null;
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
  } | null;
  scheduledStartAt: string | null;
  updatedAt: string;
}

export interface ListMatchesResult {
  matches: MatchSummary[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Paginated, filtered, N+1-free public match listing query.
 * Never selects or exposes `simulator_states`, lease owners, or admin fields.
 */
export async function listMatches(
  query: ListMatchesQuery,
  client: DbClient = db
): Promise<ListMatchesResult> {
  const conditions = [];
  if (query.status) {
    conditions.push(eq(matches.matchStatus, query.status));
  }
  if (query.format) {
    conditions.push(eq(matches.matchFormat, query.format));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const sortCol =
    query.sort === 'updated_at'
      ? matches.updatedAt
      : query.sort === 'last_event_sequence'
        ? matches.lastEventSequence
        : matches.scheduledStartAt;
  const orderExpr = query.order === 'asc' ? asc(sortCol) : desc(sortCol);

  const offset = (query.page - 1) * query.pageSize;

  const [countRow] = await client
    .select({ total: sql<number>`count(*)::int` })
    .from(matches)
    .where(whereClause);

  const total = Number(countRow?.total ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.pageSize);

  const matchRows = await client
    .select({
      id: matches.id,
      publicId: matches.publicId,
      matchName: matches.matchName,
      matchFormat: matches.matchFormat,
      source: matches.source,
      matchStatus: matches.matchStatus,
      currentCycleId: matches.currentCycleId,
      lastEventSequence: matches.lastEventSequence,
      scheduledStartAt: matches.scheduledStartAt,
      updatedAt: matches.updatedAt,
    })
    .from(matches)
    .where(whereClause)
    .orderBy(orderExpr, asc(matches.publicId))
    .limit(query.pageSize)
    .offset(offset);

  if (matchRows.length === 0) {
    return {
      matches: [],
      pagination: { page: query.page, pageSize: query.pageSize, total, totalPages },
    };
  }

  const matchIds = matchRows.map(m => m.id);
  const cycleIds = matchRows.map(m => m.currentCycleId).filter((id): id is string => id !== null);

  // Batch 1: Teams for all returned matches (1 query)
  const teamRows = await client
    .select({
      matchId: matchTeams.matchId,
      teamPosition: matchTeams.teamPosition,
      id: teams.id,
      name: teams.name,
      shortName: teams.shortName,
      logoUrl: teams.logoUrl,
    })
    .from(matchTeams)
    .innerJoin(teams, eq(teams.id, matchTeams.teamId))
    .where(inArray(matchTeams.matchId, matchIds))
    .orderBy(asc(matchTeams.teamPosition));

  const teamsByMatch = new Map<string, MatchSummary['teams']>();
  for (const r of teamRows) {
    const arr = teamsByMatch.get(r.matchId) ?? [];
    arr.push({ id: r.id, name: r.name, shortName: r.shortName, logoUrl: r.logoUrl });
    teamsByMatch.set(r.matchId, arr);
  }

  // Batch 2: Active cycles (1 query)
  const cycleNumberById = new Map<string, number>();
  if (cycleIds.length > 0) {
    const cycleRows = await client
      .select({ id: matchCycles.id, cycleNumber: matchCycles.cycleNumber })
      .from(matchCycles)
      .where(inArray(matchCycles.id, cycleIds));
    for (const c of cycleRows) {
      cycleNumberById.set(c.id, Number(c.cycleNumber));
    }
  }

  // Batch 3: Latest innings for active cycles (1 query)
  const latestInningsByCycle = new Map<
    string,
    {
      inningsNumber: number;
      battingTeamId: string;
      bowlingTeamId: string;
      totalRuns: number;
      totalWickets: number;
      legalBalls: number;
      targetRuns: number | null;
    }
  >();

  if (cycleIds.length > 0) {
    const inningsRows = await client
      .select({
        cycleId: innings.cycleId,
        inningsNumber: innings.inningsNumber,
        battingTeamId: innings.battingTeamId,
        bowlingTeamId: innings.bowlingTeamId,
        totalRuns: innings.totalRuns,
        totalWickets: innings.totalWickets,
        legalBalls: innings.legalBalls,
        targetRuns: innings.targetRuns,
      })
      .from(innings)
      .where(inArray(innings.cycleId, cycleIds))
      .orderBy(desc(innings.inningsNumber));

    for (const inn of inningsRows) {
      if (!latestInningsByCycle.has(inn.cycleId)) {
        latestInningsByCycle.set(inn.cycleId, {
          inningsNumber: Number(inn.inningsNumber),
          battingTeamId: inn.battingTeamId,
          bowlingTeamId: inn.bowlingTeamId,
          totalRuns: Number(inn.totalRuns),
          totalWickets: Number(inn.totalWickets),
          legalBalls: Number(inn.legalBalls),
          targetRuns: inn.targetRuns !== null ? Number(inn.targetRuns) : null,
        });
      }
    }
  }

  const summaries: MatchSummary[] = matchRows.map(m => {
    const inn = m.currentCycleId ? latestInningsByCycle.get(m.currentCycleId) : undefined;
    const runRate =
      inn && inn.legalBalls > 0
        ? Math.round((inn.totalRuns / (inn.legalBalls / 6)) * 100) / 100
        : 0;

    return {
      id: m.publicId,
      matchUuid: m.id,
      matchName: m.matchName,
      cycleId: m.currentCycleId,
      cycleNumber: m.currentCycleId ? (cycleNumberById.get(m.currentCycleId) ?? null) : null,
      lastSeq: Number(m.lastEventSequence),
      format: m.matchFormat,
      source: m.source,
      status: m.matchStatus,
      currentInnings: inn?.inningsNumber ?? null,
      teams: teamsByMatch.get(m.id) ?? [],
      battingTeamId: inn?.battingTeamId ?? null,
      bowlingTeamId: inn?.bowlingTeamId ?? null,
      target: inn?.targetRuns ?? null,
      score: inn
        ? {
            runs: inn.totalRuns,
            wickets: inn.totalWickets,
            legalBalls: inn.legalBalls,
            overs: formatOvers(inn.legalBalls),
            runRate,
          }
        : null,
      scheduledStartAt: m.scheduledStartAt ? m.scheduledStartAt.toISOString() : null,
      updatedAt: m.updatedAt.toISOString(),
    };
  });

  return {
    matches: summaries,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages,
    },
  };
}
