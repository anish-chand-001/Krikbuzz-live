import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import {
  PredictionError,
  submitPrediction,
  submitPredictionSchema,
} from '@/server/services/prediction-service';

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    const user = await requireAuthenticatedUser(request);

    const rl = await consume('predictions', user.userId);
    if (rl.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many prediction submissions. Please wait briefly.',
        [],
        { 'Retry-After': String(rl.retryAfter) }
      );
    }

    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = submitPredictionSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const headerIdem = request.headers.get('idempotency-key')?.trim() || undefined;
    const result = await submitPrediction({
      matchIdentifier: context.params.id,
      userId: user.userId,
      inningsNumber: validated.data.innings,
      overNumber: validated.data.over,
      bucket: validated.data.bucket,
      idempotencyKey: validated.data.idempotencyKey ?? headerIdem,
    });
    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof PredictionError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Submit prediction failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

