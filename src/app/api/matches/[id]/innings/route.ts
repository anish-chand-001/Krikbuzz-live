import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { jsonError } from '@/server/http/response';
import { MatchDomainError, getMatchDetail } from '@/server/services/match-management-service';

export async function GET(_request: NextRequest, context: { params: { id: string } }) {
  try {
    const detail = await getMatchDetail(context.params.id);
    return NextResponse.json(
      { matchId: detail.id, status: detail.status, innings: detail.innings },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Innings query failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve innings');
  }
}

