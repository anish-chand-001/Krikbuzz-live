import { invalidateCacheKeys } from './redis-cache';
import { redisKeys } from './redis-keys';
import { DEMO_SLOT_PRIMARY } from '@/server/demo/demo-session.schemas';

/**
 * Post-commit cache invalidation helpers.
 * MUST ONLY be invoked AFTER the authoritative PostgreSQL transaction succeeds.
 */
export async function invalidateMatchReadCaches(params: {
  matchUuid: string;
  publicMatchId?: string | null;
  cycleId?: string | null;
}): Promise<void> {
  const keys: string[] = [
    redisKeys.matchDetail(params.matchUuid),
    redisKeys.matchScorecard(params.matchUuid, 'current'),
    redisKeys.matchOvers(params.matchUuid, 'current'),
  ];
  if (params.publicMatchId) {
    keys.push(
      redisKeys.matchDetail(params.publicMatchId),
      redisKeys.matchScorecard(params.publicMatchId, 'current'),
      redisKeys.matchOvers(params.publicMatchId, 'current')
    );
  }
  if (params.cycleId) {
    keys.push(
      redisKeys.matchScorecard(params.matchUuid, params.cycleId),
      redisKeys.matchOvers(params.matchUuid, params.cycleId)
    );
    if (params.publicMatchId) {
      keys.push(
        redisKeys.matchScorecard(params.publicMatchId, params.cycleId),
        redisKeys.matchOvers(params.publicMatchId, params.cycleId)
      );
    }
  }
  await invalidateCacheKeys(keys, 'match');
}

export async function invalidateLeaderboardCaches(params: {
  matchUuid?: string | null;
  publicMatchId?: string | null;
  cycleId?: string | null;
  isDemo?: boolean;
}): Promise<void> {
  const keys: string[] = [];
  if (!params.isDemo) {
    keys.push(
      redisKeys.leaderboardGlobal(50, 0),
      redisKeys.leaderboardGlobal(25, 0),
      redisKeys.leaderboardGlobal(100, 0)
    );
  }
  if (params.matchUuid) {
    keys.push(
      redisKeys.leaderboardMatch(params.matchUuid, 'current', 50),
      redisKeys.leaderboardMatch(params.matchUuid, 'current', 100)
    );
  }
  if (params.publicMatchId) {
    keys.push(
      redisKeys.leaderboardMatch(params.publicMatchId, 'current', 50),
      redisKeys.leaderboardMatch(params.publicMatchId, 'current', 100)
    );
  }
  if (params.cycleId) {
    if (params.matchUuid) {
      keys.push(
        redisKeys.leaderboardMatch(params.matchUuid, params.cycleId, 50),
        redisKeys.leaderboardMatch(params.matchUuid, params.cycleId, 100),
        redisKeys.predictionSummary(params.matchUuid, params.cycleId)
      );
    }
    if (params.publicMatchId) {
      keys.push(
        redisKeys.leaderboardMatch(params.publicMatchId, params.cycleId, 50),
        redisKeys.leaderboardMatch(params.publicMatchId, params.cycleId, 100),
        redisKeys.predictionSummary(params.publicMatchId, params.cycleId)
      );
    }
  }
  if (keys.length > 0) {
    await invalidateCacheKeys(keys, 'leaderboard');
  }
}

export async function invalidateDemoSessionCache(demoSlot = DEMO_SLOT_PRIMARY): Promise<void> {
  await invalidateCacheKeys([redisKeys.demoActiveSession(demoSlot)], 'demo');
}
