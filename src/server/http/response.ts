import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/lib/env';

export function getRequestId(request: Request | NextRequest): string {
  const incoming = request.headers.get('x-request-id');
  if (incoming && /^[a-zA-Z0-9._-]{1,64}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  details: Array<{ field?: string; reason?: string }> = [],
  headers?: Record<string, string>
) {
  return NextResponse.json(
    { error: { code, message, details } },
    { status, headers }
  );
}

/**
 * Lightweight CSRF Origin check for cookie-authenticated mutations.
 * - Requests authenticated purely via `Authorization: Bearer` header bypass this check.
 * - Requests carrying an `Origin` header must match the configured APP_URL origin or request Host.
 */
export function verifyCsrfOrigin(request: Request | NextRequest): boolean {
  const authHeader = request.headers.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader.trim())) {
    return true;
  }
  const origin = request.headers.get('origin');
  if (!origin) {
    // Non-browser API clients (curl/server-to-server) without Origin header
    return true;
  }
  try {
    const originHost = new URL(origin).host;
    const reqHost = request.headers.get('host');
    const appHost = new URL(env.APP_URL).host;
    return originHost === reqHost || originHost === appHost;
  } catch {
    return false;
  }
}

export function isPgErrorCode(error: unknown, code: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code === code || e.cause?.code === code;
}

export async function readJsonBody(request: Request | NextRequest): Promise<
  { ok: true; data: unknown } | { ok: false }
> {
  try {
    const data = await request.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}
