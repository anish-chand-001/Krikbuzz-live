import crypto from 'node:crypto';
import { getRedisBackend, type RedisBackend } from './redis-client';
import { redisMetrics } from './redis-metrics';

/**
 * Atomic compare-and-delete Lua script:
 * NEVER releases a lock owned by another process.
 */
const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

/**
 * Atomic lease-based distributed semaphore using a sorted set (member=token, score=expiresAtMs).
 * Crashed processes automatically release capacity when their permit score expires.
 */
const ACQUIRE_SEMAPHORE_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local expiresAtMs = tonumber(ARGV[2])
local maxPermits = tonumber(ARGV[3])
local token = ARGV[4]
local keyTtlMs = tonumber(ARGV[5])

redis.call("ZREMRANGEBYSCORE", key, "-inf", nowMs)
local current = redis.call("ZCARD", key)
if current >= maxPermits then
  return 0
end
redis.call("ZADD", key, expiresAtMs, token)
redis.call("PEXPIRE", key, keyTtlMs)
return 1
`;

export async function acquireRedisLock(
  key: string,
  ttlMs: number,
  explicitBackend?: RedisBackend | null
): Promise<string | null> {
  const backend = explicitBackend === undefined ? getRedisBackend() : explicitBackend;
  if (!backend) return null;
  const token = crypto.randomUUID();
  const ok = await backend.set(key, token, { nx: true, px: Math.max(250, Math.round(ttlMs)) });
  return ok ? token : null;
}

export async function releaseRedisLock(
  key: string,
  token: string,
  explicitBackend?: RedisBackend | null
): Promise<boolean> {
  const backend = explicitBackend === undefined ? getRedisBackend() : explicitBackend;
  if (!backend) return false;
  const deleted = await backend.eval<number>(RELEASE_LOCK_LUA, [key], [token]);
  return Number(deleted) === 1;
}

export async function withRedisLock<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>,
  explicitBackend?: RedisBackend | null
): Promise<{ acquired: true; value: T } | { acquired: false }> {
  const token = await acquireRedisLock(key, ttlMs, explicitBackend);
  if (!token) return { acquired: false };
  try {
    const value = await fn();
    return { acquired: true, value };
  } finally {
    await releaseRedisLock(key, token, explicitBackend).catch(() => undefined);
  }
}

export interface PermitResult {
  acquired: boolean;
  token: string | null;
  degraded: boolean;
}

/**
 * Acquire a distributed concurrency permit (for Gnani LLM/STT/TTS protection).
 * - Uses atomic Lua sorted-set lease tracking (no unsafe GET/SET races).
 * - When `failClosedOnError` is true and Redis is configured but failing, returns `acquired: false`
 *   so paid provider traffic cannot spike unchecked during an outage.
 */
export async function acquireConcurrencyPermit(params: {
  key: string;
  capability: string;
  maxConcurrent: number;
  leaseMs: number;
  failClosedOnError?: boolean;
  backend?: RedisBackend | null;
}): Promise<PermitResult> {
  const backend = params.backend === undefined ? getRedisBackend() : params.backend;
  if (!backend) {
    // Redis intentionally disabled — fall back to per-instance AiExecutor limits
    return { acquired: true, token: null, degraded: false };
  }

  const nowMs = Date.now();
  const expiresAtMs = nowMs + Math.max(1_000, params.leaseMs);
  const keyTtlMs = Math.max(5_000, params.leaseMs * 2);
  const token = `${process.pid}:${crypto.randomUUID()}`;

  try {
    const ok = await backend.eval<number>(
      ACQUIRE_SEMAPHORE_LUA,
      [params.key],
      [nowMs, expiresAtMs, params.maxConcurrent, token, keyTtlMs]
    );
    if (Number(ok) === 1) {
      redisMetrics.aiPermitAcquired(params.capability);
      return { acquired: true, token, degraded: false };
    }
    redisMetrics.aiPermitRejected(params.capability);
    return { acquired: false, token: null, degraded: false };
  } catch {
    redisMetrics.aiPermitError(params.capability);
    if (params.failClosedOnError) {
      return { acquired: false, token: null, degraded: true };
    }
    return { acquired: true, token: null, degraded: true };
  }
}

export async function releaseConcurrencyPermit(
  key: string,
  token: string | null,
  explicitBackend?: RedisBackend | null
): Promise<void> {
  if (!token) return;
  const backend = explicitBackend === undefined ? getRedisBackend() : explicitBackend;
  if (!backend) return;
  await backend.zrem(key, token).catch(() => undefined);
}

export async function withConcurrencyPermit<T>(
  params: {
    key: string;
    capability: string;
    maxConcurrent: number;
    leaseMs: number;
    failClosedOnError?: boolean;
    backend?: RedisBackend | null;
  },
  fn: () => Promise<T>
): Promise<{ acquired: true; value: T; degraded: boolean } | { acquired: false; degraded: boolean }> {
  const permit = await acquireConcurrencyPermit(params);
  if (!permit.acquired) {
    return { acquired: false, degraded: permit.degraded };
  }
  try {
    const value = await fn();
    return { acquired: true, value, degraded: permit.degraded };
  } finally {
    await releaseConcurrencyPermit(params.key, permit.token, params.backend);
  }
}
