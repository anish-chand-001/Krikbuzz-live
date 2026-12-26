import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { consume } from '@/lib/rate-limiter';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { AiExecutionError } from '@/ai/core/ai.errors';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { languagePreferenceSchema } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import {
  createUserAskConversation,
  getUserAskConversations,
} from '@/ai/agents/ask-the-match/services/ask.service';

const createConvSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    preferredLanguage: languagePreferenceSchema.default('auto'),
  })
  .strict();

export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const user = await requireAuthenticatedUser(request);
    const data = await getUserAskConversations({
      matchIdentifier: context.params.id,
      userId: user.userId,
    });
    return NextResponse.json(data, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Ask conversations GET failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to load conversations');
  }
}

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);
    const rl = await consume('ai_ask', user.userId);
    if (rl.isLimited) {
      return jsonError(429, 'RATE_LIMIT_EXCEEDED', 'Too many conversation requests.', [], {
        'Retry-After': String(rl.retryAfter),
      });
    }
    const body = await readJsonBody(request);
    if (!body.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }
    const parsed = createConvSchema.safeParse(body.data ?? {});
    if (!parsed.success) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid conversation parameters');
    }
    const created = await createUserAskConversation({
      matchIdentifier: context.params.id,
      userId: user.userId,
      title: parsed.data.title,
      preferredLanguage: parsed.data.preferredLanguage,
    });
    return NextResponse.json(created, {
      status: 201,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AiExecutionError) {
      return jsonError(409, 'CONFLICT', error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Ask conversation POST failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to create conversation');
  }
}
