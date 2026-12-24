import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import {
  AskConversationError,
  getUserAskConversationDetail,
} from '@/ai/agents/ask-the-match/services/ask.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  context: { params: { id: string; conversationId: string } }
) {
  try {
    const user = await requireAuthenticatedUser(request);
    if (!UUID_REGEX.test(context.params.conversationId)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid conversation ID.');
    }
    const data = await getUserAskConversationDetail({
      matchIdentifier: context.params.id,
      userId: user.userId,
      conversationId: context.params.conversationId,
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
