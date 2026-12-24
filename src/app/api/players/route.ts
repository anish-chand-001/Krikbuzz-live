import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/database';
import { players } from '@/database/schema';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { isPgErrorCode, jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { createPlayerSchema } from '@/server/services/match-management-service';

export async function GET(request: NextRequest) {
  try {
    const teamId = request.nextUrl.searchParams.get('teamId');
    const rows = teamId
      ? await db
          .select()
          .from(players)
          .where(eq(players.teamId, teamId))
          .orderBy(asc(players.fullName))
      : await db.select().from(players).orderBy(asc(players.fullName)).limit(200);
    return NextResponse.json({ players: rows }, { status: 200 });
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'List players failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve players');
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    await requireAdminUser(request);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = createPlayerSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }
    const [created] = await db.insert(players).values(validated.data).returning();
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (isPgErrorCode(error, '23503')) {
      return jsonError(400, 'VALIDATION_ERROR', 'Specified teamId does not exist');
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Create player failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

