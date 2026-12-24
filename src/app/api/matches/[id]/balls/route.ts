import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { db } from '@/database';
import { ReplayCursorError, replayMatchEvents } from '@/database/repositories/replay.repo';
import { logger } from '@/lib/logger';

/**
 * Mandatory PRD §22.2 endpoint:
 * GET /api/matches/:id/balls?since=:seq -> 200 { "balls": [...], ... }
 * Reads strictly from authoritative PostgreSQL `match_events`.
 */
export async function GET(
  request: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const matchIdentifier = context.params.id;
    const since = request.nextUrl.searchParams.get('since');
    const limit = request.nextUrl.searchParams.get('limit');

    const result = await replayMatchEvents(db, {
      matchIdentifier,
      since,
      limit,
      eventType: 'delivery.recorded',
    });

    return NextResponse.json(
      {
        balls: result.events.map(e => e.payload),
        lastSeq: result.latestSequence,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    if (error instanceof ReplayCursorError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            details: [],
          },
        },
        { status: error.code === 'MATCH_NOT_FOUND' ? 404 : 400 }
      );
    }

    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'Balls replay endpoint failed'
    );
    return NextResponse.json(
      {
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Unable to retrieve match deliveries',
          details: [],
        },
      },
      { status: 503 }
    );
  }
}

