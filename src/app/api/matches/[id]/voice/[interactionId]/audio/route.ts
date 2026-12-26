import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { VoiceInteractionError, getUserVoiceAudio } from '@/ai/agents/voice/voice.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  context: { params: { id: string; interactionId: string } }
) {
  try {
    const user = await requireAuthenticatedUser(request);
    if (!UUID_REGEX.test(context.params.interactionId)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid interaction ID.');
    }
    const audio = await getUserVoiceAudio({
      matchIdentifier: context.params.id,
      userId: user.userId,
      interactionId: context.params.interactionId,
    });
    return new NextResponse(new Uint8Array(audio.buffer), {
      status: 200,
      headers: {
        'Content-Type': audio.contentType,
        'Content-Length': String(audio.buffer.length),
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof VoiceInteractionError) return jsonError(error.status, error.code, error.message);
    if (error instanceof CricketIntelligenceError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Voice audio GET failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to stream voice audio');
  }
}
