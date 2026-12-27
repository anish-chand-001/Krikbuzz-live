import { Redis as UpstashRedis } from '@upstash/redis';
import IORedis from 'ioredis';
import { logger } from '@/lib/logger';
import { resolveRedisConfig, type RedisConfig } from './redis-config';
import {
  RedisUnavailableError,
  isRedisAuthError,
  sanitizeRedisErrorMessage,
} from './redis-errors';
import { redisMetrics } from './redis-metrics';
import {
  isRedisInAuthBackoff,
  recordRedisFailure,
  recordRedisSuccess,
  setRedisAuthBackoff,
} from './redis-diagnostics';

export interface RedisStreamEntry {
  id: string;
  fields: Record<string, string>;
}

export type RedisScoreBound = number | '-inf' | '+inf';

/**
 * Minimal command abstraction compatible with BOTH Upstash REST (`@upstash/redis`)
 * and native TCP (`ioredis`). Enables deterministic unit testing with zero mocking hacks.
 */
export interface RedisBackend {
  readonly mode: 'upstash-rest' | 'tcp';
  ping(): Promise<string>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { ex?: number; px?: number; nx?: boolean }): Promise<boolean>;
  del(...keys: string[]): Promise<number>;
  eval<T = unknown>(script: string, keys: string[], args: Array<string | number>): Promise<T>;
  zadd(key: string, score: number, member: string): Promise<number>;
  zrem(key: string, member: string): Promise<number>;
  zremrangebyscore(key: string, min: RedisScoreBound, max: RedisScoreBound): Promise<number>;
  zcard(key: string): Promise<number>;
  zrangebyscore(key: string, min: RedisScoreBound, max: RedisScoreBound): Promise<string[]>;
  expire(key: string, seconds: number): Promise<number>;
  publish(channel: string, message: string): Promise<number>;
  xadd(key: string, maxLen: number, fields: Record<string, string>): Promise<string | null>;
  xread(key: string, afterId: string, count?: number): Promise<RedisStreamEntry[]>;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, op: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new RedisUnavailableError('TIMEOUT', `Redis ${op} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }),
  ]);
}

function normalizeRedisError(err: unknown, op: string): RedisUnavailableError {
  if (err instanceof RedisUnavailableError) return err;
  const msg = sanitizeRedisErrorMessage(err);
  if (isRedisAuthError(err)) {
    return new RedisUnavailableError('AUTH_FAILED', `Redis ${op} auth failed: ${msg}`);
  }
  return new RedisUnavailableError('COMMAND_FAILED', `Redis ${op} failed: ${msg}`);
}

function createUpstashBackend(client: UpstashRedis, timeoutMs: number): RedisBackend {
  const exec = async <T>(op: string, fn: () => Promise<T>): Promise<T> => {
    const start = Date.now();
    try {
      const res = await withTimeout(fn(), timeoutMs, op);
      redisMetrics.commandLatency(op, Date.now() - start);
      recordRedisSuccess(op);
      return res;
    } catch (err) {
      redisMetrics.commandLatency(op, Date.now() - start);
      const norm = normalizeRedisError(err, op);
      recordRedisFailure(norm.code, norm.message, norm.code === 'AUTH_FAILED');
      if (norm.code === 'AUTH_FAILED') setRedisAuthBackoff();
      throw norm;
    }
  };

  return {
    mode: 'upstash-rest',
    ping: () => exec('ping', () => client.ping()),
    get: async key =>
      exec('get', async () => {
        const val = await client.get<unknown>(key);
        if (val === null || val === undefined) return null;
        return typeof val === 'string' ? val : JSON.stringify(val);
      }),
    set: async (key, value, opts) =>
      exec('set', async () => {
        if (opts?.nx && opts?.px) {
          const r = await client.set(key, value, { nx: true, px: opts.px });
          return r === 'OK';
        }
        if (opts?.nx && opts?.ex) {
          const r = await client.set(key, value, { nx: true, ex: opts.ex });
          return r === 'OK';
        }
        if (opts?.nx) {
          const r = await client.set(key, value, { nx: true });
          return r === 'OK';
        }
        if (opts?.px) {
          const r = await client.set(key, value, { px: opts.px });
          return r === 'OK';
        }
        if (opts?.ex) {
          const r = await client.set(key, value, { ex: opts.ex });
          return r === 'OK';
        }
        const r = await client.set(key, value);
        return r === 'OK';
      }),
    del: (...keys) => {
      if (keys.length === 0) return Promise.resolve(0);
      return exec('del', () => client.del(...keys));
    },
    eval: <T = unknown>(script: string, keys: string[], args: Array<string | number>) =>
      exec('eval', () => client.eval<Array<string | number>, T>(script, keys, args)),
    zadd: (key, score, member) =>
      exec('zadd', async () => Number(await client.zadd(key, { score, member }))),
    zrem: (key, member) => exec('zrem', () => client.zrem(key, member)),
    zremrangebyscore: (key, min, max) =>
      exec('zremrangebyscore', () => client.zremrangebyscore(key, min, max)),
    zcard: key => exec('zcard', () => client.zcard(key)),
    zrangebyscore: (key, min, max) =>
      exec('zrangebyscore', async () => {
        const res = await client.zrange<string[]>(key, min, max, { byScore: true });
        return Array.isArray(res) ? res.map(String) : [];
      }),
    expire: (key, seconds) => exec('expire', () => client.expire(key, seconds)),
    publish: (channel, message) => exec('publish', () => client.publish(channel, message)),
    xadd: (key, maxLen, fields) =>
      exec('xadd', async () => {
        const id = await client.xadd(key, '*', fields, {
          trim: { type: 'MAXLEN', threshold: maxLen, comparison: '~' },
        });
        return id ? String(id) : null;
      }),
    xread: (key, afterId, count = 50) =>
      exec('xread', async () => {
        const raw = await client.xread(key, afterId, { count });
        if (!Array.isArray(raw) || raw.length === 0) return [];
        const entries: RedisStreamEntry[] = [];
        for (const streamItem of raw as Array<[string, Array<[string, string[]]>]>) {
          const messages = streamItem?.[1];
          if (!Array.isArray(messages)) continue;
          for (const [id, kv] of messages) {
            const fields: Record<string, string> = {};
            if (Array.isArray(kv)) {
              for (let i = 0; i + 1 < kv.length; i += 2) {
                fields[String(kv[i])] = String(kv[i + 1]);
              }
            } else if (kv && typeof kv === 'object') {
              for (const [k, v] of Object.entries(kv as Record<string, unknown>)) {
                fields[k] = typeof v === 'string' ? v : JSON.stringify(v);
              }
            }
            entries.push({ id: String(id), fields });
          }
        }
        return entries;
      }),
  };
}

function createTcpBackend(client: IORedis, timeoutMs: number): RedisBackend {
  let connectPromise: Promise<void> | null = null;
  const ensureConnected = async () => {
    if (client.status === 'ready' || client.status === 'connect') return;
    if (client.status === 'wait') {
      if (!connectPromise) {
        connectPromise = client.connect().finally(() => {
          connectPromise = null;
        });
      }
      await connectPromise;
    }
  };

  const exec = async <T>(op: string, fn: () => Promise<T>): Promise<T> => {
    const start = Date.now();
    try {
      await withTimeout(ensureConnected(), timeoutMs, `${op}:connect`);
      const res = await withTimeout(fn(), timeoutMs, op);
      redisMetrics.commandLatency(op, Date.now() - start);
      recordRedisSuccess(op);
      return res;
    } catch (err) {
      redisMetrics.commandLatency(op, Date.now() - start);
      const norm = normalizeRedisError(err, op);
      recordRedisFailure(norm.code, norm.message, norm.code === 'AUTH_FAILED');
      throw norm;
    }
  };

  return {
    mode: 'tcp',
    ping: () => exec('ping', () => client.ping()),
    get: key => exec('get', () => client.get(key)),
    set: async (key, value, opts) =>
      exec('set', async () => {
        const args: Array<string | number> = [];
        if (opts?.px) args.push('PX', opts.px);
        else if (opts?.ex) args.push('EX', opts.ex);
        if (opts?.nx) args.push('NX');
        const r = await (client.set as (...a: unknown[]) => Promise<string | null>)(
          key,
          value,
          ...args
        );
        return r === 'OK';
      }),
    del: (...keys) => {
      if (keys.length === 0) return Promise.resolve(0);
      return exec('del', () => client.del(...keys));
    },
    eval: <T = unknown>(script: string, keys: string[], args: Array<string | number>) =>
      exec('eval', async () => (await client.eval(script, keys.length, ...keys, ...args)) as T),
    zadd: (key, score, member) =>
      exec('zadd', async () => Number(await client.zadd(key, score, member))),
    zrem: (key, member) => exec('zrem', () => client.zrem(key, member)),
    zremrangebyscore: (key, min, max) =>
      exec('zremrangebyscore', () => client.zremrangebyscore(key, min, max)),
    zcard: key => exec('zcard', () => client.zcard(key)),
    zrangebyscore: (key, min, max) =>
      exec('zrangebyscore', () => client.zrangebyscore(key, min, max)),
    expire: (key, seconds) => exec('expire', () => client.expire(key, seconds)),
    publish: (channel, message) => exec('publish', () => client.publish(channel, message)),
    xadd: (key, maxLen, fields) =>
      exec('xadd', async () => {
        const flat: string[] = [];
        for (const [k, v] of Object.entries(fields)) {
          flat.push(k, v);
        }
        return client.xadd(key, 'MAXLEN', '~', String(maxLen), '*', ...flat);
      }),
    xread: (key, afterId, count = 50) =>
      exec('xread', async () => {
        const raw = await client.xread('COUNT', String(count), 'STREAMS', key, afterId);
        if (!Array.isArray(raw) || raw.length === 0) return [];
        const entries: RedisStreamEntry[] = [];
        for (const [, messages] of raw as Array<[string, Array<[string, string[]]>]>) {
          for (const [id, kv] of messages) {
            const fields: Record<string, string> = {};
            for (let i = 0; i + 1 < kv.length; i += 2) {
              fields[kv[i]] = kv[i + 1];
            }
            entries.push({ id, fields });
          }
        }
        return entries;
      }),
  };
}

let cachedUpstash: UpstashRedis | null = null;
let cachedTcp: IORedis | null = null;
let cachedBackend: RedisBackend | null = null;
let overrideBackend: RedisBackend | null = null;

/**
 * Test-only hook allowing deterministic fake Redis backend injection.
 */
export function setRedisBackendOverride(backend: RedisBackend | null): void {
  overrideBackend = backend;
}

export function getUpstashRestClient(cfg: RedisConfig = resolveRedisConfig()): UpstashRedis | null {
  if (!cfg.enabled || !cfg.restUrl || !cfg.restToken || cfg.invalidTokenFormat) return null;
  if (isRedisInAuthBackoff()) return null;
  if (cachedUpstash) return cachedUpstash;

  cachedUpstash = new UpstashRedis({
    url: cfg.restUrl,
    token: cfg.restToken,
    // Disable automatic JSON deserialization so our typed cache layer validates envelopes consistently.
    automaticDeserialization: false,
    retry: { retries: 1, backoff: retryCount => Math.min(100 * 2 ** retryCount, 300) },
  });
  return cachedUpstash;
}

export function getTcpRedisClient(cfg: RedisConfig = resolveRedisConfig()): IORedis | null {
  if (!cfg.enabled || !cfg.tcpUrl) return null;
  if (cachedTcp) return cachedTcp;

  cachedTcp = new IORedis(cfg.tcpUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 2,
    connectTimeout: cfg.commandTimeoutMs,
    commandTimeout: cfg.commandTimeoutMs,
    retryStrategy: times => (times > 5 ? null : Math.min(times * 100, 1500)),
    lazyConnect: true,
  });

  cachedTcp.on('error', err => {
    logger.warn({ error: sanitizeRedisErrorMessage(err) }, 'Redis TCP client error');
  });

  return cachedTcp;
}

export function markRedisAuthBackoff(durationMs = 30_000): void {
  setRedisAuthBackoff(durationMs);
}

export function getRedisBackend(cfg: RedisConfig = resolveRedisConfig()): RedisBackend | null {
  if (overrideBackend) return overrideBackend;
  if (!cfg.enabled || cfg.mode === 'disabled' || cfg.invalidTokenFormat) return null;
  if (cfg.mode === 'upstash-rest') {
    if (isRedisInAuthBackoff()) return null;
    if (cachedBackend?.mode === 'upstash-rest') return cachedBackend;
    const client = getUpstashRestClient(cfg);
    if (!client) return null;
    cachedBackend = createUpstashBackend(client, cfg.commandTimeoutMs);
    return cachedBackend;
  }
  if (cachedBackend?.mode === 'tcp') return cachedBackend;
  const tcp = getTcpRedisClient(cfg);
  if (!tcp) return null;
  cachedBackend = createTcpBackend(tcp, cfg.commandTimeoutMs);
  return cachedBackend;
}

export async function closeRedisClients(): Promise<void> {
  if (cachedTcp) {
    try {
      await cachedTcp.quit();
    } catch {
      cachedTcp.disconnect();
    }
    cachedTcp = null;
  }
  cachedUpstash = null;
  cachedBackend = null;
}
