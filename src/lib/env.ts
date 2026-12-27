import { z } from 'zod';

/**
 * Convert blank strings from .env files to undefined so optional values
 * are treated cleanly as unset rather than failing URL/enum checks.
 */
const optionalString = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(1).optional()
);

const optionalUrl = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().url().optional()
);

const optionalInt = (min: number, max: number) =>
  z.preprocess(
    val => {
      if (val === undefined || val === null) return undefined;
      if (typeof val === 'string' && val.trim() === '') return undefined;
      return Number(val);
    },
    z.number().int().min(min).max(max).optional()
  );

export const envSchema = z
  .object({
    // Application
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    APP_URL: z.string().url().default('http://localhost:3000'),
    NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
    NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:3000'),
    NEXT_PUBLIC_WS_URL: z.string().url().default('ws://localhost:4001/ws'),

    // Database — Supabase PostgreSQL (server-side only; NEVER expose to client)
    DATABASE_URL: optionalUrl,
    DIRECT_DATABASE_URL: optionalUrl,
    DB_POOL_MAX: optionalInt(1, 100).default(10),
    DB_POOL_MIN: optionalInt(0, 20).default(0),
    DB_SSL_MODE: z.preprocess(
      val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z.enum(['disable', 'require', 'verify-full']).optional()
    ),
    DB_SSL_CA_PATH: optionalString,

    // Authentication (server-side only)
    JWT_SECRET: optionalString,
    JWT_EXPIRES_IN: z.string().min(1).default('4h'),

    // Optional Redis (Upstash REST primary for Next.js/serverless/workers, or TCP REDIS_URL for native Pub/Sub)
    REDIS_URL: optionalUrl,
    UPSTASH_REDIS_REST_URL: optionalUrl,
    UPSTASH_REDIS_REST_TOKEN: optionalString,
    REDIS_KEY_NAMESPACE: optionalString,
    REDIS_COMMAND_TIMEOUT_MS: optionalInt(200, 15000).default(2000),
    REDIS_ENABLED: z
      .preprocess(val => {
        if (val === undefined || val === null) return undefined;
        if (typeof val === 'string') {
          const normalized = val.trim().toLowerCase();
          if (normalized === '') return undefined;
          if (normalized === 'true' || normalized === '1') return true;
          if (normalized === 'false' || normalized === '0') return false;
        }
        return val;
      }, z.boolean().optional())
      .default(true),
    AI_CONCURRENCY_LLM: optionalInt(1, 32).default(4),
    AI_CONCURRENCY_STT: optionalInt(1, 16).default(2),
    AI_CONCURRENCY_TTS: optionalInt(1, 16).default(2),

    // Realtime service (EC2 WebSocket runtime)
    REALTIME_PORT: optionalInt(1, 65535).default(4001),
    REALTIME_PATH: z.string().startsWith('/').default('/ws'),
    REALTIME_HEARTBEAT_INTERVAL_MS: optionalInt(1000, 120000).default(25000),
    REALTIME_RECONCILIATION_INTERVAL_MS: optionalInt(250, 60000).default(2000),
    REALTIME_MAX_BUFFERED_FRAMES: optionalInt(8, 10000).default(128),
    REALTIME_MAX_BUFFERED_BYTES: optionalInt(4096, 16 * 1024 * 1024).default(262144),

    // Optional AWS S3 (prefer EC2 IAM instance role over static keys)
    AWS_REGION: optionalString,
    AWS_S3_BUCKET: optionalString,
    AWS_S3_BACKUP_PREFIX: z.string().default('backups/'),
    AWS_S3_ASSETS_PREFIX: z.string().default('assets/'),
    AWS_S3_ENDPOINT: optionalUrl,

    // Optional AI providers (core scoring runs without AI)
    AI_PROVIDER: z.preprocess(
      val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z.enum(['gnani', 'openai', 'gemini', 'groq']).optional()
    ),
    GNANI_BASE_URL: optionalUrl.default('https://api.vachana.ai/v1'),
    GNANI_MODEL: optionalString.default('evon-v3.5'),
    GNANI_API_KEY_PRIMARY: optionalString,
    GNANI_API_KEY_FALLBACK: optionalString,
    GNANI_FAILOVER_ENABLED: z.preprocess(
      val => {
        if (val === undefined || val === null) return undefined;
        if (typeof val === 'string') {
          const normalized = val.trim().toLowerCase();
          if (normalized === '') return undefined;
          if (normalized === 'true' || normalized === '1') return true;
          if (normalized === 'false' || normalized === '0') return false;
        }
        return val;
      },
      z.boolean().optional()
    ).default(true),
    GNANI_TIMEOUT_MS: optionalInt(1000, 120000).default(30000),
    GNANI_STT_MODEL: optionalString.default('prisma-v3.0'),
    GNANI_TTS_MODEL: optionalString.default('timbre-v3.0'),
    GNANI_TTS_VOICE: optionalString.default('Shivani'),
    GNANI_VOICE_MAX_BYTES: optionalInt(65536, 10 * 1024 * 1024).default(5 * 1024 * 1024),
    GNANI_VOICE_MAX_DURATION_SEC: optionalInt(5, 60).default(30),
    OPENAI_API_KEY: optionalString,
    GEMINI_API_KEY: optionalString,
    GROQ_API_KEY: optionalString,

    // Logging & observability
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    LOG_FORMAT: z.enum(['json', 'pretty']).default('json'),
    CLOUDWATCH_LOG_GROUP: optionalString,
    NEXT_PUBLIC_SENTRY_DSN: optionalUrl,

    // Deployment detection
    VERCEL: optionalString,
  })
  .superRefine((data, ctx) => {
    if (data.DB_POOL_MIN > data.DB_POOL_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DB_POOL_MIN'],
        message: 'DB_POOL_MIN must be less than or equal to DB_POOL_MAX',
      });
    }

    if (data.JWT_SECRET && data.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must be at least 32 characters',
      });
    }

    // Strict production checks (never echo secret values in error messages)
    if (data.NODE_ENV === 'production') {
      if (!data.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL is required in production',
        });
      }
      if (!data.JWT_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET is required in production',
        });
      }
      if (data.DB_SSL_MODE === 'disable' || data.DB_SSL_MODE === 'require') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DB_SSL_MODE'],
          message: 'DB_SSL_MODE must be verify-full (or omitted for verified TLS default) in production',
        });
      }
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Parse and validate an arbitrary env record without ever leaking secret values
 * in thrown error messages.
 */
export function parseEnv(
  raw: Record<string, string | undefined>,
  options?: { deferProdSecrets?: boolean }
): AppEnv {
  const skipProdSecrets =
    Boolean(options?.deferProdSecrets) &&
    raw.NODE_ENV === 'production' &&
    (!raw.DATABASE_URL || !raw.JWT_SECRET);

  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const filteredIssues = skipProdSecrets
      ? result.error.issues.filter(
          issue =>
            !(
              (issue.path[0] === 'DATABASE_URL' &&
                issue.message === 'DATABASE_URL is required in production') ||
              (issue.path[0] === 'JWT_SECRET' &&
                issue.message === 'JWT_SECRET is required in production')
            )
        )
      : result.error.issues;

    if (filteredIssues.length === 0) {
      // Only deferred build-phase secrets were absent; parse leniently without losing defaults
      const fallbackRaw: Record<string, string | undefined> = {
        ...raw,
        DATABASE_URL: raw.DATABASE_URL || 'postgresql://build-deferred:build-deferred@127.0.0.1:5432/build',
        JWT_SECRET: raw.JWT_SECRET || 'build-deferred-placeholder-never-used-at-runtime-000',
      };
      const parsed = envSchema.parse(fallbackRaw);
      return {
        ...parsed,
        DATABASE_URL: raw.DATABASE_URL || undefined,
        JWT_SECRET: raw.JWT_SECRET || undefined,
      };
    }

    const details = filteredIssues
      .map(issue => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

/**
 * Assert that a required server-side database URL is configured before opening
 * connections (fail fast with a safe message).
 */
export function requireDatabaseUrl(current: AppEnv = env): string {
  if (!current.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for database operations');
  }
  return current.DATABASE_URL;
}

export function requireJwtSecret(current: AppEnv = env): string {
  if (!current.JWT_SECRET || current.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET (min 32 characters) is required for authentication');
  }
  return current.JWT_SECRET;
}

// Next.js sets NEXT_PHASE='phase-production-build' exclusively while compiling/collecting
// page data during `next build`. Runtime processes (Vercel handlers, next start, workers)
// ALWAYS enforce strict required DATABASE_URL & JWT_SECRET checks.
const isNextBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
export const env: AppEnv = parseEnv(process.env, { deferProdSecrets: isNextBuildPhase });

export const {
  NODE_ENV,
  DATABASE_URL,
  DIRECT_DATABASE_URL,
  JWT_SECRET,
  REDIS_URL,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN,
  NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_WS_URL,
  NEXT_PUBLIC_SENTRY_DSN,
  VERCEL,
} = env;

export const isDevelopment = NODE_ENV === 'development';
export const isProduction = NODE_ENV === 'production';
export const isTest = NODE_ENV === 'test';
