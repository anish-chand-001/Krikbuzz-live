import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { consume } from '@/lib/rate-limiter';
import { AuthError, requireAuthenticatedUser } from '@/server/auth/jwt';
import { jsonError, verifyCsrfOrigin } from '@/server/http/response';
import { CricketIntelligenceError } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { languagePreferenceSchema } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import { AudioValidationError } from '@/ai/agents/voice/audio-validation';
import {
  VoiceInteractionError,
  getUserVoiceHistory,
  processVoiceQuestion,
} from '@/ai/agents/voice/voice.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const user = await requireAuthenticatedUser(request);
    const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? 20);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;
    const data = await getUserVoiceHistory({
      matchIdentifier: context.params.id,
      userId: user.userId,
      limit,
    });
    return NextResponse.json(data, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof CricketIntelligenceError) return jsonError(error.status, error.code, error.message);
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Voice history GET failed');
    return jsonError(503, 'DEPENDENCY_UNAVAILABLE', 'Unable to load voice history');
  }
}

export async function POST(request: NextRequest, context: { params: { id: string } }) {
  try {
    if (!verifyCsrfOrigin(request)) {
      return jsonError(403, 'FORBIDDEN', 'Invalid request origin');
    }
    const user = await requireAuthenticatedUser(request);
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';

    const [userRl, ipRl] = await Promise.all([
      consume('ai_voice_user', user.userId),
      consume('ai_voice_ip', ip),
    ]);
    if (userRl.isLimited || ipRl.isLimited) {
      const retryAfter = Math.max(userRl.retryAfter, ipRl.retryAfter);
      return jsonError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Too many voice requests. Please wait briefly before recording again.',
        [],
        { 'Retry-After': String(retryAfter) }
      );
    }

    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (contentLength > env.GNANI_VOICE_MAX_BYTES + 64 * 1024) {
      return jsonError(413, 'PAYLOAD_TOO_LARGE', 'Audio upload exceeds the maximum allowed size.');
    }

    const contentType = request.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      return jsonError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected multipart/form-data with an audio file.');
    }

    const formData = await request.formData();
    const audioField = formData.get('audio');
    if (!(audioField instanceof File)) {
      return jsonError(400, 'VALIDATION_ERROR', 'Audio recording file is required.');
    }

    const rawLang = String(formData.get('preferredLanguage') ?? 'auto');
    const langParsed = languagePreferenceSchema.safeParse(rawLang);
    const preferredLanguage = langParsed.success ? langParsed.data : 'auto';

    const rawConvId = formData.get('conversationId');
    const conversationId =
      typeof rawConvId === 'string' && UUID_REGEX.test(rawConvId) ? rawConvId : undefined;

    const rawDuration = formData.get('durationMs');
    const durationMs =
      typeof rawDuration === 'string' && rawDuration.trim() !== '' && Number.isFinite(Number(rawDuration))
        ? Math.round(Number(rawDuration))
        : null;

    const rawIdemp = formData.get('idempotencyKey');
    const idempotencyKey =
      typeof rawIdemp === 'string' && rawIdemp.trim().length > 0 ? rawIdemp.trim().slice(0, 120) : undefined;

    const skipTts = String(formData.get('skipTts') ?? '') === 'true';
    const audioBuffer = Buffer.from(await audioField.arrayBuffer());
    const wantsStream = (request.headers.get('accept') ?? '').includes('application/x-ndjson');

    if (wantsStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const emit = (payload: Record<string, unknown>) => {
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
            } catch {
              // Client disconnected
            }
          };
          try {
            const result = await processVoiceQuestion({
              matchIdentifier: context.params.id,
              userId: user.userId,
              audioBuffer,
              declaredMimeType: audioField.type,
              durationMs,
              preferredLanguage,
              conversationId,
              idempotencyKey,
              skipTts,
              onProgress: evt => emit({ type: 'stage', ...evt }),
            });
            emit({ type: 'done', interaction: result });
          } catch (error) {
            const status =
              error instanceof AuthError ||
              error instanceof AudioValidationError ||
              error instanceof VoiceInteractionError ||
              error instanceof CricketIntelligenceError
                ? error.status
                : 500;
            const code =
              error instanceof AuthError ||
              error instanceof AudioValidationError ||
              error instanceof VoiceInteractionError ||
              error instanceof CricketIntelligenceError
                ? error.code
                : 'INTERNAL_ERROR';
            const message =
              error instanceof AuthError ||
              error instanceof AudioValidationError ||
              error instanceof VoiceInteractionError ||
              error instanceof CricketIntelligenceError
                ? error.message
                : 'Unable to process voice question right now';
            emit({ type: 'error', status, code, message });
          } finally {
            try {
              controller.close();
            } catch {
              // Ignore closed controller
            }
          }
        },
      });
      return new NextResponse(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const result = await processVoiceQuestion({
      matchIdentifier: context.params.id,
      userId: user.userId,
      audioBuffer,
      declaredMimeType: audioField.type,
      durationMs,
      preferredLanguage,
      conversationId,
      idempotencyKey,
      skipTts,
    });

    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.code, error.message);
    if (error instanceof AudioValidationError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof VoiceInteractionError) {
      return jsonError(error.status, error.code, error.message);
    }
    if (error instanceof CricketIntelligenceError) {
      return jsonError(error.status, error.code, error.message);
    }
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'Voice POST failed');
    return jsonError(500, 'INTERNAL_ERROR', 'Unable to process voice question right now');
  }
}
