import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';

/**
 * GET /api/auth/me — Returns the authenticated public user profile.
 * Never exposes password hashes or raw JWTs.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(request);
    return NextResponse.json(
      {
        user: {
          id: user.userId,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Auth me failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

