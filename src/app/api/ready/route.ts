import { NextResponse } from 'next/server';
import { checkDatabaseHealth } from '@/database';
import { logger } from '@/lib/logger';
import { checkRedisHealth } from '@/server/redis';

export const dynamic = 'force-dynamic';

/**
 * Readiness probe checking required PostgreSQL connectivity and optional Redis status.
 * Redis degradation is reported transparently without failing core PostgreSQL readiness.
 */
export async function GET() {
  try {
    const [dbCheck, redisCheck] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
    ]);
    const response = NextResponse.json(
      {
        status: 'ready',
        timestamp: new Date().toISOString(),
        checks: {
          database: {
            status: 'ok',
            latencyMs: dbCheck.latencyMs,
          },
          redis: redisCheck,
        },
      },
      { status: 200 }
    );
    response.headers.set('Cache-Control', 'no-store, max-age=0');
    return response;
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'Readiness check failed'
    );
    const response = NextResponse.json(
      {
        status: 'not_ready',
        timestamp: new Date().toISOString(),
        checks: {
          database: {
            status: 'unavailable',
          },
        },
      },
      { status: 503 }
    );
    response.headers.set('Cache-Control', 'no-store, max-age=0');
    return response;
  }
}

