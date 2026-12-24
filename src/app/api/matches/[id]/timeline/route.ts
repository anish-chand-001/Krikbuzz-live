import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { jsonError } from '@/server/http/response';
import { MatchDomainError, getMatchTimeline } from '@/server/services/match-management-service';

export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const rawLimit = request.nextUrl.searchParams.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 100;
    const timeline = await getMatchTimeline(
      context.params.id,
      Number.isInteger(limit) ? limit : 100
    );
    return NextResponse.json(timeline, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Timeline query failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve match timeline');
  }
}

