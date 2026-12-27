import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import { DEMO_SLOT_PRIMARY, DemoSessionError } from '@/server/demo/demo-session.schemas';
import { getCurrentDemoSession } from '@/server/demo/demo-session.service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/demo-session
 * Admin-only endpoint returning the current active/latest demo session state.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdminUser(request);

    const slotParam = request.nextUrl.searchParams.get('demoSlot')?.trim();
    const demoSlot =
      slotParam && /^[a-z0-9_-]{1,40}$/i.test(slotParam) ? slotParam : DEMO_SLOT_PRIMARY;

    const result = await getCurrentDemoSession(demoSlot);
    return NextResponse.json(result, {
      status: 200,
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
      'GET /api/admin/demo-session failed'
    );
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to load demo session status');
  }
}
