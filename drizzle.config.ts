import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

// Load base `.env`, then let `.env.local` override it for isolated local dev DB
// (matching Next.js precedence). Never print credentials or full URLs.
dotenv.config({ path: '.env' });
dotenv.config({ path: '.env.local', override: true });

/**
 * Drizzle Kit connects via DIRECT_DATABASE_URL (port 5432/5433)
 * when set, falling back to DATABASE_URL for local PostgreSQL.
 * Never hardcode default passwords here.
 */
const migrationUrl = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (migrationUrl) {
  try {
    const parsed = new URL(migrationUrl);
    console.log(`[drizzle] target=${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`);
  } catch {
    console.log('[drizzle] target=invalid-url');
  }
}

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/database/schema/enums.ts',
    './src/database/schema/identity.ts',
    './src/database/schema/match.ts',
    './src/database/schema/delivery.ts',
    './src/database/schema/events.ts',
    './src/database/schema/prediction.ts',
    './src/database/schema/community.ts',
    './src/database/schema/index.ts',
  ],
  out: './src/database/migrations',
  ...(migrationUrl
    ? {
        dbCredentials: {
          url: migrationUrl,
        },
      }
    : {}),
  verbose: true,
  strict: true,
});
