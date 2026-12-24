import { describe, it, expect } from 'vitest';
import { resolveSslConfig } from './index';

describe('Database connection helpers (src/database/index.ts)', () => {
  it('disables TLS for localhost URLs by default', () => {
    expect(resolveSslConfig('postgresql://postgres:pass@localhost:5432/krikbuzz')).toBe(false);
    expect(resolveSslConfig('postgresql://postgres:pass@127.0.0.1:5432/krikbuzz')).toBe(false);
  });

  it('enables verified TLS for remote Supabase hosts by default', () => {
    expect(
      resolveSslConfig('postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres')
    ).toEqual({ rejectUnauthorized: true });
  });

  it('honors explicit DB_SSL_MODE overrides', () => {
    expect(resolveSslConfig('postgresql://localhost:5432/db', 'verify-full')).toEqual({
      rejectUnauthorized: true,
    });
    expect(resolveSslConfig('postgresql://localhost:5432/db', 'require')).toEqual({
      rejectUnauthorized: false,
    });
    expect(resolveSslConfig('postgresql://remote.example.com:5432/db', 'disable')).toBe(false);
  });

  it('loads CA bundle when caPath is supplied for verify-full and fails closed if missing', () => {
    const cfg = resolveSslConfig(
      'postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:6543/postgres',
      'verify-full',
      'certs/prod-ca-2021.crt'
    );
    expect(cfg).toMatchObject({ rejectUnauthorized: true });
    expect((cfg as { ca: string }).ca).toContain('BEGIN CERTIFICATE');

    expect(() =>
      resolveSslConfig(
        'postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:6543/postgres',
        'verify-full',
        'certs/does-not-exist.crt'
      )
    ).toThrow();
  });
});
