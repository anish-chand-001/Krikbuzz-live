import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { isPgErrorCode, jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { listMatches, listMatchesQuerySchema } from '@/server/services/match-service';
import {
  MatchDomainError,
  createMatch,
  createMatchSchema,
} from '@/server/services/match-management-service';

/**
 * GET /api/matches — Mandatory public match listing endpoint (N+1-free).
 */
export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const rawQuery: Record<string, string> = {};
    for (const key of ['status', 'format', 'sort', 'order', 'page', 'pageSize']) {
      const value = sp.get(key);
      if (value !== null && value !== '') rawQuery[key] = value;
    }

    const validated = listMatchesQuerySchema.safeParse(rawQuery);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Invalid query parameters',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const result = await listMatches(validated.data);
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'Match listing handler failed'
    );
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve matches');
  }
}

/**
 * POST /api/matches — Admin-only match creation.
 */
export async function POST(request: NextRequest) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const admin = await requireAdminUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }
    const validated = createMatchSchema.safeParse(parsedBody.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }
    const created = await createMatch(validated.data, admin.userId);
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    if (isPgErrorCode(error, '23505')) {
      return jsonError(409, 'CONFLICT', 'A match with this publicId already exists');
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Create match failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

