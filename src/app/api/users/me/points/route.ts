import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import { getUserPointsLedger } from '@/server/services/leaderboard-service';

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(request);
    const rawLimit = request.nextUrl.searchParams.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 50;
    const result = await getUserPointsLedger(user.userId, Number.isInteger(limit) ? limit : 50);
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Points ledger query failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve points ledger');
  }
}

