import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { languagePreferenceSchema } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import {
  AskConversationError,
  deleteUserAskConversation,
  getUserAskConversationDetail,
  updateUserAskConversation,
} from '@/ai/agents/ask-the-match/services/ask.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchConvSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    preferredLanguage: languagePreferenceSchema.optional(),
  })
  .strict()
  .refine(d => d.title !== undefined || d.preferredLanguage !== undefined, {
    message: 'At least one field to update is required.',
  });

export async function GET(
  request: NextRequest,
  context: { params: { id: string; conversationId: string } }
) {
  try {
    const user = await requireAuthenticatedUser(request);
    if (!UUID_REGEX.test(context.params.conversationId)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid conversation ID.');
    }
    const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? 50);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    const before = request.nextUrl.searchParams.get('before') ?? undefined;

    const data = await getUserAskConversationDetail({
      matchIdentifier: context.params.id,
      userId: user.userId,
      conversationId: context.params.conversationId,
      limit,
      before,
    });
    return NextResponse.json(data, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AskConversationError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Ask conversation detail GET failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to load conversation');
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: { id: string; conversationId: string } }
) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);
    if (!UUID_REGEX.test(context.params.conversationId)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid conversation ID.');
    }
    const body = await readJsonBody(request);
    if (!body.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }
    const parsed = patchConvSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid update payload'
      );
    }
    const updated = await updateUserAskConversation({
      matchIdentifier: context.params.id,
      userId: user.userId,
      conversationId: context.params.conversationId,
      title: parsed.data.title,
      preferredLanguage: parsed.data.preferredLanguage,
    });
    return NextResponse.json(updated, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AskConversationError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Ask conversation PATCH failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to update conversation');
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: { id: string; conversationId: string } }
) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);
    if (!UUID_REGEX.test(context.params.conversationId)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid conversation ID.');
    }
    const result = await deleteUserAskConversation({
      matchIdentifier: context.params.id,
      userId: user.userId,
      conversationId: context.params.conversationId,
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AskConversationError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Ask conversation DELETE failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to delete conversation');
  }
}
