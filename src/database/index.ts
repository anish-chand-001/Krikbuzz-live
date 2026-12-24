import { readFileSync } from 'node:fs';
import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from './schema';
import { env, requireDatabaseUrl } from '../lib/env';
import { logger } from '../lib/logger';

export type DbSchema = typeof schema;
export type DbClient = NodePgDatabase<DbSchema>;
export type DbTx = NodePgDatabase<DbSchema>;

/**
 * Determine TLS settings for PostgreSQL connections.
 * - Explicit DB_SSL_MODE overrides auto-detection.
 * - Remote hosts (e.g. Supabase pooler/direct) default to TLS enabled with
 *   certificate & hostname verification unless explicitly configured otherwise.
 * - When caPath (DB_SSL_CA_PATH) is provided for verified TLS, loads the CA
 *   certificate from disk and fails closed if unreadable.
 * - Localhost dev/test defaults to TLS disabled.
 */
export function resolveSslConfig(
  connectionString: string,
  sslMode?: 'disable' | 'require' | 'verify-full',
  caPath?: string
): PoolConfig['ssl'] {
  if (sslMode === 'disable') return false;
  if (sslMode === 'require') return { rejectUnauthorized: false };

  const buildVerifiedSsl = (): PoolConfig['ssl'] => {
    if (caPath) {
      return {
        rejectUnauthorized: true,
        ca: readFileSync(caPath, 'utf8'),
      };
    }
    return { rejectUnauthorized: true };
  };

  if (sslMode === 'verify-full') return buildVerifiedSsl();

  try {
    const parsed = new URL(connectionString);
    const isLocal =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1';
    return isLocal ? false : buildVerifiedSsl();
  } catch {
    return env.NODE_ENV === 'production' ? buildVerifiedSsl() : false;
  }
}

export function createPoolConfig(connectionString: string): PoolConfig {
  return {
    connectionString,
    max: env.DB_POOL_MAX,
    min: env.DB_POOL_MIN,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ssl: resolveSslConfig(connectionString, env.DB_SSL_MODE, env.DB_SSL_CA_PATH),
  };
}

// Keep a singleton pool across Next.js dev hot-reloads without connecting eagerly
// when DATABASE_URL is absent (e.g. pure unit tests / static builds).
const globalForDb = globalThis as unknown as {
  __krikbuzzPgPool?: Pool;
  __krikbuzzDb?: DbClient;
};

function createPool(): Pool {
  const connectionString = requireDatabaseUrl(env);
  const created = new Pool(createPoolConfig(connectionString));
  created.on('error', err => {
    logger.error({ error: err.message }, 'Unexpected PostgreSQL pool error');
  });
  return created;
}

export function getPool(): Pool {
  if (!globalForDb.__krikbuzzPgPool) {
    globalForDb.__krikbuzzPgPool = createPool();
  }
  return globalForDb.__krikbuzzPgPool;
}

export function getDb(): DbClient {
  if (!globalForDb.__krikbuzzDb) {
    globalForDb.__krikbuzzDb = drizzle(getPool(), {
      schema,
      logger: env.NODE_ENV === 'development',
    });
  }
  return globalForDb.__krikbuzzDb;
}

/**
 * Lazy proxy export preserving `import { db } from '@/database'` without opening
 * connections at module import time when DATABASE_URL is unset in tests/builds.
 */
export const db: DbClient = new Proxy({} as DbClient, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});

/**
 * Typed PostgreSQL transaction helper.
 * Passes a schema-aware Drizzle transaction instance (`tx.query.*` fully typed)
 * and guarantees ROLLBACK on thrown errors.
 */
export async function withTransaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
  const client: PoolClient = await getPool().connect();
  try {
    await client.query('BEGIN');
    const txDb = drizzle(client, {
      schema,
      logger: env.NODE_ENV === 'development',
    });
    const result = await fn(txDb);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      logger.error(
        { error: rollbackError instanceof Error ? rollbackError.message : 'unknown' },
        'PostgreSQL transaction rollback failed'
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth(): Promise<{ ok: boolean; latencyMs: number }> {
  const start = Date.now();
  await getDb().execute(sql`SELECT 1 as health`);
  return { ok: true, latencyMs: Date.now() - start };
}

export async function closePool(): Promise<void> {
  if (globalForDb.__krikbuzzPgPool) {
    const toClose = globalForDb.__krikbuzzPgPool;
    globalForDb.__krikbuzzPgPool = undefined;
    globalForDb.__krikbuzzDb = undefined;
    await toClose.end();
  }
}

export { schema };
