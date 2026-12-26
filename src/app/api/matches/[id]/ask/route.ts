import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { consume } from '@/lib/rate-limiter';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { AiExecutionError } from '@/ai/core/ai.errors';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { askRequestSchema } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import { AskConversationError, askTheMatch } from '@/ai/agents/ask-the-match/services/ask.service';

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);

    const rl = await consume('ai_ask', user.userId);
    if (rl.isLimited) {
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many questions. Please wait briefly before asking again.',
        [],
        { 'Retry-After': String(rl.retryAfter) }
      );
    }

    const body = await readJsonBody(request);
    if (!body.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }
    const validated = askRequestSchema.safeParse(body.data);
    if (!validated.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        validated.error.issues[0]?.message || 'Validation failed',
        validated.error.issues.map(i => ({ field: i.path.join('.'), reason: i.message }))
      );
    }

    const response = await askTheMatch({
      matchIdentifier: context.params.id,
      userId: user.userId,
      request: validated.data,
    });

    return NextResponse.json(response, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AiExecutionError) {
      return jsonError(error.category === 'rate_limited' ? 429 : 409, 'CONFLICT', error.message);
    }
    if (error instanceof AskConversationError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Ask POST failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to answer your question right now');
  }
}
