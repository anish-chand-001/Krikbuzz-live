import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isDevelopment } from '@/lib/env';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { getClientIp } from '@/server/auth/jwt';
import { SignupError, signupFan, signupSchema } from '@/server/services/auth-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mandatory PRD §22.1 endpoint:
 * POST /api/auth/signup -> 200 { "token": "...", "user": { ... } }
 * Always assigns canonical role `fan` server-side and never exposes password hashes.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateLimitResult = await consume('signup', ip);
    if (rateLimitResult.isLimited) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many signup attempts. Please try again later.',
            details: [],
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateLimitResult.retryAfter) },
        }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid JSON request body',
            details: [],
          },
        },
        { status: 400 }
      );
    }

    const validated = signupSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Validation failed',
            details: validated.error.issues.map(i => ({
              field: i.path.join('.'),
              reason: i.message,
            })),
          },
        },
        { status: 400 }
      );
    }

    const { token, user } = await signupFan(validated.data);

    const response = NextResponse.json({ token, user }, { status: 200 });
    response.cookies.set({
      name: 'auth-token',
      value: token,
      httpOnly: true,
      secure: !isDevelopment,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 4,
    });

    return response;
  } catch (error) {
    if (error instanceof SignupError && error.code === 'EMAIL_ALREADY_EXISTS') {
      return NextResponse.json(
        {
          error: {
            code: 'EMAIL_ALREADY_EXISTS',
            message: error.message,
            details: [{ field: 'email', reason: 'already_registered' }],
          },
        },
        { status: 409 }
      );
    }

    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'Signup handler failed'
    );
    return NextResponse.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
          details: [],
        },
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json(
    { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed', details: [] } },
    { status: 405 }
  );
}
