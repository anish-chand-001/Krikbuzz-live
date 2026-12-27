import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { jsonError } from '@/server/http/response';
import { getOrLoadCached, redisKeys } from '@/server/redis';
import { MatchDomainError, getMatchScorecard } from '@/server/services/match-management-service';

export async function GET(_request: NextRequest, context: { params: { id: string } }) {
  try {
    const key = redisKeys.matchScorecard(context.params.id, 'current');
    const scorecard = await getOrLoadCached(
      key,
      () => getMatchScorecard(context.params.id),
      { bucket: 'match_scorecard', ttlSeconds: 2, stampedeLock: true }
    );
    return NextResponse.json(scorecard, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Scorecard query failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve match scorecard');
  }
}

