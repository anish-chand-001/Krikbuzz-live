import { and, desc, eq, sql } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
import { pointsLedger, users } from '@/database/schema';
import { MatchDomainError, resolveMatchByIdOrPublicId } from './match-management-service';

/**
 * Match leaderboard computed directly from authoritative `points_ledger` joined
 * with `prediction_results` and `users.name` (never exposes emails or hashes).
 * Deterministic tie-breaking: points DESC, exact DESC, userId ASC.
 */
export async function getMatchLeaderboard(
  matchIdentifier: string,
  options?: { limit?: number },
  client: DbClient = db
) {
  const m = await resolveMatchByIdOrPublicId(client, matchIdentifier);
  if (!m) throw new MatchDomainError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

  const limit = Math.min(Math.max(1, options?.limit ?? 50), 100);
  if (!m.currentCycleId) {
    return { matchId: m.publicId, cycleId: null, entries: [] };
  }

  const rows = await client.execute(sql`
    SELECT
      u.id AS "userId",
      u.name AS "displayName",
      COALESCE(SUM(pl.points_delta), 0)::int AS "points",
      COUNT(DISTINCT pr.id) FILTER (WHERE pr.result_type = 'exact')::int AS "exactCount",
      COUNT(DISTINCT pr.id)::int AS "settledCount"
    FROM prediction_rounds r
    INNER JOIN predictions p ON p.prediction_round_id = r.id
    INNER JOIN users u ON u.id = p.user_id
    LEFT JOIN prediction_results pr ON pr.prediction_id = p.id
    LEFT JOIN points_ledger pl
      ON pl.match_id = ${m.id}
      AND pl.cycle_id = ${m.currentCycleId}
      AND pl.user_id = u.id
    WHERE r.match_id = ${m.id} AND r.cycle_id = ${m.currentCycleId}
    GROUP BY u.id, u.name
    ORDER BY "points" DESC, "exactCount" DESC, "settledCount" ASC, u.id ASC
    LIMIT ${limit}
  `);

  const entries = (
    rows.rows as Array<{
      userId: string;
      displayName: string;
      points: number;
      exactCount: number;
      settledCount: number;
    }>
  ).map((r, i) => ({
    rank: i + 1,
    userId: r.userId,
    displayName: r.displayName,
    points: Number(r.points),
    correctCount: Number(r.exactCount),
    settledCount: Number(r.settledCount),
  }));

  return {
    matchId: m.publicId,
    cycleId: m.currentCycleId,
    entries,
  };
}

export async function getGlobalLeaderboard(
  options?: { limit?: number; offset?: number },
  client: DbClient = db
) {
  const limit = Math.min(Math.max(1, options?.limit ?? 50), 100);
  const offset = Math.max(0, options?.offset ?? 0);

  const rows = await client.execute(sql`
    SELECT
      u.id AS "userId",
      u.name AS "displayName",
      COALESCE(SUM(pl.points_delta), 0)::int AS "points",
      COUNT(DISTINCT pl.match_id)::int AS "matchesPlayed",
      COUNT(pl.id)::int AS "awardsCount"
    FROM points_ledger pl
    INNER JOIN matches m ON m.id = pl.match_id
    INNER JOIN users u ON u.id = pl.user_id
    WHERE m.is_demo = false AND m.source = 'provider'
    GROUP BY u.id, u.name
    ORDER BY "points" DESC, "matchesPlayed" DESC, u.id ASC
    LIMIT ${limit} OFFSET ${offset}
  `);

  const entries = (
    rows.rows as Array<{
      userId: string;
      displayName: string;
      points: number;
      matchesPlayed: number;
      awardsCount: number;
    }>
  ).map((r, i) => ({
    rank: offset + i + 1,
    userId: r.userId,
    displayName: r.displayName,
    points: Number(r.points),
    matchesPlayed: Number(r.matchesPlayed),
    awardsCount: Number(r.awardsCount),
  }));

  return { entries, pagination: { limit, offset } };
}

export async function getUserPointsLedger(userId: string, limit = 50, client: DbClient = db) {
  const boundedLimit = Math.min(Math.max(1, limit), 100);
  const entries = await client
    .select({
      id: pointsLedger.id,
      matchId: pointsLedger.matchId,
      cycleId: pointsLedger.cycleId,
      sourceType: pointsLedger.sourceType,
      sourceId: pointsLedger.sourceId,
      pointsDelta: pointsLedger.pointsDelta,
      reason: pointsLedger.reason,
      createdAt: pointsLedger.createdAt,
    })
    .from(pointsLedger)
    .where(and(eq(pointsLedger.userId, userId)))
    .orderBy(desc(pointsLedger.createdAt))
    .limit(boundedLimit);

  const [sumRow] = await client
    .select({ total: sql<number>`COALESCE(SUM(${pointsLedger.pointsDelta}), 0)::int` })
    .from(pointsLedger)
    .where(eq(pointsLedger.userId, userId));

  return {
    totalPoints: Number(sumRow?.total ?? 0),
    entries: entries.map(e => ({ ...e, createdAt: e.createdAt.toISOString() })),
  };
}
