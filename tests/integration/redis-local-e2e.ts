import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { eq } from 'drizzle-orm';

dotenv.config({ path: '.env.local', override: true });

function assertLocalEnv() {
  const dbRaw = process.env.DATABASE_URL;
  if (!dbRaw) throw new Error('Missing DATABASE_URL');
  const u = new URL(dbRaw);
  if (u.hostname !== '127.0.0.1' || u.port !== '5433' || u.pathname !== '/krikbuzz_live_dev') {
    throw new Error(`ABORT: Non-local DB ${u.hostname}:${u.port}${u.pathname}`);
  }
  const rRaw = process.env.REDIS_URL;
  if (!rRaw || !rRaw.includes('127.0.0.1')) {
    throw new Error('ABORT: Set REDIS_URL=redis://127.0.0.1:6380 for local Redis integration test');
  }
}

assertLocalEnv();

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx] * 100) / 100;
}

async function main() {
  // Force TCP local Redis backend (never touches prod or corrupt Upstash token)
  const { db, closePool } = await import('@/database');
  const { matches, users } = await import('@/database/schema');
  const {
    acquireConcurrencyPermit,
    acquireRedisLock,
    checkRedisHealth,
    closeRedisClients,
    consumeDistributedRateLimit,
    getOnlineViewerCount,
    getOrLoadCached,
    invalidateCacheKeys,
    recordViewerHeartbeat,
    redisKeys,
    releaseConcurrencyPermit,
    releaseRedisLock,
    removeViewerPresence,
    RedisRealtimeFanout,
    resolveRedisConfig,
    getRedisBackend,
  } = await import('@/server/redis');
  const { checkAutomatedAiExecutionAllowed } = await import('@/server/ai/ai-execution-gate');
  const { getMatchScorecard } = await import('@/server/services/match-management-service');
  const { getGlobalLeaderboard } = await import('@/server/services/leaderboard-service');
  const {
    startDemoSession,
    stopDemoSession,
    getCurrentDemoSession,
  } = await import('@/server/demo/demo-session.service');

  const cfg = resolveRedisConfig({
    REDIS_ENABLED: true,
    REDIS_URL: process.env.REDIS_URL,
    REDIS_COMMAND_TIMEOUT_MS: 2000,
  });
  const backend = getRedisBackend(cfg);
  assert(backend, 'Expected live local TCP Redis backend');

  try {
    // 1. Health check PING
    const health = await checkRedisHealth(backend);
    assert.equal(health.status, 'ok', `Expected ok health, got ${JSON.stringify(health)}`);
    console.log(`CHECK 1 PASSED: Local Redis PING ok (${health.latencyMs}ms)`);

    // 2. Real Redis atomic Lua lock (compare-and-delete)
    const lk = `test:lock:${Date.now()}`;
    const tok = await acquireRedisLock(lk, 5000, backend);
    assert(tok, 'Lock should acquire');
    assert.equal(await acquireRedisLock(lk, 5000, backend), null, 'Second acquire must block');
    assert.equal(await releaseRedisLock(lk, 'wrong', backend), false, 'Wrong token must not release');
    assert.equal(await releaseRedisLock(lk, tok, backend), true, 'Owner token releases cleanly');
    console.log('CHECK 2 PASSED: Real Redis atomic Lua lock & compare-and-delete verified');

    // 3. Real Redis atomic Lua distributed concurrency semaphore
    const sk = `test:sem:${Date.now()}`;
    const p1 = await acquireConcurrencyPermit({ key: sk, capability: 'llm', maxConcurrent: 2, leaseMs: 5000, backend });
    const p2 = await acquireConcurrencyPermit({ key: sk, capability: 'llm', maxConcurrent: 2, leaseMs: 5000, backend });
    const p3 = await acquireConcurrencyPermit({ key: sk, capability: 'llm', maxConcurrent: 2, leaseMs: 5000, backend });
    assert(p1.acquired && p2.acquired && !p3.acquired);
    await releaseConcurrencyPermit(sk, p1.token, backend);
    const p4 = await acquireConcurrencyPermit({ key: sk, capability: 'llm', maxConcurrent: 2, leaseMs: 5000, backend });
    assert(p4.acquired);
    await releaseConcurrencyPermit(sk, p2.token, backend);
    await releaseConcurrencyPermit(sk, p4.token, backend);
    console.log('CHECK 3 PASSED: Real Redis atomic Lua semaphore verified');

    // 4. Real Redis distributed rate limiting shared across two simulated instances
    const rlId = `user-${Date.now()}`;
    const policy = { points: 3, durationSec: 30, failClosed: true };
    const r1 = await consumeDistributedRateLimit({ routeType: 'ai_ask', identifier: rlId, policy, explicitBackend: backend });
    const r2 = await consumeDistributedRateLimit({ routeType: 'ai_ask', identifier: rlId, policy, explicitBackend: backend });
    const r3 = await consumeDistributedRateLimit({ routeType: 'ai_ask', identifier: rlId, policy, explicitBackend: backend });
    const r4 = await consumeDistributedRateLimit({ routeType: 'ai_ask', identifier: rlId, policy, explicitBackend: backend });
    assert(!r1.isLimited && !r2.isLimited && !r3.isLimited && r4.isLimited);
    console.log('CHECK 4 PASSED: Real Redis atomic Lua distributed rate limiter verified');

    // 5. Real Redis Streams cross-instance fanout (node-1 -> node-2)
    const node1 = new RedisRealtimeFanout({ instanceId: 'node-1', backend });
    const node2 = new RedisRealtimeFanout({ instanceId: 'node-2', backend });
    await node1.pollStreamOnce(() => {});
    await node2.pollStreamOnce(() => {});
    const evtId = `evt-${Date.now()}`;
    const got2: string[] = [];
    const got1: string[] = [];
    assert.equal(
      await node1.publishEvent({
        eventId: evtId,
        eventType: 'delivery.recorded',
        matchId: 'match-1',
        publicMatchId: 'demo',
        cycleId: 'cycle-1',
        sequence: 10,
        payload: { runs: 6 },
      }),
      true
    );
    await node1.pollStreamOnce(e => { got1.push(e.eventId); });
    await node2.pollStreamOnce(e => { got2.push(e.eventId); });
    assert.equal(got1.length, 0, 'Sender must suppress self-event');
    assert.deepEqual(got2, [evtId], 'Peer instance must receive stream event');
    console.log('CHECK 5 PASSED: Real Redis Streams cross-instance fanout verified');

    // 6. Real Redis TTL-based fan presence
    const pMatch = `pm-${Date.now()}`;
    await recordViewerHeartbeat({ matchId: pMatch, cycleId: 'c1', connectionId: 'conn-1', backend });
    await recordViewerHeartbeat({ matchId: pMatch, cycleId: 'c1', connectionId: 'conn-2', backend });
    assert.equal(await getOnlineViewerCount({ matchId: pMatch, cycleId: 'c1', backend }), 2);
    await removeViewerPresence({ matchId: pMatch, cycleId: 'c1', connectionId: 'conn-1', backend });
    assert.equal(await getOnlineViewerCount({ matchId: pMatch, cycleId: 'c1', backend }), 1);
    console.log('CHECK 6 PASSED: Real Redis sorted-set presence verified');

    // 7. Benchmark: Scorecard PostgreSQL-only vs Redis Cache Hit (20 iterations)
    const pgTimes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      await getMatchScorecard('upcoming-t20');
      pgTimes.push(performance.now() - t0);
    }

    const scKey = redisKeys.matchScorecard('upcoming-t20', 'bench');
    await invalidateCacheKeys([scKey], 'bench', backend);
    await getOrLoadCached(scKey, () => getMatchScorecard('upcoming-t20'), {
      bucket: 'match_scorecard',
      ttlSeconds: 30,
      backend,
    });

    const redisTimes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      await getOrLoadCached(scKey, () => getMatchScorecard('upcoming-t20'), {
        bucket: 'match_scorecard',
        ttlSeconds: 30,
        backend,
      });
      redisTimes.push(performance.now() - t0);
    }
    console.log(
      `BENCHMARK Scorecard (20x): PG p50=${percentile(pgTimes, 50)}ms p95=${percentile(pgTimes, 95)}ms | Redis p50=${percentile(redisTimes, 50)}ms p95=${percentile(redisTimes, 95)}ms`
    );

    // 8. Global leaderboard cache benchmark
    const lbPg: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      await getGlobalLeaderboard({ limit: 50, offset: 0 });
      lbPg.push(performance.now() - t0);
    }
    const lbKey = redisKeys.leaderboardGlobal(50, 0);
    await invalidateCacheKeys([lbKey], 'bench', backend);
    await getOrLoadCached(lbKey, () => getGlobalLeaderboard({ limit: 50, offset: 0 }), {
      bucket: 'leaderboard_global',
      ttlSeconds: 30,
      backend,
    });
    const lbRedis: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      await getOrLoadCached(lbKey, () => getGlobalLeaderboard({ limit: 50, offset: 0 }), {
        bucket: 'leaderboard_global',
        ttlSeconds: 30,
        backend,
      });
      lbRedis.push(performance.now() - t0);
    }
    console.log(
      `BENCHMARK Leaderboard (15x): PG p50=${percentile(lbPg, 50)}ms p95=${percentile(lbPg, 95)}ms | Redis p50=${percentile(lbRedis, 50)}ms p95=${percentile(lbRedis, 95)}ms`
    );

    // 9. Demo Mode OFF vs ON AI Execution Gate (real PostgreSQL!)
    const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'admin@demo.krikbuzz.local')).limit(1);
    const [demoMatch] = await db.select().from(matches).where(eq(matches.publicId, 'demo')).limit(1);
    assert(admin && demoMatch);

    const pre = await getCurrentDemoSession();
    if (pre.active) {
      await stopDemoSession({ adminUserId: admin.id, input: { demoSlot: 'primary', reason: 'gate test cleanup' } });
    }
    const [refreshedDemoOff] = await db.select().from(matches).where(eq(matches.id, demoMatch.id)).limit(1);
    const gateOff = await checkAutomatedAiExecutionAllowed({
      matchId: demoMatch.id,
      cycleId: refreshedDemoOff.currentCycleId!,
    });
    assert.equal(gateOff.allowed, false, 'Automated AI MUST be blocked when Demo Mode is OFF');
    assert.equal(gateOff.reason, 'demo_mode_off');
    console.log('CHECK 7 PASSED: AI Execution Gate BLOCKS automated demo Gnani calls when Demo Mode OFF');

    const started = await startDemoSession({
      adminUserId: admin.id,
      input: { demoSlot: 'primary', intervalMs: 3000, idempotencyKey: `redis-gate-${Date.now()}` },
    });
    const gateOn = await checkAutomatedAiExecutionAllowed({
      matchId: demoMatch.id,
      cycleId: started.session.cycleId,
    });
    assert.equal(gateOn.allowed, true, 'Automated AI MUST be allowed for active running demo session');
    const gateStale = await checkAutomatedAiExecutionAllowed({
      matchId: demoMatch.id,
      cycleId: refreshedDemoOff.currentCycleId!,
    });
    assert.equal(gateStale.allowed, false, 'Old cycle MUST be blocked even while new demo session is ON');
    await stopDemoSession({ adminUserId: admin.id, input: { demoSlot: 'primary', sessionId: started.session.id, reason: 'gate test done' } });
    console.log('CHECK 8 PASSED: AI Execution Gate ALLOWS active demo cycle & BLOCKS stale cycle');

    console.log('REDIS_LOCAL_INTEGRATION_PASSED');
  } finally {
    await closeRedisClients();
    await closePool();
  }
}

main().catch(err => {
  console.error('REDIS_LOCAL_INTEGRATION_FAILED:', err);
  process.exit(1);
});
