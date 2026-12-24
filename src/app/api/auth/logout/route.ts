import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isDevelopment } from '@/lib/env';
import { jsonError, verifyCsrfOrigin } from '@/server/http/response';


/**
 * POST /api/auth/logout — Clears the HttpOnly auth-token cookie safely.
 * Note: Full server-side JWT revocation list (`user_sessions`) remains deferred
 * per Phase 1 reconciliation.
 */
export async function POST(request: NextRequest) {
  if (!verifyCsrfOrigin(request)) {
    return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
  }
  const response = new NextResponse(null, { status: 204 });
  response.cookies.set({
    name: 'auth-token',
    value: '',
    httpOnly: true,
    secure: !isDevelopment,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
