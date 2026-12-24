import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { jsonError } from '@/server/http/response';
import { getGlobalLeaderboard } from '@/server/services/leaderboard-service';

// This route reads PostgreSQL at request time and must not be evaluated during static build.

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const limit = Number(sp.get('limit') ?? 50);
    const offset = Number(sp.get('offset') ?? 0);
    const result = await getGlobalLeaderboard({
      limit: Number.isInteger(limit) ? limit : 50,
      offset: Number.isInteger(offset) ? offset : 0,
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Global leaderboard failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve global leaderboard');
  }
}
