import { describe, it, expect, vi } from 'vitest';
import * as envModule from '@/lib/env';
import {
  SignupError,
  createFanAccountTransaction,
  isPgUniqueViolation,
  signupFan,
  signupSchema,
} from './auth-service';
import { signAuthToken, verifyAuthToken, AuthError } from '@/server/auth/jwt';

describe('Signup & Auth service (Phase 9)', () => {

  it('validates signup payloads strictly and blocks role escalation attempts', () => {
    const ok = signupSchema.safeParse({
      name: '  Virat Fan  ',
      email: 'Fan@Example.com',
      password: 'strong-password-123',
    });
    expect(ok.success).toBe(true);

    // Client trying to pass role: 'admin' MUST be rejected by .strict()
    const escalated = signupSchema.safeParse({
      name: 'Attacker',
      email: 'atk@example.com',
      password: 'strong-password-123',
      role: 'admin',
    });
    expect(escalated.success).toBe(false);

    // Password shorter than 10 chars rejected
    const weak = signupSchema.safeParse({
      name: 'Short',
      email: 'short@example.com',
      password: 'short',
    });
    expect(weak.success).toBe(false);
  });

  it('detects PostgreSQL unique constraint violations (23505) both top-level and wrapped', () => {
    expect(isPgUniqueViolation({ code: '23505' })).toBe(true);
    expect(isPgUniqueViolation({ cause: { code: '23505' } })).toBe(true);
    expect(isPgUniqueViolation({ code: '23503' })).toBe(false);
    expect(isPgUniqueViolation(null)).toBe(false);
  });

  it('creates fan account inside TX with normalized email, hashed password, and never leaks hash', async () => {
    const insertedUsers: Record<string, unknown>[] = [];
    const insertedRoles: Record<string, unknown>[] = [];

    const fakeTx = {
      insert: vi.fn((_table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if ('passwordHash' in vals) {
            insertedUsers.push(vals);
            return {
              returning: async () => [
                {
                  id: '11111111-1111-4111-8111-111111111111',
                  name: vals.name,
                  email: vals.email,
                  avatarUrl: null,
                  createdAt: new Date('2026-12-23T00:00:00.000Z'),
                },
              ],
            };
          }
          insertedRoles.push(vals);
          return Promise.resolve();
        },
      })),
    };

    const result = await signupFan(
      {
        name: 'Anish Fan',
        email: '  Anish@Example.COM ',
        password: 'super-safe-password-99',
      },
      {
        txRunner: fn => fn(fakeTx as never),
        hashFn: async () => '$argon2id$v=19$m=19456,t=2,p=1$fakehash',
        tokenSigner: ({ userId, role }) => `tok:${userId}:${role}`,
      }
    );

    expect(insertedUsers[0].normalizedEmail).toBe('anish@example.com');
    expect(insertedUsers[0].passwordHash).toBe('$argon2id$v=19$m=19456,t=2,p=1$fakehash');
    expect(insertedUsers[0].passwordHash).not.toContain('super-safe-password-99');
    expect(insertedRoles[0]).toEqual({
      userId: '11111111-1111-4111-8111-111111111111',
      role: 'fan',
    });

    expect(result.user.role).toBe('fan');
    expect('passwordHash' in result.user).toBe(false);
    expect(result.token).toBe('tok:11111111-1111-4111-8111-111111111111:fan');
  });

  it('maps duplicate email constraint violation (23505) to EMAIL_ALREADY_EXISTS', async () => {
    const fakeTx = {
      insert: vi.fn(() => ({
        values: () => ({
          returning: async () => {
            throw { code: '23505' };
          },
        }),
      })),
    };

    await expect(
      createFanAccountTransaction(
        fakeTx as never,
        { name: 'Dup', email: 'dup@example.com', password: 'password-1234' },
        async () => 'hashed'
      )
    ).rejects.toBeInstanceOf(SignupError);
  });

  it('signs and verifies HS256 JWTs and rejects tampered tokens', () => {
    const spy = vi
      .spyOn(envModule, 'requireJwtSecret')
      .mockReturnValue('test-jwt-secret-at-least-32-chars-long!!');
    try {
      const token = signAuthToken({
        userId: '22222222-2222-4222-8222-222222222222',
        role: 'fan',
      });
      const claims = verifyAuthToken(token);
      expect(claims.sub).toBe('22222222-2222-4222-8222-222222222222');
      expect(claims.role).toBe('fan');
      expect(claims.iss).toBe('krikbuzz-live');

      expect(() => verifyAuthToken(`${token}tampered`)).toThrow(AuthError);
    } finally {
      spy.mockRestore();
    }
  });
});
