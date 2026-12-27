import {
  RateLimiterAbstract,
  RateLimiterMemory,
  RateLimiterRes,
} from 'rate-limiter-flexible';
import { logger } from '@/lib/logger';
import {
  consumeDistributedRateLimit,
  type DistributedRateLimitPolicy,
} from '@/server/redis/redis-rate-limit';

/**
 * Distributed rate limiter backed by Upstash Ratelimit (REST) or atomic Redis Lua (TCP).
 * Falls back cleanly to single-instance memory limiting ONLY when Redis is unconfigured/disabled,
 * or for explicitly fail-open public routes. Security-critical routes (auth, AI, admin/demo)
 * enforce `failClosed: true` when Redis is configured but failing.
 */

export interface RateLimitResult {
  isLimited: boolean;
  remaining: number;
  retryAfter: number;
  limit: number;
  window: number;
  backend?: 'upstash-ratelimit' | 'redis-lua' | 'memory';
  degraded?: boolean;
}

const RATE_LIMIT_CONFIGS: Record<
  string,
  { prefix: string; points: number; duration: number; failClosed: boolean }
> = {
  login: { prefix: 'rl_login', points: 10, duration: 900, failClosed: true },
  signup: { prefix: 'rl_signup', points: 5, duration: 900, failClosed: true },
  password_reset: { prefix: 'rl_pwreset', points: 3, duration: 3600, failClosed: true },
  chat: { prefix: 'rl_chat', points: 5, duration: 10, failClosed: false },
  predictions: { prefix: 'rl_predictions', points: 15, duration: 60, failClosed: false },
  leaderboard: { prefix: 'rl_leaderboard', points: 60, duration: 60, failClosed: false },
  simulate: { prefix: 'rl_simulate', points: 30, duration: 60, failClosed: true },
  demo_control: { prefix: 'rl_demo_control', points: 15, duration: 60, failClosed: true },
  ai_test: { prefix: 'rl_ai_test', points: 10, duration: 60, failClosed: true },
  ai_analyst: { prefix: 'rl_ai_analyst', points: 12, duration: 60, failClosed: true },
  ai_analysis_read: { prefix: 'rl_ai_analysis_read', points: 60, duration: 60, failClosed: false },
  ai_ask: { prefix: 'rl_ai_ask', points: 20, duration: 60, failClosed: true },
  ai_voice_user: { prefix: 'rl_ai_voice_user', points: 12, duration: 60, failClosed: true },
  ai_voice_ip: { prefix: 'rl_ai_voice_ip', points: 20, duration: 60, failClosed: true },
  api: { prefix: 'rl_api', points: 100, duration: 60, failClosed: false },
};

const memoryLimiters = new Map<string, RateLimiterMemory>();

function getMemoryLimiter(type: string): RateLimiterMemory {
  const existing = memoryLimiters.get(type);
  if (existing) return existing;
  const cfg = RATE_LIMIT_CONFIGS[type];
  if (!cfg) {
    throw new Error(`Unknown rate limiter type: ${type}`);
  }
  const limiter = new RateLimiterMemory({
    keyPrefix: cfg.prefix,
    points: cfg.points,
    duration: cfg.duration,
  });
  memoryLimiters.set(type, limiter);
  return limiter;
}

export function getRateLimiter(type: string): RateLimiterAbstract {
  return getMemoryLimiter(type);
}

export function getRateLimitPolicy(type: string): DistributedRateLimitPolicy {
  const cfg = RATE_LIMIT_CONFIGS[type];
  if (!cfg) {
    throw new Error(`Unknown rate limiter type: ${type}`);
  }
  return { points: cfg.points, durationSec: cfg.duration, failClosed: cfg.failClosed };
}

export async function consume(
  type: string,
  identifier: string,
  value: number = 1
): Promise<RateLimitResult> {
  const cfg = RATE_LIMIT_CONFIGS[type];
  if (!cfg) {
    throw new Error(`Unknown rate limiter type: ${type}`);
  }

  const distributed = await consumeDistributedRateLimit({
    routeType: type,
    identifier,
    cost: value,
    policy: { points: cfg.points, durationSec: cfg.duration, failClosed: cfg.failClosed },
  });

  if (distributed.handled) {
    return {
      isLimited: distributed.isLimited,
      remaining: distributed.remaining,
      retryAfter: distributed.retryAfter,
      limit: cfg.points,
      window: cfg.duration,
      backend: distributed.backend === 'fallback' ? 'memory' : distributed.backend,
      degraded: distributed.degraded,
    };
  }

  // Fallback to single-instance memory limiter (when Redis disabled or fail-open route)
  const limiter = getMemoryLimiter(type);
  try {
    const result = await limiter.consume(identifier, value);
    return {
      isLimited: false,
      remaining: result.remainingPoints,
      retryAfter: 0,
      limit: limiter.points,
      window: limiter.duration,
      backend: 'memory',
      degraded: distributed.degraded,
    };
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return {
        isLimited: true,
        remaining: error.remainingPoints,
        retryAfter: Math.max(1, Math.ceil((error.msBeforeNext || 0) / 1000)),
        limit: limiter.points,
        window: limiter.duration,
        backend: 'memory',
        degraded: distributed.degraded,
      };
    }

    logger.error(
      { error: error instanceof Error ? error.message : String(error), type },
      'Rate limiter backend error'
    );
    return {
      isLimited: cfg.failClosed,
      remaining: cfg.failClosed ? 0 : limiter.points,
      retryAfter: cfg.failClosed ? 5 : 0,
      limit: limiter.points,
      window: limiter.duration,
      backend: 'memory',
      degraded: true,
    };
  }
}

export async function getLimit(type: string, identifier: string): Promise<RateLimitResult> {
  const limiter = getMemoryLimiter(type);
  try {
    const result = await limiter.get(identifier);
    if (result === null) {
      return {
        isLimited: false,
        remaining: limiter.points,
        retryAfter: 0,
        limit: limiter.points,
        window: limiter.duration,
        backend: 'memory',
      };
    }
    return {
      isLimited: result.remainingPoints <= 0,
      remaining: result.remainingPoints,
      retryAfter:
        result.remainingPoints <= 0
          ? Math.max(1, Math.ceil((result.msBeforeNext || 0) / 1000))
          : 0,
      limit: limiter.points,
      window: limiter.duration,
      backend: 'memory',
    };
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : String(error), type },
      'Rate limiter get error'
    );
    return {
      isLimited: false,
      remaining: limiter.points,
      retryAfter: 0,
      limit: limiter.points,
      window: limiter.duration,
      backend: 'memory',
    };
  }
}

export function withRateLimit(
  handler: (req: Request, context?: unknown) => Promise<Response>,
  type: string
) {
  return async (req: Request, context?: unknown): Promise<Response> => {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'unknown';

    const result = await consume(type, ip);
    if (result.isLimited) {
      return new Response(
        JSON.stringify({
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many requests',
            details: [],
          },
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': result.retryAfter.toString(),
            'X-RateLimit-Limit': result.limit.toString(),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': (Math.floor(Date.now() / 1000) + result.retryAfter).toString(),
          },
        }
      );
    }

    return handler(req, context);
  };
}
