import { logger } from '@/lib/logger';
import { getRedisBackend, markRedisAuthBackoff, type RedisBackend } from './redis-client';
import { isRedisAuthError, sanitizeRedisErrorMessage } from './redis-errors';
import { redisKeys } from './redis-keys';
import { acquireRedisLock, releaseRedisLock } from './redis-locks';
import { redisMetrics } from './redis-metrics';
import { recordRedisFallback } from './redis-diagnostics';

interface CacheEnvelope<T> {
  v: number;
  storedAt: number;
  data: T;
}

export interface CacheReadOptions<T> {
  bucket: string;
  ttlSeconds: number;
  version?: number;
  /** Optional runtime schema/shape guard — malformed cache values are discarded safely. */
  validate?: (value: unknown) => value is T;
  /** Enable short Redis lock + sleep retry on miss for hot keys. */
  stampedeLock?: boolean;
  lockTtlMs?: number;
  backend?: RedisBackend | null;
}

const MAX_CACHE_VALUE_BYTES = 256 * 1024; // 256 KB safety cap for Upstash memory/bandwidth
const inFlightLoads = new Map<string, Promise<unknown>>();

function safeSerialize<T>(data: T, version: number): string | null {
  const envelope: CacheEnvelope<T> = {
    v: version,
    storedAt: Date.now(),
    data,
  };
  try {
    const raw = JSON.stringify(envelope, (_k, val) =>
      typeof val === 'bigint' ? val.toString() : val
    );
    if (Buffer.byteLength(raw, 'utf8') > MAX_CACHE_VALUE_BYTES) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

function safeDeserialize<T>(
  raw: string,
  expectedVersion: number,
  validate?: (value: unknown) => value is T
): T | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
    if (!parsed || typeof parsed !== 'object' || parsed.v !== expectedVersion) {
      return null;
    }
    if (!('data' in parsed)) return null;
    if (validate && !validate(parsed.data)) return null;
    return parsed.data as T;
  } catch {
    return null;
  }
}

export async function getCachedValue<T>(
  key: string,
  opts: { bucket: string; version?: number; validate?: (v: unknown) => v is T; backend?: RedisBackend | null }
): Promise<T | null> {
  const backend = opts.backend === undefined ? getRedisBackend() : opts.backend;
  if (!backend) return null;
  const expectedVersion = opts.version ?? 1;

  try {
    const raw = await backend.get(key);
    if (raw === null) {
      redisMetrics.cacheMiss(opts.bucket);
      return null;
    }
    const value = safeDeserialize<T>(raw, expectedVersion, opts.validate);
    if (value === null) {
      redisMetrics.cacheMiss(opts.bucket);
      // Clean malformed/stale-version entry asynchronously
      void backend.del(key).catch(() => undefined);
      return null;
    }
    redisMetrics.cacheHit(opts.bucket);
    return value;
  } catch (err) {
    if (isRedisAuthError(err)) markRedisAuthBackoff();
    redisMetrics.cacheError(opts.bucket);
    recordRedisFallback();
    logger.warn(
      { bucket: opts.bucket, error: sanitizeRedisErrorMessage(err) },
      'Redis cache get failed (falling back to PostgreSQL)'
    );
    return null;
  }
}

export async function setCachedValue<T>(
  key: string,
  data: T,
  opts: { bucket: string; ttlSeconds: number; version?: number; backend?: RedisBackend | null }
): Promise<boolean> {
  const backend = opts.backend === undefined ? getRedisBackend() : opts.backend;
  if (!backend) return false;
  const serialized = safeSerialize(data, opts.version ?? 1);
  if (!serialized) return false;

  try {
    return await backend.set(key, serialized, { ex: Math.max(1, Math.round(opts.ttlSeconds)) });
  } catch (err) {
    if (isRedisAuthError(err)) markRedisAuthBackoff();
    redisMetrics.cacheError(opts.bucket);
    return false;
  }
}

export async function invalidateCacheKeys(
  keys: string[],
  bucket: string,
  explicitBackend?: RedisBackend | null
): Promise<void> {
  if (keys.length === 0) return;
  const backend = explicitBackend === undefined ? getRedisBackend() : explicitBackend;
  if (!backend) return;

  try {
    await backend.del(...keys);
    redisMetrics.cacheInvalidated(bucket);
  } catch (err) {
    if (isRedisAuthError(err)) markRedisAuthBackoff();
    redisMetrics.cacheError(bucket);
    logger.warn(
      { bucket, count: keys.length, error: sanitizeRedisErrorMessage(err) },
      'Redis cache invalidation failed'
    );
  }
}

/**
 * Cache-aside loader with:
 *  1. Redis hit (validated envelope)
 *  2. In-process single-flight deduplication (eliminates local stampedes even without Redis)
 *  3. Optional short Redis lock (`SET NX PX`) for cross-instance stampede prevention
 *  4. Clean PostgreSQL fallback if Redis is unavailable or slow
 */
export async function getOrLoadCached<T>(
  key: string,
  loader: () => Promise<T>,
  opts: CacheReadOptions<T>
): Promise<T> {
  const backend = opts.backend === undefined ? getRedisBackend() : opts.backend;

  if (backend) {
    const cached = await getCachedValue<T>(key, {
      bucket: opts.bucket,
      version: opts.version,
      validate: opts.validate,
      backend,
    });
    if (cached !== null) return cached;
  }

  const inflight = inFlightLoads.get(key) as Promise<T> | undefined;
  if (inflight) {
    redisMetrics.cacheStampedeSaved(opts.bucket);
    return inflight;
  }

  const loadPromise = (async () => {
    let lockToken: string | null = null;
    const lockKey = redisKeys.cacheLock(key);

    if (backend && opts.stampedeLock) {
      try {
        lockToken = await acquireRedisLock(lockKey, opts.lockTtlMs ?? 2_000, backend);
        if (!lockToken) {
          // Another instance is refreshing; wait briefly and re-read cache before hitting PG.
          await new Promise(resolve => setTimeout(resolve, 60));
          const refreshed = await getCachedValue<T>(key, {
            bucket: opts.bucket,
            version: opts.version,
            validate: opts.validate,
            backend,
          });
          if (refreshed !== null) {
            redisMetrics.cacheStampedeSaved(opts.bucket);
            return refreshed;
          }
        }
      } catch {
        // Lock failure never blocks authoritative PG fallback
      }
    }

    try {
      const fresh = await loader();
      if (backend) {
        await setCachedValue(key, fresh, {
          bucket: opts.bucket,
          ttlSeconds: opts.ttlSeconds,
          version: opts.version,
          backend,
        });
      }
      return fresh;
    } finally {
      if (backend && lockToken) {
        void releaseRedisLock(lockKey, lockToken, backend).catch(() => undefined);
      }
      inFlightLoads.delete(key);
    }
  })();

  inFlightLoads.set(key, loadPromise);
  return loadPromise;
}
