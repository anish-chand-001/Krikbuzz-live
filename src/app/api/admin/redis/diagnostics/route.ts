import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getMetricsSnapshot } from '@/lib/observability/metrics';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import {
  checkRedisHealth,
  getRedisBackend,
  getRedisDiagnosticsSnapshot,
  getRedisPublicSummary,
  resolveRedisConfig,
} from '@/server/redis';

export const dynamic = 'force-dynamic';

/**
 * Admin-only sanitized Redis runtime diagnostics endpoint.
 * Never exposes tokens, passwords, raw URLs with credentials, or sensitive key contents.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdminUser(request);

    const cfg = resolveRedisConfig();
    const summary = getRedisPublicSummary(cfg);
    const backend = getRedisBackend(cfg);
    const health = await checkRedisHealth(backend);
    const diagnostics = getRedisDiagnosticsSnapshot({
      configuredBackend: summary.mode,
      selectedBackend: backend ? backend.mode : 'none',
      configError: cfg.configError,
      invalidTokenFormat: cfg.invalidTokenFormat,
    });

    const metrics = getMetricsSnapshot();
    const redisCounters: Record<string, number> = {};
    for (const [k, v] of Object.entries(metrics.counters)) {
      if (k.startsWith('redis.') || k.startsWith('ai.commentary.batches.skipped_gate') || k.startsWith('ai.analyst.jobs.skipped_gate')) {
        redisCounters[k] = v;
      }
    }
    const redisTimings: typeof metrics.timings = {};
    for (const [k, v] of Object.entries(metrics.timings)) {
      if (k.startsWith('redis.')) {
        redisTimings[k] = v;
      }
    }

    return NextResponse.json(
      {
        timestamp: new Date().toISOString(),
        summary,
        health,
        diagnostics,
        metrics: {
          counters: redisCounters,
          timings: redisTimings,
        },
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return jsonError(error.status, error.code, error.message);
    }
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to collect Redis diagnostics');
  }
}
