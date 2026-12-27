import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError, verifyCsrfOrigin } from '@/server/http/response';
import {
  DemoSessionError,
  restartDemoSessionSchema,
} from '@/server/demo/demo-session.schemas';
import { restartDemoSession } from '@/server/demo/demo-session.service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/demo-session/restart
 * Admin-only endpoint to fence/stop any active demo session and create a fresh isolated cycle.
 */
export async function POST(request: NextRequest) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const admin = await requireAdminUser(request);

    const rl = await consume('demo_control', admin.userId);
    if (rl.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many demo control requests. Please wait briefly.',
        [],
        { 'Retry-After': String(rl.retryAfter) }
      );
    }

    const rawText = await request.text();
    let parsedBody: unknown = {};
    if (rawText.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
      }
    }

    const validated = restartDemoSessionSchema.safeParse(parsedBody);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Invalid demo session restart payload',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const result = await restartDemoSession({
      adminUserId: admin.userId,
      input: validated.data,
    });

    logger.info(
      {
        action: 'demo_session.restart',
        sessionId: result.session.id,
        previousSessionId: result.previousSessionId ?? null,
        matchId: result.session.matchId,
        cycleId: result.session.cycleId,
        deduplicated: result.deduplicated,
      },
      'Demo session restart handled'
    );

    return NextResponse.json(result, {
      status: result.deduplicated ? 200 : 201,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof DemoSessionError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'POST /api/admin/demo-session/restart failed'
    );
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to restart demo session');
  }
}
