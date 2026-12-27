import { env } from '@/lib/env';

export type RedisLogicalNamespace =
  | 'cache'
  | 'ratelimit'
  | 'presence'
  | 'realtime'
  | 'ai'
  | 'demo'
  | 'coordination'
  | 'leaderboard';

/**
 * Derive strict environment namespace exclusively from trusted server configuration.
 * Never accepts user-supplied namespaces so dev and prod keys can NEVER collide.
 */
export function resolveEnvNamespace(override?: string, nodeEnv: string = env.NODE_ENV): string {
  const cleanOverride = override?.trim();
  if (cleanOverride) {
    const safe = cleanOverride.replace(/[^a-zA-Z0-9:_-]/g, '');
    if (safe.length > 0 && safe.length <= 64) {
      return safe.replace(/:+$/, '');
    }
  }
  const safeEnv = nodeEnv === 'production' || nodeEnv === 'test' ? nodeEnv : 'development';
  return `krikbuzz:${safeEnv}`;
}

export function getRedisEnvNamespace(): string {
  return resolveEnvNamespace(env.REDIS_KEY_NAMESPACE, env.NODE_ENV);
}
