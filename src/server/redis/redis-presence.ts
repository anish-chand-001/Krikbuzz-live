import { getRedisBackend, type RedisBackend } from './redis-client';
import { redisKeys, sanitizeKeySegment } from './redis-keys';
import { redisMetrics } from './redis-metrics';

const DEFAULT_PRESENCE_TTL_SEC = 45;
const DEFAULT_TYPING_TTL_SEC = 6;

/**
 * TTL-based fan presence using a Redis sorted set (`member = connectionId`, `score = expiresAtMs`).
 * - Handles multiple tabs/devices cleanly because each socket has its own unique connectionId.
 * - Expired heartbeats automatically fall off without leaking counts.
 * - One user cannot decrement another user's presence entry.
 */
export async function recordViewerHeartbeat(params: {
  matchId: string;
  cycleId: string;
  connectionId: string;
  ttlSeconds?: number;
  backend?: RedisBackend | null;
}): Promise<number | null> {
  const backend = params.backend === undefined ? getRedisBackend() : params.backend;
  if (!backend) return null;

  const ttlSec = Math.max(15, params.ttlSeconds ?? DEFAULT_PRESENCE_TTL_SEC);
  const nowMs = Date.now();
  const expiresAtMs = nowMs + ttlSec * 1000;
  const key = redisKeys.presenceMatch(params.matchId, params.cycleId);
  const member = sanitizeKeySegment(params.connectionId);

  try {
    await backend.zremrangebyscore(key, '-inf', nowMs);
    await backend.zadd(key, expiresAtMs, member);
    await backend.expire(key, ttlSec * 2);
    redisMetrics.presenceHeartbeat();
    return await backend.zcard(key);
  } catch {
    redisMetrics.presenceError();
    return null;
  }
}

export async function removeViewerPresence(params: {
  matchId: string;
  cycleId: string;
  connectionId: string;
  backend?: RedisBackend | null;
}): Promise<void> {
  const backend = params.backend === undefined ? getRedisBackend() : params.backend;
  if (!backend) return;

  const key = redisKeys.presenceMatch(params.matchId, params.cycleId);
  const member = sanitizeKeySegment(params.connectionId);
  await backend.zrem(key, member).catch(() => undefined);
}

export async function getOnlineViewerCount(params: {
  matchId: string;
  cycleId: string;
  backend?: RedisBackend | null;
}): Promise<number | null> {
  const backend = params.backend === undefined ? getRedisBackend() : params.backend;
  if (!backend) return null;

  const key = redisKeys.presenceMatch(params.matchId, params.cycleId);
  try {
    await backend.zremrangebyscore(key, '-inf', Date.now());
    return await backend.zcard(key);
  } catch {
    redisMetrics.presenceError();
    return null;
  }
}

/**
 * Ephemeral chat typing indicators scoped to (matchId, cycleId).
 * Never exposes emails or tokens; stores only user display reference with short TTL.
 */
export async function setTypingIndicator(params: {
  matchId: string;
  cycleId: string;
  userId: string;
  ttlSeconds?: number;
  backend?: RedisBackend | null;
}): Promise<void> {
  const backend = params.backend === undefined ? getRedisBackend() : params.backend;
  if (!backend) return;

  const ttlSec = Math.max(3, Math.min(15, params.ttlSeconds ?? DEFAULT_TYPING_TTL_SEC));
  const nowMs = Date.now();
  const key = redisKeys.typingMatch(params.matchId, params.cycleId);
  const member = sanitizeKeySegment(params.userId);

  try {
    await backend.zremrangebyscore(key, '-inf', nowMs);
    await backend.zadd(key, nowMs + ttlSec * 1000, member);
    await backend.expire(key, ttlSec * 2);
  } catch {
    redisMetrics.presenceError();
  }
}

export async function getTypingUserIds(params: {
  matchId: string;
  cycleId: string;
  backend?: RedisBackend | null;
}): Promise<string[]> {
  const backend = params.backend === undefined ? getRedisBackend() : params.backend;
  if (!backend) return [];

  const nowMs = Date.now();
  const key = redisKeys.typingMatch(params.matchId, params.cycleId);
  try {
    await backend.zremrangebyscore(key, '-inf', nowMs);
    return await backend.zrangebyscore(key, nowMs, '+inf');
  } catch {
    redisMetrics.presenceError();
    return [];
  }
}
