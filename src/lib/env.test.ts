import { describe, it, expect } from 'vitest';
import { parseEnv, requireDatabaseUrl, requireJwtSecret } from './env';

describe('Environment validation (src/lib/env.ts)', () => {
  it('allows single-instance development without Redis, AI, or AWS keys', () => {
    const parsed = parseEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:local@localhost:5432/krikbuzz',
      REDIS_URL: '',
      OPENAI_API_KEY: '',
      AWS_REGION: '',
      AWS_S3_BUCKET: '',
    });

    expect(parsed.REDIS_URL).toBeUndefined();
    expect(parsed.OPENAI_API_KEY).toBeUndefined();
    expect(parsed.AWS_REGION).toBeUndefined();
    expect(parsed.AWS_S3_BUCKET).toBeUndefined();
    expect(parsed.DB_POOL_MAX).toBe(10);
    expect(parsed.REALTIME_PORT).toBe(4001);
  });

  it('rejects invalid URLs and out-of-range numeric settings', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        DATABASE_URL: 'not-a-valid-url',
      })
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        REALTIME_PORT: '99999',
      })
    ).toThrow(/REALTIME_PORT/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        DB_POOL_MIN: '15',
        DB_POOL_MAX: '10',
      })
    ).toThrow(/DB_POOL_MIN/);
  });

  it('never leaks secret values in thrown error messages', () => {
    const weakSecret = 'super-secret-too-short-123';
    try {
      parseEnv({
        NODE_ENV: 'development',
        JWT_SECRET: weakSecret,
      });
      expect.unreachable('Expected parseEnv to throw');
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      expect(msg).toContain('JWT_SECRET');
      expect(msg).not.toContain(weakSecret);
    }
  });

  it('enforces strict checks in production mode', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
      })
    ).toThrow(/DATABASE_URL.*JWT_SECRET/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
        JWT_SECRET: 'a'.repeat(32),
        DB_SSL_MODE: 'disable',
      })
    ).toThrow(/DB_SSL_MODE/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
        JWT_SECRET: 'a'.repeat(32),
        DB_SSL_MODE: 'require',
      })
    ).toThrow(/DB_SSL_MODE/);

    const prodVerified = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:6543/postgres',
      JWT_SECRET: 'a'.repeat(32),
      DB_SSL_MODE: 'verify-full',
      DB_SSL_CA_PATH: 'certs/prod-ca-2021.crt',
    });
    expect(prodVerified.DB_SSL_MODE).toBe('verify-full');
    expect(prodVerified.DB_SSL_CA_PATH).toBe('certs/prod-ca-2021.crt');
  });

  it('fails fast in requireDatabaseUrl and requireJwtSecret when unset', () => {
    const empty = parseEnv({ NODE_ENV: 'test' });
    expect(() => requireDatabaseUrl(empty)).toThrow(/DATABASE_URL/);
    expect(() => requireJwtSecret(empty)).toThrow(/JWT_SECRET/);
  });

  it('accepts empty Gnani fallback key and defaults model/base URL/failover', () => {
    const parsed = parseEnv({
      NODE_ENV: 'development',
      GNANI_BASE_URL: 'https://api.vachana.ai/v1',
      GNANI_MODEL: 'evon-v3.5',
      GNANI_API_KEY_PRIMARY: 'primary-test-token',
      GNANI_API_KEY_FALLBACK: '',
      GNANI_FAILOVER_ENABLED: 'true',
    });

    expect(parsed.GNANI_BASE_URL).toBe('https://api.vachana.ai/v1');
    expect(parsed.GNANI_MODEL).toBe('evon-v3.5');
    expect(parsed.GNANI_API_KEY_PRIMARY).toBe('primary-test-token');
    expect(parsed.GNANI_API_KEY_FALLBACK).toBeUndefined();
    expect(parsed.GNANI_FAILOVER_ENABLED).toBe(true);
    expect(parsed.GNANI_TIMEOUT_MS).toBe(30000);
  });
});
