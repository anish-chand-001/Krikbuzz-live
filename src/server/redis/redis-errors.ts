/**
 * Sanitized Redis error types. Never embed tokens, passwords, or raw URLs in messages.
 */
export class RedisUnavailableError extends Error {
  constructor(
    public readonly code: 'NOT_CONFIGURED' | 'TIMEOUT' | 'AUTH_FAILED' | 'CONNECTION_FAILED' | 'COMMAND_FAILED',
    message: string
  ) {
    super(message);
    this.name = 'RedisUnavailableError';
  }
}

export class RedisSerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RedisSerializationError';
  }
}

export function sanitizeRedisErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'unknown');
  // Redact Bearer tokens, URLs with embedded credentials, or long token-like strings
  return raw
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/rediss?:\/\/[^@\s]+@/gi, 'rediss://[REDACTED]@')
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, '[REDACTED]')
    .slice(0, 240);
}

export function isRedisAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /WRONGPASS|NOAUTH|invalid or missing auth token|unauthorized|401/i.test(msg);
}

export function isRedisTransientError(err: unknown): boolean {
  if (err instanceof RedisUnavailableError) {
    return err.code !== 'AUTH_FAILED' && err.code !== 'NOT_CONFIGURED';
  }
  if (isRedisAuthError(err)) return false;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|timeout|fetch failed|503|429|max retries/i.test(msg);
}
