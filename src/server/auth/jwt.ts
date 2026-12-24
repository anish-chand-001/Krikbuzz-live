import { NextRequest } from 'next/server';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
import { userRoles, users } from '@/database/schema';
import { env, requireJwtSecret } from '@/lib/env';

export type CanonicalRole = 'fan' | 'admin';

export interface AuthTokenClaims {
  sub: string;
  role: CanonicalRole;
  iss: string;
  aud: string;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedPrincipal {
  userId: string;
  name: string;
  email: string;
  role: CanonicalRole;
}

export class AuthError extends Error {
  constructor(
    public readonly code: 'UNAUTHORIZED' | 'FORBIDDEN',
    public readonly status: 401 | 403,
    message: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const JWT_ISSUER = 'krikbuzz-live';
const JWT_AUDIENCE = 'krikbuzz-live-api';

const claimsSchema = z.object({
  sub: z.string().uuid(),
  role: z.enum(['fan', 'admin']),
  iss: z.literal(JWT_ISSUER),
  aud: z.literal(JWT_AUDIENCE),
  iat: z.number().optional(),
  exp: z.number().optional(),
});

export function signAuthToken(payload: { userId: string; role: CanonicalRole }): string {
  const secret = requireJwtSecret(env);
  return jwt.sign(
    {
      sub: payload.userId,
      role: payload.role,
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    }
  );
}

export function verifyAuthToken(token: string): AuthTokenClaims {
  const secret = requireJwtSecret(env);
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    const parsed = claimsSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new AuthError('UNAUTHORIZED', 401, 'Invalid token claims');
    }
    return parsed.data;
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError('UNAUTHORIZED', 401, 'Invalid or expired authentication token');
  }
}

export function extractBearerToken(request: NextRequest | Request): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (match?.[1]) return match[1];
  }

  if ('cookies' in request && typeof request.cookies?.get === 'function') {
    const cookieVal = request.cookies.get('auth-token')?.value;
    if (cookieVal) return cookieVal;
  }

  const cookieHeader = request.headers.get('cookie');
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [rawKey, ...rest] = part.trim().split('=');
      if (rawKey === 'auth-token' && rest.length > 0) {
        return decodeURIComponent(rest.join('='));
      }
    }
  }

  return null;
}

/**
 * Verify JWT AND reload authoritative account status & role from PostgreSQL
 * so suspended accounts or demoted admins are rejected immediately.
 */
export async function requireAuthenticatedUser(
  request: NextRequest | Request,
  client: DbClient = db
): Promise<AuthenticatedPrincipal> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new AuthError('UNAUTHORIZED', 401, 'Authentication required');
  }

  const claims = verifyAuthToken(token);
  const [userRow] = await client
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      accountStatus: users.accountStatus,
    })
    .from(users)
    .where(eq(users.id, claims.sub))
    .limit(1);

  if (!userRow) {
    throw new AuthError('UNAUTHORIZED', 401, 'Account not found');
  }
  if (userRow.accountStatus !== 'active') {
    throw new AuthError('FORBIDDEN', 403, 'Account is disabled');
  }

  const roleRows = await client
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(eq(userRoles.userId, userRow.id));

  const role: CanonicalRole = roleRows.some(r => r.role === 'admin') ? 'admin' : 'fan';
  return {
    userId: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role,
  };
}

export async function requireAdminUser(
  request: NextRequest | Request,
  client: DbClient = db
): Promise<AuthenticatedPrincipal> {
  const principal = await requireAuthenticatedUser(request, client);
  if (principal.role !== 'admin') {
    throw new AuthError('FORBIDDEN', 403, 'Administrator privileges required');
  }
  return principal;
}

export function getClientIp(request: NextRequest | Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
