import { getRedisPublicSummary, resolveRedisConfig } from './redis-config';
import { getRedisBackend, markRedisAuthBackoff, type RedisBackend } from './redis-client';
import {
  getRedisDiagnosticsSnapshot,
  type RedisRuntimeDiagnostics,
} from './redis-diagnostics';
import { isRedisAuthError, sanitizeRedisErrorMessage } from './redis-errors';

export interface RedisHealthReport {
  status: 'ok' | 'degraded' | 'disabled';
  mode: 'upstash-rest' | 'tcp' | 'disabled';
  namespace: string;
  host: string | null;
  latencyMs: number | null;
  authStatus: RedisRuntimeDiagnostics['authStatus'];
  fallbackActive: boolean;
  error?: string;
}

/**
 * Non-destructive Redis connectivity probe using PING.
 * Never returns tokens, passwords, or raw secrets.
 */
export async function checkRedisHealth(
  explicitBackend?: RedisBackend | null
): Promise<RedisHealthReport> {
  const cfg = resolveRedisConfig();
  const summary = getRedisPublicSummary(cfg);
  const backend = explicitBackend === undefined ? getRedisBackend(cfg) : explicitBackend;

  if (!backend) {
    const diag = getRedisDiagnosticsSnapshot({
      configuredBackend: summary.mode,
      selectedBackend: 'none',
      configError: cfg.configError,
      invalidTokenFormat: cfg.invalidTokenFormat,
    });
    return {
      status: summary.enabled || cfg.configError ? 'degraded' : 'disabled',
      mode: summary.mode,
      namespace: summary.namespace,
      host: summary.host,
      latencyMs: null,
      authStatus: diag.authStatus,
      fallbackActive: diag.fallbackActive,
      ...(cfg.configError
        ? { error: cfg.configError }
        : diag.authBackoffActive
          ? { error: `AUTH_FAILED backoff active until ${diag.authBackoffUntil}` }
          : summary.enabled
            ? { error: 'client_unavailable' }
            : {}),
    };
  }

  const start = Date.now();
  try {
    const reply = await backend.ping();
    const latencyMs = Date.now() - start;
    if (String(reply).toUpperCase().includes('PONG')) {
      return {
        status: 'ok',
        mode: backend.mode,
        namespace: summary.namespace,
        host: summary.host,
        latencyMs,
        authStatus: 'ok',
        fallbackActive: false,
      };
    }
    return {
      status: 'degraded',
      mode: backend.mode,
      namespace: summary.namespace,
      host: summary.host,
      latencyMs,
      authStatus: 'unknown',
      fallbackActive: true,
      error: 'unexpected_ping_reply',
    };
  } catch (err) {
    const isAuth = isRedisAuthError(err);
    if (isAuth) markRedisAuthBackoff();
    return {
      status: 'degraded',
      mode: backend.mode,
      namespace: summary.namespace,
      host: summary.host,
      latencyMs: Date.now() - start,
      authStatus: isAuth ? 'failed' : 'unknown',
      fallbackActive: true,
      error: sanitizeRedisErrorMessage(err),
    };
  }
}
