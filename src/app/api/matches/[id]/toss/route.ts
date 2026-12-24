import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { isPgErrorCode, jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import {
  MatchDomainError,
  recordMatchToss,
  recordTossSchema,
} from '@/server/services/match-management-service';

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    const admin = await requireAdminUser(request);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = recordTossSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }
    const toss = await recordMatchToss(context.params.id, validated.data, admin.userId);
    return NextResponse.json(toss, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof MatchDomainError) return jsonError(error.status, error.code, error.message);
    if (isPgErrorCode(error, '23505')) {
      return jsonError(409, 'CONFLICT', 'Toss already recorded for this match cycle');
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Record toss failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

