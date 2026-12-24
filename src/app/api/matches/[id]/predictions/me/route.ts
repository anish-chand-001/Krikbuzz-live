import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import { PredictionError, getUserMatchPredictions } from '@/server/services/prediction-service';

export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const user = await requireAuthenticatedUser(request);
    const result = await getUserMatchPredictions(context.params.id, user.userId);
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof PredictionError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Get my predictions failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve predictions');
  }
}

