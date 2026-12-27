import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { db } from '@/database';
import { userRoles, users } from '@/database/schema';
import { isDevelopment } from '@/lib/env';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { getClientIp, signAuthToken } from '@/server/auth/jwt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Login endpoint aligned to mandatory PRD §22.1 contract:
 * Success -> 200 { "token": "...", "user": { ... } }
 * Canonical roles: 'fan' | 'admin' (from `user_roles`).
 */
const loginSchema = z
  .object({
    email: z.string().email('Invalid email format').max(254),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateLimitResult = await consume('login', ip);
    if (rateLimitResult.isLimited) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many login attempts. Please try again later.',
            details: [],
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateLimitResult.retryAfter) },
        }
      );
    }

    const body = await request.json();
    const validated = loginSchema.safeParse(body);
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

    const normalizedEmail = validated.data.email.trim().toLowerCase();
    const [foundUser] = await db
      .select()
      .from(users)
      .where(eq(users.normalizedEmail, normalizedEmail))
      .limit(1);

    if (!foundUser) {
      return NextResponse.json(
        { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials', details: [] } },
        { status: 401 }
      );
    }

    const isValidPassword = await argon2.verify(foundUser.passwordHash, validated.data.password);
    if (!isValidPassword) {
      return NextResponse.json(
        { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials', details: [] } },
        { status: 401 }
      );
    }

    if (foundUser.accountStatus !== 'active') {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Account is disabled', details: [] } },
        { status: 403 }
      );
    }

    const roles = await db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, foundUser.id));
    const role: 'fan' | 'admin' = roles.some(r => r.role === 'admin') ? 'admin' : 'fan';

    const token = signAuthToken({ userId: foundUser.id, role });

    const response = NextResponse.json(
      {
        token,
        user: {
          id: foundUser.id,
          name: foundUser.name,
          email: foundUser.email,
          avatarUrl: foundUser.avatarUrl,
          role,
          createdAt: foundUser.createdAt.toISOString(),
        },
      },
      { status: 200 }
    );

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
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'Login handler failed'
    );
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error', details: [] } },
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
