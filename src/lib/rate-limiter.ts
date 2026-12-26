import {
  RateLimiterAbstract,
  RateLimiterMemory,
  RateLimiterRedis,
  RateLimiterRes,
} from 'rate-limiter-flexible';
import { Redis } from 'ioredis';
import { env, isDevelopment } from './env';
import { logger } from './logger';

/**
 * Rate limiter configuration:
 * - Login: 10 attempts per 15 minutes
 * - Signup: 5 attempts per 15 minutes
 * - Chat: 5 messages per 10 seconds
 * - API: 100 requests per minute
 *
 * Uses Redis when REDIS_URL is configured; falls back cleanly to in-memory
 * single-instance limiting when REDIS_URL is omitted in MVP/dev.
 */

export interface RateLimitResult {
  isLimited: boolean;
  remaining: number;
  retryAfter: number;
  limit: number;
  window: number;
}

const RATE_LIMIT_CONFIGS: Record<string, { prefix: string; points: number; duration: number }> = {
  login: { prefix: 'rl_login', points: 10, duration: 900 },
  signup: { prefix: 'rl_signup', points: 5, duration: 900 },
  chat: { prefix: 'rl_chat', points: 5, duration: 10 },
  simulate: { prefix: 'rl_simulate', points: 30, duration: 60 },
  ai_test: { prefix: 'rl_ai_test', points: 10, duration: 60 },
  ai_analyst: { prefix: 'rl_ai_analyst', points: 12, duration: 60 },
  ai_analysis_read: { prefix: 'rl_ai_analysis_read', points: 60, duration: 60 },
  ai_ask: { prefix: 'rl_ai_ask', points: 20, duration: 60 },
  ai_voice_user: { prefix: 'rl_ai_voice_user', points: 12, duration: 60 },
  ai_voice_ip: { prefix: 'rl_ai_voice_ip', points: 20, duration: 60 },
  api: { prefix: 'rl_api', points: 100, duration: 60 },
  password_reset: { prefix: 'rl_pwreset', points: 3, duration: 3600 },
};

export const redisClient: Redis | null = env.REDIS_URL
  ? new Redis(env.REDIS_URL, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 3,
      retryStrategy: (times: number) => Math.min(times * 50, 2000),
      lazyConnect: true,
    })
  : null;

if (redisClient) {
  redisClient.on('error', (err: Error) => {
    logger.error({ error: err.message }, 'Redis connection error');
  });
  redisClient.on('connect', () => {
    logger.info('Redis connected for rate limiting');
  });
  redisClient.on('close', () => {
    logger.warn('Redis connection closed');
  });
}

const rateLimiters = new Map<string, RateLimiterAbstract>();

export function getRateLimiter(type: string): RateLimiterAbstract {
  const existing = rateLimiters.get(type);
  if (existing) return existing;

  const cfg = RATE_LIMIT_CONFIGS[type];
  if (!cfg) {
    throw new Error(`Unknown rate limiter type: ${type}`);
  }

  const limiter: RateLimiterAbstract = redisClient
    ? new RateLimiterRedis({
        storeClient: redisClient,
        keyPrefix: cfg.prefix,
        points: cfg.points,
        duration: cfg.duration,
      })
    : new RateLimiterMemory({
        keyPrefix: cfg.prefix,
        points: cfg.points,
        duration: cfg.duration,
      });

  rateLimiters.set(type, limiter);

  if (isDevelopment) {
    logger.debug(
      { type, backend: redisClient ? 'redis' : 'memory' },
      'Initialized rate limiter'
    );
  }

  return limiter;
}

/**
 * Consume a rate limit quota.
 * NOTE: rate-limiter-flexible REJECTS with a RateLimiterRes instance when the
 * caller has exceeded the quota — that MUST return `isLimited: true`.
 */
export async function consume(
  type: string,
  identifier: string,
  value: number = 1
): Promise<RateLimitResult> {
  const limiter = getRateLimiter(type);

  try {
    const result = await limiter.consume(identifier, value);
    return {
      isLimited: false,
      remaining: result.remainingPoints,
      retryAfter: 0,
      limit: limiter.points,
      window: limiter.duration,
    };
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return {
        isLimited: true,
        remaining: error.remainingPoints,
        retryAfter: Math.max(1, Math.ceil((error.msBeforeNext || 0) / 1000)),
        limit: limiter.points,
        window: limiter.duration,
      };
    }

    logger.error(
      { error: error instanceof Error ? error.message : String(error), type },
      'Rate limiter backend error'
    );
    return {
      isLimited: false,
      remaining: limiter.points,
      retryAfter: 0,
      limit: limiter.points,
      window: limiter.duration,
    };
  }
}

export async function getLimit(type: string, identifier: string): Promise<RateLimitResult> {
  const limiter = getRateLimiter(type);

  try {
    const result = await limiter.get(identifier);
    if (result === null) {
      return {
        isLimited: false,
        remaining: limiter.points,
        retryAfter: 0,
        limit: limiter.points,
        window: limiter.duration,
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
