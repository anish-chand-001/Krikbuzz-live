import assert from 'node:assert/strict';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local', override: true });

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx] * 100) / 100;
}

async function main() {
  const {
    acquireConcurrencyPermit,
    acquireRedisLock,
    checkRedisHealth,
    consumeDistributedRateLimit,
    getOnlineViewerCount,
    getOrLoadCached,
    getRedisBackend,
    getRedisDiagnosticsSnapshot,
    recordViewerHeartbeat,
    redisKeys,
    releaseConcurrencyPermit,
    releaseRedisLock,
    removeViewerPresence,
    RedisRealtimeFanout,
    resolveRedisConfig,
  } = await import('@/server/redis');

  const cfg = resolveRedisConfig();
  console.log('CONFIG_SUMMARY:', JSON.stringify({
    mode: cfg.mode,
    enabled: cfg.enabled,
    host: cfg.hostSummary,
    namespace: cfg.envNamespace,
    invalidTokenFormat: cfg.invalidTokenFormat,
    configError: cfg.configError,
  }));

  if (cfg.configError || cfg.invalidTokenFormat || cfg.mode !== 'upstash-rest') {
    console.error('UPSTASH_BLOCKED_CONFIG:', cfg.configError ?? `Expected upstash-rest mode, got ${cfg.mode}`);
    process.exit(2);
  }

  const backend = getRedisBackend(cfg);
  assert(backend && backend.mode === 'upstash-rest', 'Expected upstash-rest backend');

  // 1. Direct authenticated PING (STOP immediately on auth failure — never substitute local Redis!)
  const health = await checkRedisHealth(backend);
  if (health.status !== 'ok') {
    console.error('UPSTASH_BLOCKED_AUTH:', JSON.stringify(health));
    process.exit(3);
  }
  console.log(`CHECK 1 PASSED: Live Upstash PING ok (${health.latencyMs}ms)`);

  const runId = `verify-${Date.now()}`;
  const kvKey = `${cfg.envNamespace}:cache:verify:${runId}`;

  // 2. Harmless short-TTL SET/GET/DEL + latency samples
  const samples: number[] = [];
  assert.equal(await backend.set(kvKey, JSON.stringify({ ok: true, runId }), { ex: 30 }), true);
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const val = await backend.get(kvKey);
    samples.push(performance.now() - t0);
    assert(val && val.includes(runId));
  }
  await backend.del(kvKey);
  console.log(`CHECK 2 PASSED: Live Upstash SET/GET/DEL ok (GET p50=${percentile(samples, 50)}ms p95=${percentile(samples, 95)}ms)`);

  // 3. Application cache-aside write/read
  const cacheKey = redisKeys.matchDetail(`verify-${runId}`);
  const loaded = await getOrLoadCached(cacheKey, async () => ({ matchId: runId, score: '12/0' }), {
    bucket: 'verify',
    ttlSeconds: 30,
    backend,
  });
  const cached = await getOrLoadCached(cacheKey, async () => ({ matchId: 'wrong', score: '99/9' }), {
    bucket: 'verify',
    ttlSeconds: 30,
    backend,
  });
  assert.equal(loaded.score, '12/0');
  assert.equal(cached.score, '12/0');
  await backend.del(cacheKey);
  console.log('CHECK 3 PASSED: Live Upstash cache-aside write/hit verified');

  // 4. Atomic Lua lock & compare-and-delete
  const lockKey = redisKeys.cacheLock(`verify-${runId}`);
  const tok = await acquireRedisLock(lockKey, 15_000, backend);
  assert(tok);
  assert.equal(await acquireRedisLock(lockKey, 15_000, backend), null);
  assert.equal(await releaseRedisLock(lockKey, 'wrong-token', backend), false);
  assert.equal(await releaseRedisLock(lockKey, tok, backend), true);
  console.log('CHECK 4 PASSED: Live Upstash atomic Lua lock verified');

  // 5. Atomic Lua concurrency semaphore
  const semKey = `${cfg.envNamespace}:ai:concurrency:verify-${runId}`;
  const p1 = await acquireConcurrencyPermit({ key: semKey, capability: 'llm', maxConcurrent: 1, leaseMs: 15_000, backend });
  const p2 = await acquireConcurrencyPermit({ key: semKey, capability: 'llm', maxConcurrent: 1, leaseMs: 15_000, backend });
  assert(p1.acquired && !p2.acquired);
  await releaseConcurrencyPermit(semKey, p1.token, backend);
  await backend.del(semKey);
  console.log('CHECK 5 PASSED: Live Upstash atomic Lua semaphore verified');

  // 6. Distributed rate limiting (Upstash Ratelimit sliding window)
  const rl1 = await consumeDistributedRateLimit({
    routeType: 'api',
    identifier: `verify-${runId}`,
    policy: { points: 2, durationSec: 30, failClosed: false },
  });
  const rl2 = await consumeDistributedRateLimit({
    routeType: 'api',
    identifier: `verify-${runId}`,
    policy: { points: 2, durationSec: 30, failClosed: false },
  });
  const rl3 = await consumeDistributedRateLimit({
    routeType: 'api',
    identifier: `verify-${runId}`,
    policy: { points: 2, durationSec: 30, failClosed: false },
  });
  assert(!rl1.isLimited && !rl2.isLimited && rl3.isLimited);
  console.log(`CHECK 6 PASSED: Live Upstash distributed rate limit verified (backend=${rl1.backend})`);

  // 7. Presence sorted set
  await recordViewerHeartbeat({ matchId: `verify-${runId}`, cycleId: 'c1', connectionId: 'tab-1', backend });
  assert.equal(await getOnlineViewerCount({ matchId: `verify-${runId}`, cycleId: 'c1', backend }), 1);
  await removeViewerPresence({ matchId: `verify-${runId}`, cycleId: 'c1', connectionId: 'tab-1', backend });
  console.log('CHECK 7 PASSED: Live Upstash presence verified');

  // 8. Redis Streams cross-instance fanout (REST compatible!)
  const nodeA = new RedisRealtimeFanout({ instanceId: `verify-a-${runId}`, backend });
  const nodeB = new RedisRealtimeFanout({ instanceId: `verify-b-${runId}`, backend });
  await nodeA.pollStreamOnce(() => {});
  await nodeB.pollStreamOnce(() => {});
  await nodeA.publishEvent({
    eventId: `evt-${runId}`,
    eventType: 'match_status',
    matchId: `verify-${runId}`,
    publicMatchId: 'verify',
    cycleId: 'c1',
    sequence: 1,
    payload: { status: 'live' },
  });
  const gotB: string[] = [];
  await nodeB.pollStreamOnce(e => { gotB.push(e.eventId); });
  assert(gotB.includes(`evt-${runId}`));
  console.log('CHECK 8 PASSED: Live Upstash Streams fanout verified');

  const diag = getRedisDiagnosticsSnapshot({
    configuredBackend: cfg.mode,
    selectedBackend: backend.mode,
    configError: cfg.configError,
    invalidTokenFormat: cfg.invalidTokenFormat,
  });
  console.log('DIAGNOSTICS:', JSON.stringify(diag));
  console.log('UPSTASH_LIVE_VERIFICATION_PASSED');
}

main().catch(err => {
  console.error('UPSTASH_LIVE_VERIFICATION_FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
