import argon2 from 'argon2';
import { z } from 'zod';
import { withTransaction, type DbTx } from '@/database';
import { userRoles, users } from '@/database/schema';
import { signAuthToken, type CanonicalRole } from '@/server/auth/jwt';

/**
 * Signup schema aligned to PRD §22.1 & docs/backend/API_SPECIFICATION.md §A2.
 * `.strict()` rejects unexpected fields including client-supplied `role`.
 */
export const signupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(80, 'Name must be 80 characters or fewer'),
    email: z
      .string()
      .trim()
      .email('Invalid email format')
      .max(254, 'Email must be 254 characters or fewer'),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128, 'Password must be 128 characters or fewer'),
  })
  .strict();

export type SignupInput = z.infer<typeof signupSchema>;

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: CanonicalRole;
  createdAt: string;
}

export class SignupError extends Error {
  constructor(
    public readonly code: 'EMAIL_ALREADY_EXISTS',
    message: string
  ) {
    super(message);
    this.name = 'SignupError';
  }
}

export function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code === '23505' || e.cause?.code === '23505';
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2.hash(plainPassword, {
    type: argon2.argon2id,
    memoryCost: 19456, // 19 MiB (OWASP baseline)
    timeCost: 2,
    parallelism: 1,
  });
}

/**
 * Atomic fan registration inside an explicit transaction.
 * Unconditionally assigns default `fan` role and relies on the DB unique
 * constraint `users_normalized_email_unique` to prevent duplicate accounts.
 */
export async function createFanAccountTransaction(
  tx: DbTx,
  input: SignupInput,
  hashFn: (password: string) => Promise<string> = hashPassword
): Promise<PublicUser> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const passwordHash = await hashFn(input.password);

  try {
    const [created] = await tx
      .insert(users)
      .values({
        name: input.name.trim(),
        email: input.email.trim(),
        normalizedEmail,
        passwordHash,
        accountStatus: 'active',
      })
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
      });

    await tx.insert(userRoles).values({
      userId: created.id,
      role: 'fan',
    });

    return {
      id: created.id,
      name: created.name,
      email: created.email,
      avatarUrl: created.avatarUrl,
      role: 'fan',
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      throw new SignupError('EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
    }
    throw error;
  }
}

export async function signupFan(
  input: SignupInput,
  options?: {
    txRunner?: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;
    tokenSigner?: (payload: { userId: string; role: CanonicalRole }) => string;
    hashFn?: (password: string) => Promise<string>;
  }
): Promise<{ token: string; user: PublicUser }> {
  const txRunner = options?.txRunner ?? withTransaction;
  const tokenSigner = options?.tokenSigner ?? signAuthToken;
  const hashFn = options?.hashFn ?? hashPassword;

  const user = await txRunner(tx => createFanAccountTransaction(tx, input, hashFn));
  const token = tokenSigner({ userId: user.id, role: user.role });

  return { token, user };
}
