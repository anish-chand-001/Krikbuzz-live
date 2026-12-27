export type RedisAuthStatus = 'unknown' | 'ok' | 'failed' | 'invalid_format';
export type RedisConnectionStatus = 'connected' | 'degraded' | 'disabled' | 'auth_failed' | 'config_error';

export interface RedisRuntimeDiagnostics {
  configuredBackend: 'upstash-rest' | 'tcp' | 'disabled';
  selectedBackend: 'upstash-rest' | 'tcp' | 'none';
  connectionStatus: RedisConnectionStatus;
  authStatus: RedisAuthStatus;
  fallbackActive: boolean;
  fallbackCount: number;
  lastSuccessfulOp: string | null;
  lastSuccessfulOpAt: string | null;
  lastFailureCategory: string | null;
  lastFailureMessage: string | null;
  lastFailureAt: string | null;
  authBackoffActive: boolean;
  authBackoffUntil: string | null;
  configError: string | null;
}

const state: {
  lastSuccessfulOp: string | null;
  lastSuccessfulOpAt: number | null;
  lastFailureCategory: string | null;
  lastFailureMessage: string | null;
  lastFailureAt: number | null;
  authStatus: RedisAuthStatus;
  fallbackCount: number;
  authBackoffUntilMs: number;
} = {
  lastSuccessfulOp: null,
  lastSuccessfulOpAt: null,
  lastFailureCategory: null,
  lastFailureMessage: null,
  lastFailureAt: null,
  authStatus: 'unknown',
  fallbackCount: 0,
  authBackoffUntilMs: 0,
};

export function recordRedisSuccess(op: string): void {
  state.lastSuccessfulOp = op;
  state.lastSuccessfulOpAt = Date.now();
  state.authStatus = 'ok';
  state.authBackoffUntilMs = 0;
}

export function recordRedisFailure(category: string, sanitizedMessage: string, isAuth = false): void {
  state.lastFailureCategory = category;
  state.lastFailureMessage = sanitizedMessage.slice(0, 240);
  state.lastFailureAt = Date.now();
  if (isAuth) {
    state.authStatus = 'failed';
  }
}

export function recordRedisFallback(): void {
  state.fallbackCount += 1;
}

export function setRedisAuthBackoff(durationMs = 30_000): void {
  state.authStatus = 'failed';
  state.authBackoffUntilMs = Date.now() + durationMs;
}

export function getRedisAuthBackoffUntilMs(): number {
  return state.authBackoffUntilMs;
}

export function isRedisInAuthBackoff(): boolean {
  return Date.now() < state.authBackoffUntilMs;
}

export function getRedisDiagnosticsSnapshot(params: {
  configuredBackend: 'upstash-rest' | 'tcp' | 'disabled';
  selectedBackend: 'upstash-rest' | 'tcp' | 'none';
  configError: string | null;
  invalidTokenFormat?: boolean;
}): RedisRuntimeDiagnostics {
  const backoffActive = isRedisInAuthBackoff();
  const authStatus: RedisAuthStatus = params.invalidTokenFormat
    ? 'invalid_format'
    : state.authStatus;

  let connectionStatus: RedisConnectionStatus = 'disabled';
  if (params.configError) {
    connectionStatus = 'config_error';
  } else if (params.configuredBackend === 'disabled') {
    connectionStatus = 'disabled';
  } else if (authStatus === 'failed' || authStatus === 'invalid_format' || backoffActive) {
    connectionStatus = 'auth_failed';
  } else if (state.lastSuccessfulOpAt && (!state.lastFailureAt || state.lastSuccessfulOpAt >= state.lastFailureAt)) {
    connectionStatus = 'connected';
  } else if (state.lastFailureAt) {
    connectionStatus = 'degraded';
  } else {
    connectionStatus = 'degraded';
  }

  return {
    configuredBackend: params.configuredBackend,
    selectedBackend: params.selectedBackend,
    connectionStatus,
    authStatus,
    fallbackActive:
      params.configuredBackend === 'disabled' ||
      connectionStatus !== 'connected',
    fallbackCount: state.fallbackCount,
    lastSuccessfulOp: state.lastSuccessfulOp,
    lastSuccessfulOpAt: state.lastSuccessfulOpAt
      ? new Date(state.lastSuccessfulOpAt).toISOString()
      : null,
    lastFailureCategory: state.lastFailureCategory,
    lastFailureMessage: state.lastFailureMessage,
    lastFailureAt: state.lastFailureAt ? new Date(state.lastFailureAt).toISOString() : null,
    authBackoffActive: backoffActive,
    authBackoffUntil: backoffActive ? new Date(state.authBackoffUntilMs).toISOString() : null,
    configError: params.configError,
  };
}
