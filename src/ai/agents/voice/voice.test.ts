import { describe, expect, it, vi } from 'vitest';
import {
  AudioValidationError,
  detectAudioSignature,
  validateAudioUpload,
} from './audio-validation';
import {
  deleteEphemeralTtsAudio,
  getEphemeralTtsAudio,
  storeEphemeralTtsAudio,
} from './audio-cache';
import {
  deriveVachanaRootUrl,
  prepareTextForSpeech,
  synthesizeGnaniSpeech,
  transcribeGnaniAudio,
} from '@/ai/gnani/voice-client';
import { GnaniError } from '@/ai/gnani/types';
import { processVoiceQuestion, retryVoiceTtsOnly, submitEditedVoiceTranscript } from './voice.service';
import type { MatchIntelligenceSnapshot } from '@/ai/shared/intelligence/types';
import type { AiVoiceInteraction } from '@/database/schema';

function makeWavBuffer(extraBytes = 64): Buffer {
  const buf = Buffer.alloc(44 + extraBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + extraBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  return buf;
}

function makeFakeRow(overrides: Partial<AiVoiceInteraction> = {}): AiVoiceInteraction {
  const now = new Date();
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'user-a',
    matchId: 'match-uuid',
    cycleId: 'cycle-uuid',
    conversationId: null,
    askMessageId: null,
    status: 'transcribing',
    inputSource: 'audio',
    audioMimeType: 'audio/wav',
    audioBytes: 120,
    audioDurationMs: 2000,
    transcript: null,
    editedTranscript: null,
    detectedLanguageCode: null,
    preferredLanguage: 'auto',
    answerText: null,
    responseStyle: null,
    intent: null,
    snapshotSequence: null,
    sttProvider: null,
    sttModel: null,
    sttLatencyMs: null,
    sttStatus: 'pending',
    ttsProvider: null,
    ttsModel: null,
    ttsVoice: null,
    ttsLanguage: null,
    ttsContainer: null,
    ttsLatencyMs: null,
    ttsAudioBytes: null,
    ttsStatus: 'pending',
    errorCode: null,
    errorMessage: null,
    idempotencyKey: null,
    cancelledAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const mockSnapshot = {
  match: { id: 'demo', uuid: 'match-uuid', cycleId: 'cycle-uuid', lastSeq: 12, status: 'live' },
} as unknown as MatchIntelligenceSnapshot;

describe('voice audio validation', () => {
  it('accepts valid WAV magic bytes', () => {
    const sig = detectAudioSignature(makeWavBuffer());
    expect(sig).toEqual({ mimeType: 'audio/wav', extension: 'wav', needsTranscodeForStt: false });
  });

  it('flags WebM as needing transcode for STT', () => {
    const webm = Buffer.alloc(64);
    webm[0] = 0x1a;
    webm[1] = 0x45;
    webm[2] = 0xdf;
    webm[3] = 0xa3;
    expect(detectAudioSignature(webm)?.needsTranscodeForStt).toBe(true);
  });

  it('rejects arbitrary non-audio bytes even with spoofed MIME header', () => {
    const fake = Buffer.from('<?php echo "evil"; ?>..................................');
    expect(() =>
      validateAudioUpload({
        buffer: fake,
        declaredMimeType: 'audio/wav',
        maxBytes: 5 * 1024 * 1024,
        maxDurationSec: 30,
      })
    ).toThrowError(AudioValidationError);
  });

  it('rejects oversized and over-duration recordings', () => {
    expect(() =>
      validateAudioUpload({
        buffer: makeWavBuffer(500),
        declaredMimeType: 'audio/wav',
        maxBytes: 100,
        maxDurationSec: 30,
      })
    ).toThrow(/maximum allowed size/i);

    expect(() =>
      validateAudioUpload({
        buffer: makeWavBuffer(100),
        declaredMimeType: 'audio/wav',
        durationMs: 45_000,
        maxBytes: 5 * 1024 * 1024,
        maxDurationSec: 30,
      })
    ).toThrow(/maximum allowed duration/i);
  });
});

describe('ephemeral TTS audio cache isolation', () => {
  it('returns audio only to the owning user', () => {
    const id = 'cache-test-owner';
    storeEphemeralTtsAudio({
      interactionId: id,
      userId: 'user-a',
      buffer: Buffer.from('audio-data'),
      contentType: 'audio/mpeg',
    });
    expect(getEphemeralTtsAudio({ interactionId: id, userId: 'user-a' })?.contentType).toBe('audio/mpeg');
    expect(getEphemeralTtsAudio({ interactionId: id, userId: 'user-b' })).toBeNull();
    deleteEphemeralTtsAudio(id);
    expect(getEphemeralTtsAudio({ interactionId: id, userId: 'user-a' })).toBeNull();
  });
});

describe('Gnani voice client (mocked)', () => {
  it('derives root URL cleanly and strips markdown for speech', () => {
    expect(deriveVachanaRootUrl('https://api.vachana.ai/v1/')).toBe('https://api.vachana.ai');
    expect(prepareTextForSpeech('**India** need `24` runs.')).toBe('India need 24 runs.');
  });

  it('transcribes STT using X-API-Key-ID and validates JSON', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          request_id: 'req-1',
          transcript: 'Kitne run chahiye?',
          model: 'prisma-v3.0',
          detected_language_code: 'hi-IN',
          processing_time: 0.21,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const res = await transcribeGnaniAudio(
      { audioBuffer: makeWavBuffer(), filename: 'q.wav', mimeType: 'audio/wav' },
      {
        fetchImpl: mockFetch as unknown as typeof fetch,
        config: {
          baseUrl: 'https://api.vachana.ai/v1',
          model: 'evon-v3.5',
          primaryApiKey: 'test-key-123456',
          failoverEnabled: false,
          timeoutMs: 5000,
          sttModel: 'prisma-v3.0',
          ttsModel: 'timbre-v3.0',
          ttsVoice: 'Shivani',
          sttTimeoutMs: 5000,
          ttsTimeoutMs: 5000,
        },
      }
    );
    expect(res.transcript).toBe('Kitne run chahiye?');
    expect(res.detectedLanguageCode).toBe('hi-IN');
    const [, init] = mockFetch.mock.calls[0];
    expect((init.headers as Record<string, string>)['X-API-Key-ID']).toBe('test-key-123456');
  });

  it('synthesizes TTS audio bytes and redacts API key on error', async () => {
    const okFetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array(256), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } })
    );
    const res = await synthesizeGnaniSpeech(
      { text: 'India are 150 for 4.', language: 'en-IN' },
      {
        fetchImpl: okFetch as unknown as typeof fetch,
        bypassRateQueue: true,
        config: {
          baseUrl: 'https://api.vachana.ai/v1',
          model: 'evon-v3.5',
          primaryApiKey: 'secret-999999',
          failoverEnabled: false,
          timeoutMs: 5000,
          sttModel: 'prisma-v3.0',
          ttsModel: 'timbre-v3.0',
          ttsVoice: 'Shivani',
          sttTimeoutMs: 5000,
          ttsTimeoutMs: 5000,
        },
      }
    );
    expect(res.audioBuffer.length).toBe(256);

    const failFetch = vi.fn().mockResolvedValue(
      new Response('unauthorized secret-999999', { status: 401 })
    );
    await expect(
      synthesizeGnaniSpeech(
        { text: 'Test', language: 'en-IN' },
        {
          fetchImpl: failFetch as unknown as typeof fetch,
          bypassRateQueue: true,
          config: {
            baseUrl: 'https://api.vachana.ai/v1',
            model: 'evon-v3.5',
            primaryApiKey: 'secret-999999',
            failoverEnabled: false,
            timeoutMs: 5000,
            sttModel: 'prisma-v3.0',
            ttsModel: 'timbre-v3.0',
            ttsVoice: 'Shivani',
            sttTimeoutMs: 5000,
            ttsTimeoutMs: 5000,
          },
        }
      )
    ).rejects.toThrowError(GnaniError);
  });
});

describe('Voice pipeline orchestration (reuses Ask the Match)', () => {
  it('preserves grounded text answer when TTS fails', async () => {
    let row = makeFakeRow();
    const askMock = vi.fn().mockResolvedValue({
      answer: 'India need 24 runs from 12 legal balls.',
      conversationId: 'conv-1',
      messageId: 'msg-1',
      snapshotSeq: 12,
      cycleId: 'cycle-uuid',
      language: 'en',
      script: 'latin',
      responseStyle: 'english',
      intent: 'RUNS_REMAINING',
      confidence: 0.95,
      source: 'deterministic_grounded',
      needsClarification: false,
      suggestedFollowUps: [],
      createdAt: new Date().toISOString(),
    });

    const result = await processVoiceQuestion(
      { matchIdentifier: 'demo', userId: 'user-a', audioBuffer: makeWavBuffer(), declaredMimeType: 'audio/wav' },
      {
        loadSnapshot: vi.fn().mockResolvedValue(mockSnapshot),
        createRow: vi.fn().mockImplementation(async () => row),
        getOwned: vi.fn().mockImplementation(async () => row),
        updateRow: vi.fn().mockImplementation(async ({ patch }) => {
          row = { ...row, ...patch } as AiVoiceInteraction;
          return row;
        }),
        transcribe: vi.fn().mockResolvedValue({
          transcript: 'How many runs needed?',
          detectedLanguageCode: 'en-IN',
          processingTimeSec: 0.2,
          diagnostics: { provider: 'gnani', baseUrl: '', model: 'prisma-v3.0', accountLabel: 'primary', failoverEnabled: false, fallbackConfigured: false, attempts: 1, httpStatus: 200, latencyMs: 300, usage: null, providerRequestId: null },
        }),
        ask: askMock,
        synthesize: vi.fn().mockRejectedValue(new GnaniError('PROVIDER_ERROR', 503, 'TTS temporarily down')),
        trackUsage: vi.fn().mockResolvedValue(undefined),
      }
    );

    expect(askMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('partial_text_only');
    expect(result.textFallback).toBe(true);
    expect(result.answer).toBe('India need 24 runs from 12 legal balls.');
    expect(result.audioUrl).toBeNull();
  });

  it('retries TTS without re-calling Ask the Match', async () => {
    let row = makeFakeRow({
      status: 'partial_text_only',
      ttsStatus: 'failed',
      answerText: 'India need 24 runs.',
      responseStyle: 'english',
    });
    const askMock = vi.fn();
    const res = await retryVoiceTtsOnly(
      { matchIdentifier: 'demo', userId: 'user-a', interactionId: row.id },
      {
        loadSnapshot: vi.fn().mockResolvedValue(mockSnapshot),
        getOwned: vi.fn().mockImplementation(async () => row),
        updateRow: vi.fn().mockImplementation(async ({ patch }) => {
          row = { ...row, ...patch } as AiVoiceInteraction;
          return row;
        }),
        ask: askMock,
        synthesize: vi.fn().mockResolvedValue({
          audioBuffer: Buffer.alloc(300),
          contentType: 'audio/mpeg',
          container: 'mp3',
          diagnostics: { provider: 'gnani', baseUrl: '', model: 'timbre-v3.0', accountLabel: 'primary', failoverEnabled: false, fallbackConfigured: false, attempts: 1, httpStatus: 200, latencyMs: 400, usage: null, providerRequestId: null },
        }),
      }
    );
    expect(askMock).not.toHaveBeenCalled();
    expect(res.status).toBe('completed');
    expect(res.audioUrl).toContain(`/voice/${row.id}/audio`);
    deleteEphemeralTtsAudio(row.id);
  });

  it('submits edited transcript through Ask without calling STT', async () => {
    let row = makeFakeRow({ inputSource: 'transcript_edit' });
    const transcribeMock = vi.fn();
    const res = await submitEditedVoiceTranscript(
      { matchIdentifier: 'demo', userId: 'user-a', transcript: 'Virat ka score kya hai?', skipTts: true },
      {
        loadSnapshot: vi.fn().mockResolvedValue(mockSnapshot),
        createRow: vi.fn().mockImplementation(async () => row),
        updateRow: vi.fn().mockImplementation(async ({ patch }) => {
          row = { ...row, ...patch } as AiVoiceInteraction;
          return row;
        }),
        transcribe: transcribeMock,
        ask: vi.fn().mockResolvedValue({
          answer: 'Virat Kohli is on 45 off 30 balls.',
          conversationId: 'conv-1',
          messageId: 'msg-2',
          snapshotSeq: 12,
          cycleId: 'cycle-uuid',
          language: 'hi_en',
          script: 'latin',
          responseStyle: 'hinglish',
          intent: 'PLAYER_SCORE',
          confidence: 0.94,
          source: 'deterministic_grounded',
          needsClarification: false,
          suggestedFollowUps: [],
          createdAt: new Date().toISOString(),
        }),
      }
    );
    expect(transcribeMock).not.toHaveBeenCalled();
    expect(res.answer).toContain('45');
  });
});
