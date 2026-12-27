import { getRedisEnvNamespace, type RedisLogicalNamespace } from './redis-namespaces';

/**
 * Sanitize a key segment so untrusted input cannot inject colons, wildcards,
 * spaces, or control characters into Redis keys.
 */
export function sanitizeKeySegment(raw: string, fallback = 'unknown'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

function buildKey(
  namespace: RedisLogicalNamespace,
  parts: Array<string | number>,
  envPrefix: string = getRedisEnvNamespace()
): string {
  const safeParts = parts.map(p => sanitizeKeySegment(String(p)));
  return `${envPrefix}:${namespace}:${safeParts.join(':')}`;
}

/**
 * Centralized typed Redis key builder.
 * Never embed API secrets, passwords, emails, JWTs, or raw audio in keys.
 */
export function createRedisKeys(envPrefix: string = getRedisEnvNamespace()) {
  return {
    envPrefix,

    // Match data caches
    matchList: (queryHash: string) => buildKey('cache', ['matches', 'list', queryHash], envPrefix),
    matchDetail: (matchId: string) => buildKey('cache', ['match', matchId, 'detail'], envPrefix),
    matchScorecard: (matchId: string, cycleId: string) =>
      buildKey('cache', ['match', matchId, cycleId, 'scorecard'], envPrefix),
    matchOvers: (matchId: string, cycleId: string) =>
      buildKey('cache', ['match', matchId, cycleId, 'overs'], envPrefix),
    matchDeliveries: (matchId: string, cycleId: string, cursor: number, limit: number) =>
      buildKey('cache', ['match', matchId, cycleId, 'deliveries', cursor, limit], envPrefix),

    // Leaderboard & prediction caches (demo strictly isolated from global!)
    leaderboardGlobal: (limit: number, offset: number) =>
      buildKey('leaderboard', ['global', limit, offset], envPrefix),
    leaderboardMatch: (matchId: string, cycleId: string, limit: number) =>
      buildKey('leaderboard', ['match', matchId, cycleId, limit], envPrefix),
    leaderboardDemo: (sessionId: string, limit: number) =>
      buildKey('leaderboard', ['demo', sessionId, limit], envPrefix),
    predictionSummary: (matchId: string, cycleId: string) =>
      buildKey('cache', ['predictions', matchId, cycleId, 'summary'], envPrefix),

    // Rate limiting prefix (scoped per route/env)
    rateLimitPrefix: (routeType: string) =>
      buildKey('ratelimit', [routeType], envPrefix),

    // AI intelligence context, answer cache, concurrency permits
    aiContext: (matchId: string, cycleId: string, lastSeq: number, version: string) =>
      buildKey('ai', ['context', matchId, cycleId, version, lastSeq], envPrefix),
    aiAskCache: (matchId: string, cycleId: string, lastSeq: number, queryHash: string) =>
      buildKey('ai', ['ask', matchId, cycleId, lastSeq, queryHash], envPrefix),
    aiConcurrencyPermit: (capability: 'llm' | 'stt' | 'tts' | 'provider') =>
      buildKey('ai', ['concurrency', capability], envPrefix),

    // Demo session read cache (NEVER authoritative for simulator ownership!)
    demoActiveSession: (demoSlot: string) =>
      buildKey('demo', ['slot', demoSlot, 'active'], envPrefix),
    demoMatchNamespace: (sessionId: string, matchId: string, cycleId: string) =>
      buildKey('demo', ['session', sessionId, matchId, cycleId], envPrefix),

    // Fan presence & chat typing indicators (TTL-based)
    presenceMatch: (matchId: string, cycleId: string) =>
      buildKey('presence', ['match', matchId, cycleId], envPrefix),
    typingMatch: (matchId: string, cycleId: string) =>
      buildKey('presence', ['typing', matchId, cycleId], envPrefix),

    // Realtime cross-instance fanout
    realtimeStream: () => buildKey('realtime', ['events', 'stream'], envPrefix),
    realtimeChannel: (scope: string = 'all') => buildKey('realtime', ['pubsub', scope], envPrefix),

    // Coordination / short-lived cache-stampede locks (NEVER replaces PG fencing!)
    cacheLock: (targetKey: string) =>
      buildKey('coordination', ['lock', sanitizeKeySegment(targetKey)], envPrefix),
    jobDedupe: (jobType: string, dedupeHash: string) =>
      buildKey('coordination', ['dedupe', jobType, dedupeHash], envPrefix),
  };
}

export const redisKeys = createRedisKeys();
