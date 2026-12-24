import dotenv from 'dotenv';

/**
 * Shared env loader for standalone CLI/worker processes (`realtime`, `simulator`, `seeds`).
 * Mirrors Next.js & `drizzle.config.ts` precedence:
 *   1. `.env.local` (highest priority — local dev PostgreSQL overrides)
 *   2. `.env` (fallback — base config; NEVER overwritten)
 * Existing process.env values always win over files.
 */
dotenv.config({ path: '.env.local' });
dotenv.config({ path: '.env' });
