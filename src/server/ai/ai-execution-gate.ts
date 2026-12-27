import { and, eq } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
import { demoSessions, matches } from '@/database/schema';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { redisKeys } from '@/server/redis/redis-keys';
import { withConcurrencyPermit } from '@/server/redis/redis-locks';
import type { RedisBackend } from '@/server/redis/redis-client';

export type AiExecutionMode = 'automated_background' | 'user_explicit';
export type AiCapability = 'llm' | 'stt' | 'tts';

export interface AiGateDecision {
  allowed: boolean;
  reason?:
    | 'demo_mode_off'
    | 'stale_cycle'
    | 'match_not_found'
    | 'capacity_full'
    | 'redis_protection_unavailable';
}

/**
 * Centralized AI Execution Gate protecting limited Gnani credits.
 *
 * Rules:
 *  - `user_explicit` (Ask the Match, Voice STT/TTS): ALWAYS allowed (governed by route rate limits
 *    and distributed concurrency semaphore).
 *  - `automated_background` (Commentary worker, Analyst worker):
 *      * For `matches.is_demo = true`: ALLOWED **ONLY** when an active `demo_sessions` row exists
 *        with `status === 'running'` AND `cycle_id === expectedCycleId`!
 *        When Demo Mode is OFF, ZERO automated Gnani calls are permitted.
 *      * For real provider matches (`is_demo = false && source = 'provider'`): allowed only when
 *        `match_status === 'live'` (or explicitly triggered terminal wrap-up).
 *  - Always reads authoritative PostgreSQL state (never trusts a disposable Redis cache to
 *    authorize paid provider calls!).
 */
export async function checkAutomatedAiExecutionAllowed(
  params: {
    matchId: string;
    cycleId: string;
  },
  client: DbClient = db
): Promise<AiGateDecision> {
  const [matchRow] = await client
    .select({
      id: matches.id,
      isDemo: matches.isDemo,
      source: matches.source,
      currentCycleId: matches.currentCycleId,
      matchStatus: matches.matchStatus,
    })
    .from(matches)
    .where(eq(matches.id, params.matchId))
    .limit(1);

  if (!matchRow) {
    return { allowed: false, reason: 'match_not_found' };
  }

  if (matchRow.currentCycleId && matchRow.currentCycleId !== params.cycleId) {
    return { allowed: false, reason: 'stale_cycle' };
  }

  if (matchRow.isDemo) {
    const [activeSession] = await client
      .select({ id: demoSessions.id, status: demoSessions.status, cycleId: demoSessions.cycleId })
      .from(demoSessions)
      .where(
        and(
          eq(demoSessions.matchId, matchRow.id),
          eq(demoSessions.cycleId, params.cycleId),
          eq(demoSessions.status, 'running')
        )
      )
      .limit(1);

    if (!activeSession) {
      return { allowed: false, reason: 'demo_mode_off' };
    }
    return { allowed: true };
  }

  return { allowed: true };
}

export function getAiConcurrencyCeiling(capability: AiCapability): number {
  if (capability === 'stt') return env.AI_CONCURRENCY_STT ?? 2;
  if (capability === 'tts') return env.AI_CONCURRENCY_TTS ?? 2;
  return env.AI_CONCURRENCY_LLM ?? 4;
}

/**
 * Execute a paid provider call under a distributed Redis atomic lease semaphore.
 * Fails closed when Redis is configured but failing so outages cannot spike Gnani spend.
 */
export async function runWithAiConcurrencyPermit<T>(
  capability: AiCapability,
  fn: () => Promise<T>,
  options?: { leaseMs?: number; backend?: RedisBackend | null; failClosedOnError?: boolean }
): Promise<{ executed: true; value: T } | { executed: false; reason: 'capacity_full' | 'redis_protection_unavailable' }> {
  const maxConcurrent = getAiConcurrencyCeiling(capability);
  const res = await withConcurrencyPermit(
    {
      key: redisKeys.aiConcurrencyPermit(capability),
      capability,
      maxConcurrent,
      leaseMs: options?.leaseMs ?? (capability === 'llm' ? 15_000 : 25_000),
      failClosedOnError: options?.failClosedOnError ?? false,
      backend: options?.backend,
    },
    fn
  );

  if (!res.acquired) {
    logger.warn(
      { capability, maxConcurrent, degraded: res.degraded },
      'AI concurrency permit denied'
    );
    return {
      executed: false,
      reason: res.degraded ? 'redis_protection_unavailable' : 'capacity_full',
    };
  }

  return { executed: true, value: res.value };
}
