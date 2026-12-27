import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { jsonError } from '@/server/http/response';
import { getOrLoadCached, redisKeys } from '@/server/redis';
import { MatchDomainError } from '@/server/services/match-management-service';
import { getMatchLeaderboard } from '@/server/services/leaderboard-service';

export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const rawLimit = request.nextUrl.searchParams.get('limit');
    const parsedLimit = rawLimit ? Number(rawLimit) : 50;
    const limit = Number.isInteger(parsedLimit) ? Math.min(Math.max(1, parsedLimit), 100) : 50;
    const result = await getOrLoadCached(
      redisKeys.leaderboardMatch(context.params.id, 'current', limit),
      () => getMatchLeaderboard(context.params.id, { limit }),
      { bucket: 'leaderboard_match', ttlSeconds: 5, stampedeLock: true }
    );
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Match leaderboard failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve leaderboard');
  }
}

