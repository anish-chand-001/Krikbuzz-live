import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { consume } from '@/lib/rate-limiter';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, readJsonBody, verifyCsrfOrigin } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { languagePreferenceSchema } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import {
  VoiceInteractionError,
  submitEditedVoiceTranscript,
} from '@/ai/agents/voice/voice.service';

const editTranscriptSchema = z
  .object({
    transcript: z.string().trim().min(1, 'Transcript is required.').max(600),
    preferredLanguage: languagePreferenceSchema.default('auto'),
    conversationId: z.string().uuid().optional(),
    skipTts: z.boolean().optional(),
  })
  .strict();

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);
    const rl = await consume('ai_voice_user', user.userId);
    if (rl.isLimited) {
      return jsonError(429, 'RATE_LIMIT_EXCEEDED', 'Too many voice requests.', [], {
        'Retry-After': String(rl.retryAfter),
      });
    }

    const body = await readJsonBody(request);
    if (!body.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'Invalid JSON request body');
    }
    const parsed = editTranscriptSchema.safeParse(body.data);
    if (!parsed.success) {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid transcript payload'
      );
    }

    const result = await submitEditedVoiceTranscript({
      matchIdentifier: context.params.id,
      userId: user.userId,
      transcript: parsed.data.transcript,
      preferredLanguage: parsed.data.preferredLanguage,
      conversationId: parsed.data.conversationId,
      skipTts: parsed.data.skipTts,
    });

    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof VoiceInteractionError) return jsonError(error.status, error.code, error.message);
    if (error instanceof CricketIntelligenceError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Voice transcript POST failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to process transcript right now');
  }
}
