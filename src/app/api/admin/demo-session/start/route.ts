import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError, verifyCsrfOrigin } from '@/server/http/response';
import {
  DemoSessionError,
  startDemoSessionSchema,
} from '@/server/demo/demo-session.schemas';
import { startDemoSession } from '@/server/demo/demo-session.service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/demo-session/start
 * Admin-only idempotent endpoint to start a fresh isolated demo session cycle.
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

    const validated = startDemoSessionSchema.safeParse(parsedBody);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Invalid demo session start payload',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const result = await startDemoSession({
      adminUserId: admin.userId,
      input: validated.data,
    });

    logger.info(
      {
        action: 'demo_session.start',
        sessionId: result.session.id,
        matchId: result.session.matchId,
        cycleId: result.session.cycleId,
        deduplicated: result.deduplicated,
      },
      'Demo session start handled'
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
      'POST /api/admin/demo-session/start failed'
    );
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to start demo session');
  }
}
