import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { asc } from 'drizzle-orm';
import { db } from '@/database';
import { teams } from '@/database/schema';
import { logger } from '@/lib/logger';
import { AuthError, requireAdminUser } from '@/server/auth/jwt';
import { isPgErrorCode, jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { createTeamSchema } from '@/server/services/match-management-service';

export async function GET() {
  try {
    const rows = await db
      .select({
        id: teams.id,
        name: teams.name,
        shortName: teams.shortName,
        teamType: teams.teamType,
        logoUrl: teams.logoUrl,
        colorPrimary: teams.colorPrimary,
        colorSecondary: teams.colorSecondary,
      })
      .from(teams)
      .orderBy(asc(teams.name));
    return NextResponse.json({ teams: rows }, { status: 200 });
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'List teams failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve teams');
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    await requireAdminUser(request);
    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = createTeamSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }
    const [created] = await db.insert(teams).values(validated.data).returning();
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (isPgErrorCode(error, '23505')) {
      return jsonError(409, 'CONFLICT', 'A team with this shortName already exists');
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Create team failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

