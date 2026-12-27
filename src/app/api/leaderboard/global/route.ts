import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { jsonError } from '@/server/http/response';
import { getOrLoadCached, redisKeys } from '@/server/redis';
import { getGlobalLeaderboard } from '@/server/services/leaderboard-service';

// This route reads PostgreSQL at request time and must not be evaluated during static build.

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const rawLimit = Number(sp.get('limit') ?? 50);
    const rawOffset = Number(sp.get('offset') ?? 0);
    const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(1, rawLimit), 100) : 50;
    const offset = Number.isInteger(rawOffset) ? Math.max(0, rawOffset) : 0;
    const result = await getOrLoadCached(
      redisKeys.leaderboardGlobal(limit, offset),
      () => getGlobalLeaderboard({ limit, offset }),
      { bucket: 'leaderboard_global', ttlSeconds: 10, stampedeLock: true }
    );
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Global leaderboard failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve global leaderboard');
  }
}
