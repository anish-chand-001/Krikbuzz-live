import { GnaniError } from '@/ai/gnani/types';
import {
  synthesizeGnaniSpeech,
  transcribeGnaniAudio,
  type SttResult,
  type TtsResult,
} from '@/ai/gnani/voice-client';
import { askTheMatch } from '@/ai/agents/ask-the-match/services/ask.service';
import type { AskMatchResponse } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import { getMatchIntelligenceSnapshot } from '@/ai/shared/intelligence/cricket-intelligence.service';
import type { LanguagePreference } from '@/ai/shared/language/types';
import { recordAiUsage } from '@/ai/shared/reliability/usage-tracker';
import { runWithAiConcurrencyPermit } from '@/server/ai/ai-execution-gate';
import { logger } from '@/lib/logger';
import { env } from '@/lib/env';
import type { AiVoiceInteraction } from '@/database/schema';
import {
  AudioValidationError,
  transcodeToWavForStt,
  validateAudioUpload,
} from './audio-validation';
import {
  deleteEphemeralTtsAudio,
  getEphemeralTtsAudio,
  storeEphemeralTtsAudio,
} from './audio-cache';
import {
  createVoiceInteraction,
  findVoiceByIdempotencyKey,
  getOwnedVoiceInteraction,
  listUserVoiceInteractions,
  updateVoiceInteraction,
} from './voice.repo';

export class VoiceInteractionError extends Error {
  constructor(
    public readonly code: 'INTERACTION_NOT_FOUND' | 'INTERACTION_CANCELLED' | 'AUDIO_EXPIRED' | 'EMPTY_TRANSCRIPT' | 'STT_FAILED' | 'INVALID_STATE',
    public readonly status: 400 | 404 | 409 | 410 | 422 | 502 | 503,
    message: string
  ) {
    super(message);
    this.name = 'VoiceInteractionError';
  }
}

export interface VoiceInteractionResponse {
  id: string;
  matchId: string;
  conversationId: string | null;
  askMessageId: string | null;
  status: string;
  inputSource: string;
  transcript: string | null;
  detectedLanguageCode: string | null;
  answer: string | null;
  responseStyle: string | null;
  intent: string | null;
  snapshotSeq: number | null;
  sttStatus: string;
  sttLatencyMs: number | null;
  ttsStatus: string;
  ttsLatencyMs: number | null;
  ttsVoice: string | null;
  ttsLanguage: string | null;
  audioUrl: string | null;
  textFallback: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface VoiceServiceDeps {
  loadSnapshot?: typeof getMatchIntelligenceSnapshot;
  transcribe?: typeof transcribeGnaniAudio;
  synthesize?: typeof synthesizeGnaniSpeech;
  ask?: typeof askTheMatch;
  transcode?: typeof transcodeToWavForStt;
  trackUsage?: typeof recordAiUsage;
  createRow?: typeof createVoiceInteraction;
  findByIdemp?: typeof findVoiceByIdempotencyKey;
  getOwned?: typeof getOwnedVoiceInteraction;
  updateRow?: typeof updateVoiceInteraction;
  listRows?: typeof listUserVoiceInteractions;
}

function mapVoiceLanguageForTts(responseStyle: string | null | undefined, detectedCode: string | null | undefined): 'en-IN' | 'hi-IN' {
  if (responseStyle === 'devanagari_hindi' || responseStyle === 'romanized_hindi' || responseStyle === 'hinglish') {
    return 'hi-IN';
  }
  if (detectedCode && detectedCode.toLowerCase().startsWith('hi')) {
    return 'hi-IN';
  }
  return 'en-IN';
}

function mapLanguageCodeForStt(preferred?: LanguagePreference): string {
  if (preferred === 'english') return 'en-IN';
  if (preferred === 'devanagari_hindi' || preferred === 'romanized_hindi' || preferred === 'hinglish') {
    return 'hi-IN';
  }
  return 'indic-auto';
}

function toResponse(row: AiVoiceInteraction, publicMatchId: string, hasAudioInCache: boolean): VoiceInteractionResponse {
  const audioAvailable = hasAudioInCache && row.ttsStatus === 'completed';
  return {
    id: row.id,
    matchId: publicMatchId,
    conversationId: row.conversationId ?? null,
    askMessageId: row.askMessageId ?? null,
    status: row.status,
    inputSource: row.inputSource,
    transcript: row.editedTranscript ?? row.transcript ?? null,
    detectedLanguageCode: row.detectedLanguageCode ?? null,
    answer: row.answerText ?? null,
    responseStyle: row.responseStyle ?? null,
    intent: row.intent ?? null,
    snapshotSeq: row.snapshotSequence ?? null,
    sttStatus: row.sttStatus,
    sttLatencyMs: row.sttLatencyMs ?? null,
    ttsStatus: row.ttsStatus,
    ttsLatencyMs: row.ttsLatencyMs ?? null,
    ttsVoice: row.ttsVoice ?? null,
    ttsLanguage: row.ttsLanguage ?? null,
    audioUrl: audioAvailable
      ? `/api/matches/${encodeURIComponent(publicMatchId)}/voice/${encodeURIComponent(row.id)}/audio`
      : null,
    textFallback: Boolean(row.answerText) && !audioAvailable,
    errorCode: row.errorCode ?? null,
    errorMessage: row.errorMessage ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Full Voice pipeline reusing the authoritative Ask the Match engine:
 *   Audio Upload -> Validation -> (optional WebM->WAV) -> Gnani Prisma STT
 *     -> askTheMatch() -> Gnani Timbre TTS (independent fallback to text)
 */
export type VoiceStageEvent =
  | { stage: 'transcribing' }
  | { stage: 'thinking'; transcript: string; detectedLanguageCode: string | null }
  | { stage: 'synthesizing'; answer: string; conversationId: string; snapshotSeq: number; intent: string; responseStyle: string };

export async function processVoiceQuestion(
  params: {
    matchIdentifier: string;
    userId: string;
    audioBuffer: Buffer;
    declaredMimeType?: string | null;
    durationMs?: number | null;
    preferredLanguage?: LanguagePreference;
    conversationId?: string;
    idempotencyKey?: string;
    skipTts?: boolean;
    onProgress?: (event: VoiceStageEvent) => void;
  },
  deps: VoiceServiceDeps = {}
): Promise<VoiceInteractionResponse> {
  const loadSnapshot = deps.loadSnapshot ?? getMatchIntelligenceSnapshot;
  const transcribe = deps.transcribe ?? transcribeGnaniAudio;
  const synthesize = deps.synthesize ?? synthesizeGnaniSpeech;
  const ask = deps.ask ?? askTheMatch;
  const transcode = deps.transcode ?? transcodeToWavForStt;
  const trackUsage = deps.trackUsage ?? recordAiUsage;
  const createRow = deps.createRow ?? createVoiceInteraction;
  const findByIdemp = deps.findByIdemp ?? findVoiceByIdempotencyKey;
  const updateRow = deps.updateRow ?? updateVoiceInteraction;

  const format = validateAudioUpload({
    buffer: params.audioBuffer,
    declaredMimeType: params.declaredMimeType,
    durationMs: params.durationMs,
    maxBytes: env.GNANI_VOICE_MAX_BYTES,
    maxDurationSec: env.GNANI_VOICE_MAX_DURATION_SEC,
  });

  const snapshot = await loadSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  if (!snapshot.match.cycleId) {
    throw new VoiceInteractionError('INVALID_STATE', 409, 'Match has no active cycle.');
  }

  // Deduplicate accidental double-submissions
  if (params.idempotencyKey) {
    const existing = await findByIdemp({ userId: params.userId, idempotencyKey: params.idempotencyKey });
    if (existing) {
      const hasAudio = Boolean(getEphemeralTtsAudio({ interactionId: existing.id, userId: params.userId }));
      return toResponse(existing, snapshot.match.id, hasAudio);
    }
  }

  const row = await createRow({
    userId: params.userId,
    matchId: snapshot.match.uuid,
    cycleId: snapshot.match.cycleId,
    conversationId: params.conversationId ?? null,
    inputSource: 'audio',
    audioMimeType: format.mimeType,
    audioBytes: params.audioBuffer.length,
    audioDurationMs: params.durationMs ?? null,
    preferredLanguage: params.preferredLanguage ?? 'auto',
    idempotencyKey: params.idempotencyKey ?? null,
    status: 'transcribing',
  });

  // Step 1: Prepare audio & call Gnani Prisma STT
  params.onProgress?.({ stage: 'transcribing' });
  let sttResult: SttResult;
  try {
    let sttBuffer = params.audioBuffer;
    let sttMime = format.mimeType;
    let sttFilename = `recording.${format.extension}`;
    if (format.needsTranscodeForStt) {
      const converted = await transcode(params.audioBuffer, format.extension);
      sttBuffer = converted.buffer;
      sttMime = converted.mimeType;
      sttFilename = converted.filename;
    }

    const sttPermit = await runWithAiConcurrencyPermit('stt', () =>
      transcribe({
        audioBuffer: sttBuffer,
        filename: sttFilename,
        mimeType: sttMime,
        languageCode: mapLanguageCodeForStt(params.preferredLanguage),
        requestId: `voice-stt:${row.id}`,
      })
    );
    if (!sttPermit.executed) {
      throw new VoiceInteractionError(
        'STT_FAILED',
        503,
        'Voice transcription capacity is currently full. Please try again shortly.'
      );
    }
    sttResult = sttPermit.value;

    await trackUsage({
      userId: params.userId,
      matchId: snapshot.match.uuid,
      featureType: 'voice_stt',
      provider: sttResult.diagnostics.provider,
      model: sttResult.diagnostics.model,
      inputTokens: 0,
      outputTokens: 0,
      requestStatus: 'completed',
      latencyMs: sttResult.diagnostics.latencyMs,
    });
  } catch (err) {
    const code = err instanceof AudioValidationError ? err.code : err instanceof GnaniError ? err.code : 'STT_FAILED';
    const message =
      err instanceof AudioValidationError
        ? err.message
        : err instanceof GnaniError
          ? err.message
          : 'Could not transcribe audio. Please retry or type your question.';
    await updateRow({
      interactionId: row.id,
      userId: params.userId,
      patch: { status: 'failed', sttStatus: 'failed', ttsStatus: 'skipped', errorCode: code, errorMessage: message.slice(0, 240) },
    });
    if (err instanceof AudioValidationError) throw err;
    throw new VoiceInteractionError('STT_FAILED', err instanceof GnaniError ? (err.status === 504 ? 503 : 502) : 502, message);
  }

  if (!sttResult.transcript || sttResult.transcript.trim().length === 0) {
    await updateRow({
      interactionId: row.id,
      userId: params.userId,
      patch: {
        status: 'failed',
        sttStatus: 'empty',
        sttProvider: sttResult.diagnostics.provider,
        sttModel: sttResult.diagnostics.model,
        sttLatencyMs: sttResult.diagnostics.latencyMs,
        detectedLanguageCode: sttResult.detectedLanguageCode,
        ttsStatus: 'skipped',
        errorCode: 'EMPTY_TRANSCRIPT',
        errorMessage: 'No speech detected in the recording. Please try speaking closer to the mic.',
      },
    });
    throw new VoiceInteractionError('EMPTY_TRANSCRIPT', 422, 'No speech detected in the recording.');
  }

  // Respect mid-flight cancellation before calling Ask/TTS
  const current = await (deps.getOwned ?? getOwnedVoiceInteraction)({
    interactionId: row.id,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (current?.status === 'cancelled') {
    throw new VoiceInteractionError('INTERACTION_CANCELLED', 409, 'Voice interaction was cancelled.');
  }

  await updateRow({
    interactionId: row.id,
    userId: params.userId,
    patch: {
      status: 'thinking',
      sttStatus: 'completed',
      sttProvider: sttResult.diagnostics.provider,
      sttModel: sttResult.diagnostics.model,
      sttLatencyMs: sttResult.diagnostics.latencyMs,
      transcript: sttResult.transcript,
      detectedLanguageCode: sttResult.detectedLanguageCode,
    },
  });

  // Step 2: Reuse Ask the Match directly (single authoritative reasoning pipeline!)
  params.onProgress?.({
    stage: 'thinking',
    transcript: sttResult.transcript,
    detectedLanguageCode: sttResult.detectedLanguageCode,
  });
  const askResponse: AskMatchResponse = await ask({
    matchIdentifier: params.matchIdentifier,
    userId: params.userId,
    request: {
      question: sttResult.transcript,
      preferredLanguage: params.preferredLanguage ?? 'auto',
      ...(params.conversationId ? { conversationId: params.conversationId } : {}),
    },
  });

  if (!params.skipTts) {
    params.onProgress?.({
      stage: 'synthesizing',
      answer: askResponse.answer,
      conversationId: askResponse.conversationId,
      snapshotSeq: askResponse.snapshotSeq,
      intent: askResponse.intent,
      responseStyle: askResponse.responseStyle,
    });
  }

  return finalizeWithTts({
    interactionId: row.id,
    userId: params.userId,
    matchUuid: snapshot.match.uuid,
    publicMatchId: snapshot.match.id,
    askResponse,
    detectedLanguageCode: sttResult.detectedLanguageCode,
    skipTts: Boolean(params.skipTts),
    deps: { synthesize, trackUsage, updateRow },
  });
}

/**
 * Resubmit an edited transcript directly through Ask the Match without re-uploading audio!
 */
export async function submitEditedVoiceTranscript(
  params: {
    matchIdentifier: string;
    userId: string;
    transcript: string;
    preferredLanguage?: LanguagePreference;
    conversationId?: string;
    skipTts?: boolean;
  },
  deps: VoiceServiceDeps = {}
): Promise<VoiceInteractionResponse> {
  const loadSnapshot = deps.loadSnapshot ?? getMatchIntelligenceSnapshot;
  const synthesize = deps.synthesize ?? synthesizeGnaniSpeech;
  const ask = deps.ask ?? askTheMatch;
  const trackUsage = deps.trackUsage ?? recordAiUsage;
  const createRow = deps.createRow ?? createVoiceInteraction;
  const updateRow = deps.updateRow ?? updateVoiceInteraction;

  const trimmed = params.transcript.trim();
  if (!trimmed) {
    throw new VoiceInteractionError('EMPTY_TRANSCRIPT', 400, 'Transcript cannot be empty.');
  }

  const snapshot = await loadSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  if (!snapshot.match.cycleId) {
    throw new VoiceInteractionError('INVALID_STATE', 409, 'Match has no active cycle.');
  }

  const row = await createRow({
    userId: params.userId,
    matchId: snapshot.match.uuid,
    cycleId: snapshot.match.cycleId,
    conversationId: params.conversationId ?? null,
    inputSource: 'transcript_edit',
    preferredLanguage: params.preferredLanguage ?? 'auto',
    status: 'thinking',
  });

  await updateRow({
    interactionId: row.id,
    userId: params.userId,
    patch: { transcript: trimmed, editedTranscript: trimmed },
  });

  const askResponse = await ask({
    matchIdentifier: params.matchIdentifier,
    userId: params.userId,
    request: {
      question: trimmed,
      preferredLanguage: params.preferredLanguage ?? 'auto',
      ...(params.conversationId ? { conversationId: params.conversationId } : {}),
    },
  });

  return finalizeWithTts({
    interactionId: row.id,
    userId: params.userId,
    matchUuid: snapshot.match.uuid,
    publicMatchId: snapshot.match.id,
    askResponse,
    detectedLanguageCode: null,
    skipTts: Boolean(params.skipTts),
    deps: { synthesize, trackUsage, updateRow },
  });
}

async function finalizeWithTts(params: {
  interactionId: string;
  userId: string;
  matchUuid: string;
  publicMatchId: string;
  askResponse: AskMatchResponse;
  detectedLanguageCode: string | null;
  skipTts: boolean;
  deps: {
    synthesize: typeof synthesizeGnaniSpeech;
    trackUsage: typeof recordAiUsage;
    updateRow: typeof updateVoiceInteraction;
  };
}): Promise<VoiceInteractionResponse> {
  const { interactionId, userId, matchUuid, publicMatchId, askResponse, detectedLanguageCode, skipTts, deps } = params;

  const basePatch = {
    conversationId: askResponse.conversationId,
    askMessageId: askResponse.messageId,
    answerText: askResponse.answer,
    responseStyle: askResponse.responseStyle,
    intent: askResponse.intent,
    snapshotSequence: askResponse.snapshotSeq,
  };

  if (skipTts) {
    const updated = await deps.updateRow({
      interactionId,
      userId,
      patch: { ...basePatch, status: 'partial_text_only', ttsStatus: 'skipped' },
    });
    if (!updated) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
    return toResponse(updated, publicMatchId, false);
  }

  const ttsLanguage = mapVoiceLanguageForTts(askResponse.responseStyle, detectedLanguageCode);
  let ttsResult: TtsResult | null = null;
  let ttsErrorCode: string | null = null;
  let ttsErrorMsg: string | null = null;

  try {
    const ttsPermit = await runWithAiConcurrencyPermit('tts', () =>
      deps.synthesize({
        text: askResponse.answer,
        language: ttsLanguage,
        container: 'mp3',
        sampleRate: 24000,
        requestId: `voice-tts:${interactionId}`,
      })
    );
    if (!ttsPermit.executed) {
      throw new Error(`tts_concurrency_${ttsPermit.reason}`);
    }
    ttsResult = ttsPermit.value;

    storeEphemeralTtsAudio({
      interactionId,
      userId,
      buffer: ttsResult.audioBuffer,
      contentType: ttsResult.contentType,
    });

    await deps.trackUsage({
      userId,
      matchId: matchUuid,
      featureType: 'voice_tts',
      provider: ttsResult.diagnostics.provider,
      model: ttsResult.diagnostics.model,
      inputTokens: 0,
      outputTokens: 0,
      requestStatus: 'completed',
      latencyMs: ttsResult.diagnostics.latencyMs,
    });
  } catch (err) {
    ttsErrorCode = err instanceof GnaniError ? err.code : 'TTS_FAILED';
    ttsErrorMsg = err instanceof GnaniError ? err.message : 'Spoken audio unavailable — showing text answer.';
    logger.warn(
      { interactionId, matchId: publicMatchId, reason: ttsErrorCode },
      'Voice TTS failed; preserving grounded text answer fallback'
    );
    await deps.trackUsage({
      userId,
      matchId: matchUuid,
      featureType: 'voice_tts',
      provider: 'gnani',
      model: env.GNANI_TTS_MODEL,
      inputTokens: 0,
      outputTokens: 0,
      requestStatus: `fallback:${ttsErrorCode}`.slice(0, 40),
      latencyMs: 0,
    });
  }

  const updated = await deps.updateRow({
    interactionId,
    userId,
    patch: {
      ...basePatch,
      status: ttsResult ? 'completed' : 'partial_text_only',
      ttsStatus: ttsResult ? 'completed' : 'failed',
      ttsProvider: ttsResult ? ttsResult.diagnostics.provider : 'gnani',
      ttsModel: ttsResult ? ttsResult.diagnostics.model : env.GNANI_TTS_MODEL,
      ttsVoice: env.GNANI_TTS_VOICE,
      ttsLanguage,
      ttsContainer: ttsResult?.container ?? null,
      ttsLatencyMs: ttsResult?.diagnostics.latencyMs ?? null,
      ttsAudioBytes: ttsResult?.audioBuffer.length ?? null,
      errorCode: ttsErrorCode,
      errorMessage: ttsErrorMsg ? ttsErrorMsg.slice(0, 240) : null,
    },
  });

  if (!updated) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
  return toResponse(updated, publicMatchId, Boolean(ttsResult));
}

/**
 * Retry TTS generation WITHOUT re-running Ask the Match LLM or STT.
 */
export async function retryVoiceTtsOnly(
  params: { matchIdentifier: string; userId: string; interactionId: string },
  deps: VoiceServiceDeps = {}
): Promise<VoiceInteractionResponse> {
  const loadSnapshot = deps.loadSnapshot ?? getMatchIntelligenceSnapshot;
  const getOwned = deps.getOwned ?? getOwnedVoiceInteraction;
  const synthesize = deps.synthesize ?? synthesizeGnaniSpeech;
  const updateRow = deps.updateRow ?? updateVoiceInteraction;

  const snapshot = await loadSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  const row = await getOwned({
    interactionId: params.interactionId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (!row) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
  if (!row.answerText) {
    throw new VoiceInteractionError('INVALID_STATE', 409, 'No text answer exists to synthesize.');
  }

  const ttsLanguage = mapVoiceLanguageForTts(row.responseStyle, row.detectedLanguageCode);
  const ttsRetryPermit = await runWithAiConcurrencyPermit('tts', () =>
    synthesize({
      text: row.answerText!,
      language: ttsLanguage,
      container: 'mp3',
      sampleRate: 24000,
      requestId: `voice-tts-retry:${row.id}`,
    })
  );
  if (!ttsRetryPermit.executed) {
    throw new VoiceInteractionError(
      'INVALID_STATE',
      503,
      'Voice synthesis capacity is currently full. Please try again shortly.'
    );
  }
  const tts = ttsRetryPermit.value;

  storeEphemeralTtsAudio({
    interactionId: row.id,
    userId: params.userId,
    buffer: tts.audioBuffer,
    contentType: tts.contentType,
  });

  const updated = await updateRow({
    interactionId: row.id,
    userId: params.userId,
    patch: {
      status: 'completed',
      ttsStatus: 'completed',
      ttsProvider: tts.diagnostics.provider,
      ttsModel: tts.diagnostics.model,
      ttsVoice: env.GNANI_TTS_VOICE,
      ttsLanguage,
      ttsContainer: tts.container,
      ttsLatencyMs: tts.diagnostics.latencyMs,
      ttsAudioBytes: tts.audioBuffer.length,
      errorCode: null,
      errorMessage: null,
    },
  });
  if (!updated) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
  return toResponse(updated, snapshot.match.id, true);
}

export async function cancelVoiceInteraction(params: {
  matchIdentifier: string;
  userId: string;
  interactionId: string;
}): Promise<{ cancelled: boolean; id: string }> {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  const row = await getOwnedVoiceInteraction({
    interactionId: params.interactionId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (!row) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
  deleteEphemeralTtsAudio(row.id);
  await updateVoiceInteraction({
    interactionId: row.id,
    userId: params.userId,
    patch: { status: 'cancelled', cancelledAt: new Date() },
  });
  return { cancelled: true, id: row.id };
}

export async function getUserVoiceAudio(params: {
  matchIdentifier: string;
  userId: string;
  interactionId: string;
}): Promise<{ buffer: Buffer; contentType: string }> {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  const row = await getOwnedVoiceInteraction({
    interactionId: params.interactionId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (!row) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
  const cached = getEphemeralTtsAudio({ interactionId: row.id, userId: params.userId });
  if (!cached) {
    throw new VoiceInteractionError('AUDIO_EXPIRED', 410, 'Generated audio has expired. Use replay speech to regenerate.');
  }
  return cached;
}

export async function getUserVoiceInteractionDetail(params: {
  matchIdentifier: string;
  userId: string;
  interactionId: string;
}): Promise<VoiceInteractionResponse> {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  const row = await getOwnedVoiceInteraction({
    interactionId: params.interactionId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (!row) throw new VoiceInteractionError('INTERACTION_NOT_FOUND', 404, 'Voice interaction not found.');
  const hasAudio = Boolean(getEphemeralTtsAudio({ interactionId: row.id, userId: params.userId }));
  return toResponse(row, snapshot.match.id, hasAudio);
}

export async function getUserVoiceHistory(params: {
  matchIdentifier: string;
  userId: string;
  limit?: number;
}) {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, { includeCommentary: false });
  const rows = await listUserVoiceInteractions({
    userId: params.userId,
    matchId: snapshot.match.uuid,
    limit: params.limit,
  });
  return {
    matchId: snapshot.match.id,
    interactions: rows.map(r =>
      toResponse(r, snapshot.match.id, Boolean(getEphemeralTtsAudio({ interactionId: r.id, userId: params.userId })))
    ),
  };
}
