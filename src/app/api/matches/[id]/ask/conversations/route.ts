import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { getUserAskConversations } from '@/ai/agents/ask-the-match/services/ask.service';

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
