import { describe, expect, it } from 'vitest';
import { resolveRedisConfig } from './redis-config';
import { getRedisDiagnosticsSnapshot } from './redis-diagnostics';
import { createRedisKeys, sanitizeKeySegment } from './redis-keys';
import { resolveEnvNamespace } from './redis-namespaces';
import { sanitizeRedisErrorMessage, isRedisAuthError } from './redis-errors';
import { getCachedValue, getOrLoadCached, setCachedValue } from './redis-cache';
import {
  acquireConcurrencyPermit,
  acquireRedisLock,
  releaseConcurrencyPermit,
  releaseRedisLock,
} from './redis-locks';
import { consumeDistributedRateLimit } from './redis-rate-limit';
import {
  getOnlineViewerCount,
  getTypingUserIds,
  recordViewerHeartbeat,
  removeViewerPresence,
  setTypingIndicator,
} from './redis-presence';
import { RedisRealtimeFanout } from './redis-pubsub';
import type { RedisBackend, RedisStreamEntry } from './redis-client';

/**
 * Deterministic in-memory RedisBackend for unit tests (mirrors Lua lock/semaphore/ratelimit semantics).
 */
function createFakeBackend(options?: { fail?: boolean; authFail?: boolean }): RedisBackend {
  const kv = new Map<string, string>();
  const zsets = new Map<string, Map<string, number>>();
  const streams = new Map<string, RedisStreamEntry[]>();
  let streamSeq = 0;

  const checkFail = () => {
    if (options?.authFail) throw new Error('WRONGPASS invalid or missing auth token');
    if (options?.fail) throw new Error('ECONNREFUSED 127.0.0.1:6379');
  };

  return {
    mode: 'upstash-rest',
    async ping() {
      checkFail();
      return 'PONG';
    },
    async get(key) {
      checkFail();
      return kv.get(key) ?? null;
    },
    async set(key, value, opts) {
      checkFail();
      if (opts?.nx && kv.has(key)) return false;
      kv.set(key, value);
      return true;
    },
    async del(...keys) {
      checkFail();
      let count = 0;
      for (const k of keys) {
        if (kv.delete(k)) count += 1;
      }
      return count;
    },
    async eval<T = unknown>(script: string, keys: string[], args: Array<string | number>) {
      checkFail();
      if (script.includes('redis.call("GET", KEYS[1]) == ARGV[1]')) {
        const cur = kv.get(keys[0]);
        if (cur === String(args[0])) {
          kv.delete(keys[0]);
          return 1 as T;
        }
        return 0 as T;
      }
      if (script.includes('ZREMRANGEBYSCORE')) {
        const nowMs = Number(args[0]);
        const expiresAtMs = Number(args[1]);
        const maxPermits = Number(args[2]);
        const token = String(args[3]);
        const set = zsets.get(keys[0]) ?? new Map<string, number>();
        for (const [m, score] of Array.from(set.entries())) {
          if (score <= nowMs) set.delete(m);
        }
        if (set.size >= maxPermits) {
          zsets.set(keys[0], set);
          return 0 as T;
        }
        set.set(token, expiresAtMs);
        zsets.set(keys[0], set);
        return 1 as T;
      }
      if (script.includes('INCRBY')) {
        const limit = Number(args[0]);
        const windowSec = Number(args[1]);
        const cost = Number(args[2]);
        const cur = Number(kv.get(keys[0]) ?? '0') + cost;
        kv.set(keys[0], String(cur));
        const allowed = cur <= limit ? 1 : 0;
        const remaining = Math.max(0, limit - cur);
        return [allowed, remaining, windowSec] as T;
      }
      throw new Error('Unhandled script in fake backend');
    },
    async zadd(key, score, member) {
      checkFail();
      const set = zsets.get(key) ?? new Map<string, number>();
      const existed = set.has(member);
      set.set(member, score);
      zsets.set(key, set);
      return existed ? 0 : 1;
    },
    async zrem(key, member) {
      checkFail();
      const set = zsets.get(key);
      if (!set) return 0;
      return set.delete(member) ? 1 : 0;
    },
    async zremrangebyscore(key, min, max) {
      checkFail();
      const set = zsets.get(key);
      if (!set) return 0;
      const lo = min === '-inf' ? -Infinity : Number(min);
      const hi = max === '+inf' ? Infinity : Number(max);
      let removed = 0;
      for (const [m, score] of Array.from(set.entries())) {
        if (score >= lo && score <= hi) {
          set.delete(m);
          removed += 1;
        }
      }
      return removed;
    },
    async zcard(key) {
      checkFail();
      return zsets.get(key)?.size ?? 0;
    },
    async zrangebyscore(key, min, max) {
      checkFail();
      const set = zsets.get(key);
      if (!set) return [];
      const lo = min === '-inf' ? -Infinity : Number(min);
      const hi = max === '+inf' ? Infinity : Number(max);
      return Array.from(set.entries())
        .filter(([, score]) => score >= lo && score <= hi)
        .map(([m]) => m);
    },
    async expire() {
      checkFail();
      return 1;
    },
    async publish() {
      checkFail();
      return 0;
    },
    async xadd(key, _maxLen, fields) {
      checkFail();
      streamSeq += 1;
      const id = `${Date.now()}-${streamSeq}`;
      const list = streams.get(key) ?? [];
      list.push({ id, fields });
      streams.set(key, list);
      return id;
    },
    async xread(key, afterId, count = 50) {
      checkFail();
      const list = streams.get(key) ?? [];
      if (afterId === '0-0') return list.slice(0, count);
      const idx = list.findIndex(e => e.id === afterId);
      if (idx === -1) return [];
      return list.slice(idx + 1, idx + 1 + count);
    },
  };
}

describe('Redis namespaces, key builder & secret redaction', () => {
  it('isolates development and production namespaces and prevents colon injection', () => {
    const devKeys = createRedisKeys(resolveEnvNamespace(undefined, 'development'));
    const prodKeys = createRedisKeys(resolveEnvNamespace(undefined, 'production'));

    expect(devKeys.matchDetail('demo')).toBe('krikbuzz:development:cache:match:demo:detail');
    expect(prodKeys.matchDetail('demo')).toBe('krikbuzz:production:cache:match:demo:detail');
    expect(devKeys.matchDetail('demo')).not.toBe(prodKeys.matchDetail('demo'));
    expect(sanitizeKeySegment('demo:admin:override *')).toBe('demo_admin_override__');
  });

  it('redacts tokens and passwords in error messages', () => {
    const secret = 'Bearer abcdef1234567890rediss://user:supersecret@host.example:6379';
    const clean = sanitizeRedisErrorMessage(new Error(secret));
    expect(clean).not.toContain('abcdef1234567890');
    expect(clean).not.toContain('supersecret');
    expect(isRedisAuthError(new Error('WRONGPASS invalid or missing auth token'))).toBe(true);
  });
});

describe('Redis cache-aside, validation, stampede protection & outage fallback', () => {
  it('caches hits, rejects malformed values, and falls back to loader on Redis outage', async () => {
    const backend = createFakeBackend();
    let loads = 0;
    const key = 'test:cache:scorecard';

    const first = await getOrLoadCached(
      key,
      async () => {
        loads += 1;
        return { runs: 42, wickets: 1 };
      },
      { bucket: 'test', ttlSeconds: 5, backend }
    );
    const second = await getOrLoadCached(
      key,
      async () => {
        loads += 1;
        return { runs: 99, wickets: 9 };
      },
      { bucket: 'test', ttlSeconds: 5, backend }
    );

    expect(first).toEqual({ runs: 42, wickets: 1 });
    expect(second).toEqual({ runs: 42, wickets: 1 });
    expect(loads).toBe(1);

    // Malformed cached JSON is safely discarded
    await backend.set(key, '{bad json');
    const badRead = await getCachedValue(key, { bucket: 'test', backend });
    expect(badRead).toBeNull();

    // Redis failure falls back transparently to authoritative loader
    const failing = createFakeBackend({ fail: true });
    await setCachedValue(key, { runs: 1 }, { bucket: 'test', ttlSeconds: 5, backend: failing });
    const fallbackRes = await getOrLoadCached(
      key,
      async () => ({ runs: 120, wickets: 3 }),
      { bucket: 'test', ttlSeconds: 5, backend: failing }
    );
    expect(fallbackRes).toEqual({ runs: 120, wickets: 3 });
  });

  it('deduplicates concurrent cache misses with single-flight', async () => {
    const backend = createFakeBackend();
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await new Promise(r => setTimeout(r, 25));
      return { ok: true };
    };
    const [a, b, c] = await Promise.all([
      getOrLoadCached('test:flight', loader, { bucket: 'test', ttlSeconds: 5, backend }),
      getOrLoadCached('test:flight', loader, { bucket: 'test', ttlSeconds: 5, backend }),
      getOrLoadCached('test:flight', loader, { bucket: 'test', ttlSeconds: 5, backend }),
    ]);
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(loads).toBe(1);
  });
});

describe('Redis atomic locks & distributed concurrency permits', () => {
  it('refuses to release a lock owned by another token', async () => {
    const backend = createFakeBackend();
    const token = await acquireRedisLock('test:lock:1', 5000, backend);
    expect(token).toBeTruthy();

    const blocked = await acquireRedisLock('test:lock:1', 5000, backend);
    expect(blocked).toBeNull();

    expect(await releaseRedisLock('test:lock:1', 'wrong-token', backend)).toBe(false);
    expect(await releaseRedisLock('test:lock:1', token!, backend)).toBe(true);
  });

  it('enforces bounded distributed concurrency and fails closed on Redis outage when requested', async () => {
    const backend = createFakeBackend();
    const p1 = await acquireConcurrencyPermit({
      key: 'test:sem:llm',
      capability: 'llm',
      maxConcurrent: 2,
      leaseMs: 5000,
      backend,
    });
    const p2 = await acquireConcurrencyPermit({
      key: 'test:sem:llm',
      capability: 'llm',
      maxConcurrent: 2,
      leaseMs: 5000,
      backend,
    });
    const p3 = await acquireConcurrencyPermit({
      key: 'test:sem:llm',
      capability: 'llm',
      maxConcurrent: 2,
      leaseMs: 5000,
      backend,
    });
    expect(p1.acquired).toBe(true);
    expect(p2.acquired).toBe(true);
    expect(p3.acquired).toBe(false);

    await releaseConcurrencyPermit('test:sem:llm', p1.token, backend);
    const p4 = await acquireConcurrencyPermit({
      key: 'test:sem:llm',
      capability: 'llm',
      maxConcurrent: 2,
      leaseMs: 5000,
      backend,
    });
    expect(p4.acquired).toBe(true);

    // Fail-closed outage behavior
    const outage = await acquireConcurrencyPermit({
      key: 'test:sem:llm',
      capability: 'llm',
      maxConcurrent: 2,
      leaseMs: 5000,
      failClosedOnError: true,
      backend: createFakeBackend({ fail: true }),
    });
    expect(outage.acquired).toBe(false);
    expect(outage.degraded).toBe(true);
  });
});

describe('Redis distributed rate limiting (failClosed vs failOpen)', () => {
  it('enforces atomic quotas and respects failure policy', async () => {
    const backend = createFakeBackend();
    const policy = { points: 2, durationSec: 60, failClosed: true };
    const r1 = await consumeDistributedRateLimit({ routeType: 'login', identifier: 'ip1', policy, explicitBackend: backend });
    const r2 = await consumeDistributedRateLimit({ routeType: 'login', identifier: 'ip1', policy, explicitBackend: backend });
    const r3 = await consumeDistributedRateLimit({ routeType: 'login', identifier: 'ip1', policy, explicitBackend: backend });
    expect(r1.isLimited).toBe(false);
    expect(r2.isLimited).toBe(false);
    expect(r3.isLimited).toBe(true);
    expect(r3.remaining).toBe(0);

    const closed = await consumeDistributedRateLimit({
      routeType: 'login',
      identifier: 'ip1',
      policy: { points: 10, durationSec: 60, failClosed: true },
      explicitBackend: createFakeBackend({ fail: true }),
    });
    expect(closed.handled).toBe(true);
    expect(closed.isLimited).toBe(true);
    expect(closed.degraded).toBe(true);

    const open = await consumeDistributedRateLimit({
      routeType: 'api',
      identifier: 'ip1',
      policy: { points: 10, durationSec: 60, failClosed: false },
      explicitBackend: createFakeBackend({ fail: true }),
    });
    expect(open.handled).toBe(false);
    expect(open.degraded).toBe(true);
  });
});

describe('Redis presence, typing & cross-instance stream fanout', () => {
  it('tracks multi-tab connections independently without cross-user decrements', async () => {
    const backend = createFakeBackend();
    await recordViewerHeartbeat({ matchId: 'm1', cycleId: 'c1', connectionId: 'tab-a1', backend });
    const count = await recordViewerHeartbeat({ matchId: 'm1', cycleId: 'c1', connectionId: 'tab-a2', backend });
    expect(count).toBe(2);

    await removeViewerPresence({ matchId: 'm1', cycleId: 'c1', connectionId: 'tab-a1', backend });
    expect(await getOnlineViewerCount({ matchId: 'm1', cycleId: 'c1', backend })).toBe(1);

    await setTypingIndicator({ matchId: 'm1', cycleId: 'c1', userId: 'u-1', backend });
    expect(await getTypingUserIds({ matchId: 'm1', cycleId: 'c1', backend })).toEqual(['u-1']);
  });

  it('delivers stream events across instances while suppressing self/duplicate events', async () => {
    const backend = createFakeBackend();
    const nodeA = new RedisRealtimeFanout({ instanceId: 'node-a', backend });
    const nodeB = new RedisRealtimeFanout({ instanceId: 'node-b', backend });
    const receivedByA: string[] = [];
    const receivedByB: string[] = [];

    // Prime cursors
    await nodeA.pollStreamOnce(e => { receivedByA.push(e.eventId); });
    await nodeB.pollStreamOnce(e => { receivedByB.push(e.eventId); });

    // Initialize empty cursor cleanly
    await nodeA.publishEvent({
      eventId: 'evt-1',
      eventType: 'delivery.recorded',
      matchId: 'match-uuid',
      publicMatchId: 'demo',
      cycleId: 'cycle-1',
      sequence: 1,
      payload: { runs: 4 },
    });

    await nodeA.pollStreamOnce(e => { receivedByA.push(e.eventId); });
    await nodeB.pollStreamOnce(e => { receivedByB.push(e.eventId); });
    expect(receivedByA).toEqual([]); // self-suppressed
    expect(receivedByB).toEqual(['evt-1']);
  });
});

describe('Redis strict config protocol & token format validation', () => {
  it('rejects HTTPS REST URL passed as TCP REDIS_URL', () => {
    const cfg = resolveRedisConfig({
      REDIS_ENABLED: true,
      REDIS_URL: 'https://example.upstash.io',
    });
    expect(cfg.enabled).toBe(false);
    expect(cfg.configError).toContain('INVALID_TCP_PROTOCOL');
  });

  it('flags whitespace inside UPSTASH_REDIS_REST_TOKEN without leaking the token', () => {
    const fakeToken = 'part1 part2 part3';
    const cfg = resolveRedisConfig({
      REDIS_ENABLED: true,
      UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: fakeToken,
    });
    expect(cfg.invalidTokenFormat).toBe(true);
    expect(cfg.configError).toContain('INVALID_TOKEN_FORMAT');
    expect(cfg.configError).not.toContain('part1');

    const diag = getRedisDiagnosticsSnapshot({
      configuredBackend: cfg.mode,
      selectedBackend: 'none',
      configError: cfg.configError,
      invalidTokenFormat: cfg.invalidTokenFormat,
    });
    expect(diag.authStatus).toBe('invalid_format');
    expect(diag.connectionStatus).toBe('config_error');
    expect(diag.fallbackActive).toBe(true);
  });
});
