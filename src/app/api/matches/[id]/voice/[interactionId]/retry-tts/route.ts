import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { consume } from '@/lib/rate-limiter';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, verifyCsrfOrigin } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { GnaniError } from '@/ai/gnani/types';
import { VoiceInteractionError, retryVoiceTtsOnly } from '@/ai/agents/voice/voice.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  context: { params: { id: string; interactionId: string } }
) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);
    const rl = await consume('ai_voice_user', user.userId);
    if (rl.isLimited) {
      return jsonError(429, 'RATE_LIMIT_EXCEEDED', 'Too many voice retry requests.', [], {
        'Retry-After': String(rl.retryAfter),
      });
    }
    if (!UUID_REGEX.test(context.params.interactionId)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid interaction ID.');
    }
    const result = await retryVoiceTtsOnly({
      matchIdentifier: context.params.id,
      userId: user.userId,
      interactionId: context.params.interactionId,
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof VoiceInteractionError) return jsonError(error.status, error.code, error.message);
    if (error instanceof GnaniError) return jsonError(error.status, error.code, error.message);
    if (error instanceof CricketIntelligenceError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Voice TTS retry POST failed');
    return jsonError(502, 'DEPENDENCY_UNAVAILABLE', 'Speech synthesis unavailable right now');
  }
}
