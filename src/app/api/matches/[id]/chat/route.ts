import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import {
  ChatError,
  getChatHistory,
  postChatMessage,
  postChatSchema,
} from '@/server/services/chat-service';

export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const sp = request.nextUrl.searchParams;
    const rawLimit = sp.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 50;
    const result = await getChatHistory(context.params.id, {
      limit: Number.isInteger(limit) ? limit : 50,
      before: sp.get('before'),
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof ChatError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Chat history failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to retrieve chat history');
  }
}

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    const user = await requireAuthenticatedUser(request);

    const rl = await consume('chat', user.userId);
    if (rl.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many chat messages. Please slow down.',
        [],
        { 'Retry-After': String(rl.retryAfter) }
      );
    }

    const body = await readJsonBody(request);
    if (!body.ok) return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    const validated = postChatSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const headerIdem = request.headers.get('idempotency-key')?.trim() || undefined;
    const result = await postChatMessage({
      matchIdentifier: context.params.id,
      userId: user.userId,
      displayName: user.name,
      text: validated.data.text,
      idempotencyKey: validated.data.idempotencyKey ?? headerIdem,
    });
    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof ChatError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Post chat failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
  }
}

