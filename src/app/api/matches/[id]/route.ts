import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { getOrLoadCached, redisKeys } from '@/server/redis';
import { invalidateMatchReadCaches } from '@/server/redis/cache-invalidation';
import {
  MatchDomainError,
  getMatchDetail,
  updateMatchSchema,
  updatePreMatchConfig,
} from '@/server/services/match-management-service';

export async function GET(_request: NextRequest, context: { params: { id: string } }) {
  try {
    const key = redisKeys.matchDetail(context.params.id);
    const detail = await getOrLoadCached(
      key,
      () => getMatchDetail(context.params.id),
      { bucket: 'match_detail', ttlSeconds: 2, stampedeLock: true }
    );
    return NextResponse.json(detail, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Get match detail failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve match details');
  }
}

export async function PATCH(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    const admin = await requireAdminUser(request);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = updateMatchSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }
    const updated = await updatePreMatchConfig(context.params.id, validated.data, admin.userId);
    await invalidateMatchReadCaches({
      matchUuid: updated.id,
      publicMatchId: context.params.id,
    });
    return NextResponse.json(updated, { status: 200 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Update match failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

