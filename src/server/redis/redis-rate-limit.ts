import { Ratelimit } from '@upstash/ratelimit';
import { getRedisBackend, getUpstashRestClient, markRedisAuthBackoff, type RedisBackend } from './redis-client';
import { isRedisAuthError } from './redis-errors';
import { recordRedisFallback } from './redis-diagnostics';
import { redisKeys } from './redis-keys';
import { redisMetrics } from './redis-metrics';

export interface DistributedRateLimitPolicy {
  points: number;
  durationSec: number;
  /** Security-critical routes fail closed (reject 429/503) when configured Redis fails. */
  failClosed: boolean;
}

export interface DistributedRateLimitOutcome {
  handled: boolean;
  isLimited: boolean;
  remaining: number;
  retryAfter: number;
  backend: 'upstash-ratelimit' | 'redis-lua' | 'fallback';
  degraded?: boolean;
}

/**
 * Atomic fixed-window counter + expiry Lua script for TCP Redis (ioredis) and custom backends.
 * Single round-trip; safe under heavy concurrency.
 */
const SLIDING_FIXED_WINDOW_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local windowSec = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])

local current = redis.call("INCRBY", key, cost)
if current == cost then
  redis.call("EXPIRE", key, windowSec)
end
local ttl = redis.call("TTL", key)
if ttl < 0 then
  redis.call("EXPIRE", key, windowSec)
  ttl = windowSec
end
local remaining = limit - current
if remaining < 0 then remaining = 0 end
local allowed = 1
if current > limit then allowed = 0 end
return { allowed, remaining, ttl }
`;

const upstashLimiters = new Map<string, Ratelimit>();

function getUpstashLimiter(routeType: string, policy: DistributedRateLimitPolicy): Ratelimit | null {
  const client = getUpstashRestClient();
  if (!client) return null;

  const cacheKey = `${routeType}:${policy.points}:${policy.durationSec}`;
  const existing = upstashLimiters.get(cacheKey);
  if (existing) return existing;

  const limiter = new Ratelimit({
    redis: client,
    limiter: Ratelimit.slidingWindow(policy.points, `${policy.durationSec} s`),
    prefix: redisKeys.rateLimitPrefix(routeType),
    analytics: false,
  });
  upstashLimiters.set(cacheKey, limiter);
  return limiter;
}

export async function consumeDistributedRateLimit(params: {
  routeType: string;
  identifier: string;
  cost?: number;
  policy: DistributedRateLimitPolicy;
  explicitBackend?: RedisBackend | null;
}): Promise<DistributedRateLimitOutcome> {
  const cost = Math.max(1, Math.floor(params.cost ?? 1));
  const safeId = params.identifier.trim().slice(0, 128) || 'anonymous';

  // Prefer official @upstash/ratelimit when running against live Upstash REST client
  if (params.explicitBackend === undefined && cost === 1) {
    const upstashLimiter = getUpstashLimiter(params.routeType, params.policy);
    if (upstashLimiter) {
      try {
        const res = await upstashLimiter.limit(safeId);
        const retryAfter = res.success
          ? 0
          : Math.max(1, Math.ceil((res.reset - Date.now()) / 1000));
        if (res.success) redisMetrics.rateLimitAllowed(params.routeType);
        else redisMetrics.rateLimitRejected(params.routeType);
        return {
          handled: true,
          isLimited: !res.success,
          remaining: Math.max(0, res.remaining),
          retryAfter,
          backend: 'upstash-ratelimit',
        };
      } catch (err) {
        if (isRedisAuthError(err)) markRedisAuthBackoff();
        redisMetrics.rateLimitError(params.routeType);
        recordRedisFallback();
        if (params.policy.failClosed) {
          return {
            handled: true,
            isLimited: true,
            remaining: 0,
            retryAfter: 5,
            backend: 'upstash-ratelimit',
            degraded: true,
          };
        }
        return {
          handled: false,
          isLimited: false,
          remaining: params.policy.points,
          retryAfter: 0,
          backend: 'fallback',
          degraded: true,
        };
      }
    }
  }

  const backend =
    params.explicitBackend === undefined ? getRedisBackend() : params.explicitBackend;
  if (!backend) {
    return {
      handled: false,
      isLimited: false,
      remaining: params.policy.points,
      retryAfter: 0,
      backend: 'fallback',
    };
  }

  const key = `${redisKeys.rateLimitPrefix(params.routeType)}:${safeId}`;
  try {
    const res = await backend.eval<Array<number | string>>(
      SLIDING_FIXED_WINDOW_LUA,
      [key],
      [params.policy.points, params.policy.durationSec, cost]
    );
    const allowed = Number(res?.[0]) === 1;
    const remaining = Math.max(0, Number(res?.[1] ?? 0));
    const ttl = Math.max(1, Number(res?.[2] ?? params.policy.durationSec));
    if (allowed) redisMetrics.rateLimitAllowed(params.routeType);
    else redisMetrics.rateLimitRejected(params.routeType);
    return {
      handled: true,
      isLimited: !allowed,
      remaining,
      retryAfter: allowed ? 0 : ttl,
      backend: 'redis-lua',
    };
  } catch (err) {
    if (isRedisAuthError(err)) markRedisAuthBackoff();
    redisMetrics.rateLimitError(params.routeType);
    recordRedisFallback();
    if (params.policy.failClosed) {
      return {
        handled: true,
        isLimited: true,
        remaining: 0,
        retryAfter: 5,
        backend: 'redis-lua',
        degraded: true,
      };
    }
    return {
      handled: false,
      isLimited: false,
      remaining: params.policy.points,
      retryAfter: 0,
      backend: 'fallback',
      degraded: true,
    };
  }
}
