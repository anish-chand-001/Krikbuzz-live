import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { db } from '@/database';
import { consume } from '@/lib/rate-limiter';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import {
  getOnlineViewerCount,
  getTypingUserIds,
  recordViewerHeartbeat,
  removeViewerPresence,
  setTypingIndicator,
} from '@/server/redis/redis-presence';
import { resolveMatchByIdOrPublicId } from '@/server/services/match-management-service';

export const dynamic = 'force-dynamic';

const presenceBodySchema = z
  .object({
    action: z.enum(['heartbeat', 'leave', 'typing']),
    connectionId: z.string().trim().min(6).max(80),
  })
  .strict();

export async function GET(_request: NextRequest, context: { params: { id: string } }) {
  const match = await resolveMatchByIdOrPublicId(db, context.params.id);
  if (!match) return jsonError(404, 'NOT_FOUND', `Match ${context.params.id} not found`);

  const cycleId = match.currentCycleId ?? 'none';
  const [viewerCount, typingIds] = await Promise.all([
    getOnlineViewerCount({ matchId: match.id, cycleId }),
    getTypingUserIds({ matchId: match.id, cycleId }),
  ]);

  return NextResponse.json(
    {
      matchId: match.publicId,
      cycleId: match.currentCycleId,
      onlineViewers: viewerCount,
      typingCount: typingIds.length,
      available: viewerCount !== null,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const match = await resolveMatchByIdOrPublicId(db, context.params.id);
    if (!match) return jsonError(404, 'NOT_FOUND', `Match ${context.params.id} not found`);

    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON body');
    const validated = presenceBodySchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid presence payload');
    }

    const cycleId = match.currentCycleId ?? 'none';

    if (validated.data.action === 'typing') {
      const user = await requireAuthenticatedUser(request);
      const rl = await consume('chat', user.userId);
      if (rl.isLimited) return jsonError(429, 'RATE_LIMIT_EXCEEDED', 'Too many typing updates');
      await setTypingIndicator({ matchId: match.id, cycleId, userId: user.userId });
      return NextResponse.json({ ok: true }, { status: 200 });
    }

    const rl = await consume('api', validated.data.connectionId);
    if (rl.isLimited) return jsonError(429, 'RATE_LIMIT_EXCEEDED', 'Too many presence updates');

    if (validated.data.action === 'leave') {
      await removeViewerPresence({
        matchId: match.id,
        cycleId,
        connectionId: validated.data.connectionId,
      });
      return NextResponse.json({ ok: true }, { status: 200 });
    }

    const onlineViewers = await recordViewerHeartbeat({
      matchId: match.id,
      cycleId,
      connectionId: validated.data.connectionId,
    });
    return NextResponse.json({ ok: true, onlineViewers }, { status: 200 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to update presence');
  }
}
