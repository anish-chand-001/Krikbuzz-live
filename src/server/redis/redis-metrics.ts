import { incCounter, recordTiming } from '@/lib/observability/metrics';

/**
 * Low-cardinality Redis observability helpers layered over existing metrics registry.
 * Never records user IDs, secrets, prompts, or raw keys.
 */
export const redisMetrics = {
  cacheHit: (bucket: string) => incCounter(`redis.cache.hit.${bucket}`),
  cacheMiss: (bucket: string) => incCounter(`redis.cache.miss.${bucket}`),
  cacheError: (bucket: string) => incCounter(`redis.cache.error.${bucket}`),
  cacheInvalidated: (bucket: string) => incCounter(`redis.cache.invalidated.${bucket}`),
  cacheStampedeSaved: (bucket: string) => incCounter(`redis.cache.stampede_saved.${bucket}`),
  rateLimitAllowed: (route: string) => incCounter(`redis.ratelimit.allowed.${route}`),
  rateLimitRejected: (route: string) => incCounter(`redis.ratelimit.rejected.${route}`),
  rateLimitError: (route: string) => incCounter(`redis.ratelimit.error.${route}`),
  realtimePublished: () => incCounter('redis.realtime.published'),
  realtimeReceived: () => incCounter('redis.realtime.received'),
  realtimeDuplicate: () => incCounter('redis.realtime.duplicate'),
  realtimeError: () => incCounter('redis.realtime.error'),
  presenceHeartbeat: () => incCounter('redis.presence.heartbeat'),
  presenceError: () => incCounter('redis.presence.error'),
  aiPermitAcquired: (cap: string) => incCounter(`redis.ai.permit_acquired.${cap}`),
  aiPermitRejected: (cap: string) => incCounter(`redis.ai.permit_rejected.${cap}`),
  aiPermitError: (cap: string) => incCounter(`redis.ai.permit_error.${cap}`),
  aiContextHit: () => incCounter('redis.ai.context.hit'),
  aiContextMiss: () => incCounter('redis.ai.context.miss'),
  commandLatency: (op: string, durationMs: number) => recordTiming(`redis.cmd.${op}`, durationMs),
};
