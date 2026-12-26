import { z } from 'zod';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import {
  canFailoverToFallback,
  resolveGnaniAccounts,
  type ResolvedGnaniAccount,
} from './account-manager';
import { GnaniError, type GnaniDiagnostics, type GnaniRuntimeConfig } from './types';

/**
 * Verified Gnani Vachana REST Voice Client:
 *  - STT (Prisma): POST {root}/stt/v3 (multipart/form-data, header: X-API-Key-ID)
 *  - TTS (Timbre): POST {root}/api/v1/tts/inference (JSON, header: X-API-Key-ID)
 *
 * Server-only: never log raw audio bytes, transcripts, or API keys.
 */

const sttResponseSchema = z
  .object({
    success: z.boolean().optional(),
    request_id: z.string().optional().nullable(),
    transcript: z.string().optional().default(''),
    text: z.string().optional(),
    model: z.string().optional(),
    processing_time: z.number().nonnegative().optional(),
    end_to_end_latency: z.number().nonnegative().optional(),
    detected_language_code: z.string().optional().nullable(),
  })
  .passthrough();

export interface GnaniVoiceRuntimeConfig extends GnaniRuntimeConfig {
  sttModel: string;
  ttsModel: string;
  ttsVoice: string;
  sttTimeoutMs: number;
  ttsTimeoutMs: number;
}

export function deriveVachanaRootUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
}

export function getGnaniVoiceConfigFromEnv(): GnaniVoiceRuntimeConfig {
  return {
    baseUrl: env.GNANI_BASE_URL.replace(/\/+$/, ''),
    model: env.GNANI_MODEL,
    primaryApiKey: env.GNANI_API_KEY_PRIMARY,
    fallbackApiKey: env.GNANI_API_KEY_FALLBACK,
    failoverEnabled: env.GNANI_FAILOVER_ENABLED,
    timeoutMs: env.GNANI_TIMEOUT_MS,
    maxRetries: 1,
    sttModel: env.GNANI_STT_MODEL,
    ttsModel: env.GNANI_TTS_MODEL,
    ttsVoice: env.GNANI_TTS_VOICE,
    sttTimeoutMs: 20_000,
    ttsTimeoutMs: 15_000,
  };
}

function redactKeys(raw: string, keys: string[]): string {
  let clean = raw
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/X-API-Key-ID["']?\s*[:=]\s*["']?\S+/gi, 'X-API-Key-ID: [REDACTED]');
  for (const key of keys) {
    if (key && key.length >= 4) clean = clean.split(key).join('[REDACTED]');
  }
  return clean.slice(0, 240);
}

function classifyVoiceHttpError(
  status: number,
  body: string,
  keys: string[],
  fallbackConfigured: boolean,
  op: 'STT' | 'TTS'
): { code: GnaniError['code']; httpStatus: number; message: string; retryable: boolean } {
  const safe = redactKeys(body, keys);
  const creditExhausted =
    status === 402 || /insufficient[_\s-]*(quota|credits?|balance)|quota exceeded|billing/i.test(safe);

  if (status === 401 || status === 403) {
    return {
      code: 'AUTH_ERROR',
      httpStatus: 401,
      message: `Gnani ${op} authentication failed.`,
      retryable: false,
    };
  }
  if (creditExhausted) {
    return {
      code: 'CREDIT_EXHAUSTED',
      httpStatus: 402,
      message: fallbackConfigured
        ? `Gnani ${op} credits exhausted on primary account.`
        : `Gnani ${op} credits exhausted and no fallback account is configured.`,
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      httpStatus: 429,
      message: `Gnani ${op} rate limit reached. Please retry shortly.`,
      retryable: false,
    };
  }
  if (status === 400 || status === 404 || status === 422) {
    return {
      code: 'BAD_REQUEST',
      httpStatus: 502,
      message: `Gnani ${op} rejected the audio request (HTTP ${status}).`,
      retryable: false,
    };
  }
  return {
    code: 'PROVIDER_ERROR',
    httpStatus: 503,
    message: `Gnani ${op} is temporarily unavailable (HTTP ${status}).`,
    retryable: status === 502 || status === 503 || status === 504,
  };
}

function makeDiagnostics(
  baseUrl: string,
  model: string,
  account: ResolvedGnaniAccount | null,
  failoverEnabled: boolean,
  fallbackConfigured: boolean,
  attempts: number,
  httpStatus: number | null,
  latencyMs: number,
  providerRequestId: string | null
): GnaniDiagnostics {
  return {
    provider: 'gnani',
    baseUrl,
    model,
    accountLabel: account?.label ?? 'primary',
    failoverEnabled,
    fallbackConfigured,
    attempts,
    httpStatus,
    latencyMs,
    usage: null,
    providerRequestId,
  };
}

export interface SttRequest {
  audioBuffer: Buffer;
  filename: string;
  mimeType: string;
  languageCode?: string; // defaults to 'indic-auto'
  requestId?: string;
}

export interface SttResult {
  transcript: string;
  detectedLanguageCode: string | null;
  processingTimeSec: number | null;
  diagnostics: GnaniDiagnostics;
}

export async function transcribeGnaniAudio(
  input: SttRequest,
  options: { config?: GnaniVoiceRuntimeConfig; fetchImpl?: typeof fetch } = {}
): Promise<SttResult> {
  const config = options.config ?? getGnaniVoiceConfigFromEnv();
  const rootUrl = deriveVachanaRootUrl(config.baseUrl);
  const fetchFn = options.fetchImpl ?? fetch;
  const accounts = resolveGnaniAccounts(config);
  const keys = [accounts.primary?.apiKey ?? '', accounts.fallback?.apiKey ?? ''].filter(Boolean);

  if (!accounts.primary) {
    throw new GnaniError(
      'NOT_CONFIGURED',
      503,
      'Gnani primary API key is not configured on the server.',
      makeDiagnostics(rootUrl, config.sttModel, null, accounts.failoverEnabled, false, 0, null, 0, null)
    );
  }

  const maxRetries = Math.max(0, Math.min(config.maxRetries ?? 1, 1));
  const startedAt = performance.now();
  let totalAttempts = 0;

  const callAccount = async (account: ResolvedGnaniAccount): Promise<SttResult> => {
    for (let retry = 0; retry <= maxRetries; retry++) {
      totalAttempts += 1;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.sttTimeoutMs);
      try {
        const form = new FormData();
        const bytes = new Uint8Array(input.audioBuffer);
        form.append('audio_file', new Blob([bytes], { type: input.mimeType }), input.filename);
        form.append('model', config.sttModel);
        form.append('language_code', input.languageCode || 'indic-auto');

        const res = await fetchFn(`${rootUrl}/stt/v3`, {
          method: 'POST',
          headers: {
            'X-API-Key-ID': account.apiKey,
            ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
          },
          body: form,
          signal: controller.signal,
          cache: 'no-store',
        });

        const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
        const rawText = await res.text();

        if (!res.ok) {
          const classified = classifyVoiceHttpError(
            res.status,
            rawText,
            keys,
            accounts.fallbackConfigured,
            'STT'
          );
          logger.warn(
            {
              provider: 'gnani',
              op: 'stt',
              model: config.sttModel,
              accountLabel: account.label,
              httpStatus: res.status,
              errorCode: classified.code,
              latencyMs,
              requestId: input.requestId,
            },
            'Gnani STT request failed'
          );
          if (classified.retryable && retry < maxRetries) {
            await new Promise(r => setTimeout(r, 250));
            continue;
          }
          throw new GnaniError(
            classified.code,
            classified.httpStatus,
            classified.message,
            makeDiagnostics(
              rootUrl,
              config.sttModel,
              account,
              accounts.failoverEnabled,
              accounts.fallbackConfigured,
              totalAttempts,
              res.status,
              latencyMs,
              res.headers.get('x-request-id')
            )
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          throw new GnaniError(
            'INVALID_RESPONSE',
            502,
            'Gnani STT returned malformed JSON.',
            makeDiagnostics(
              rootUrl,
              config.sttModel,
              account,
              accounts.failoverEnabled,
              accounts.fallbackConfigured,
              totalAttempts,
              res.status,
              latencyMs,
              res.headers.get('x-request-id')
            )
          );
        }

        const validated = sttResponseSchema.safeParse(parsed);
        if (!validated.success) {
          throw new GnaniError(
            'INVALID_RESPONSE',
            502,
            'Gnani STT response did not match expected schema.',
            makeDiagnostics(
              rootUrl,
              config.sttModel,
              account,
              accounts.failoverEnabled,
              accounts.fallbackConfigured,
              totalAttempts,
              res.status,
              latencyMs,
              res.headers.get('x-request-id')
            )
          );
        }

        const transcript = (validated.data.transcript || validated.data.text || '').trim();
        const providerRequestId = validated.data.request_id ?? res.headers.get('x-request-id');

        logger.info(
          {
            provider: 'gnani',
            op: 'stt',
            model: validated.data.model || config.sttModel,
            accountLabel: account.label,
            detectedLanguage: validated.data.detected_language_code ?? null,
            transcriptChars: transcript.length,
            latencyMs,
            processingTimeSec: validated.data.processing_time ?? null,
            providerRequestId,
            requestId: input.requestId,
          },
          'Gnani STT request succeeded'
        );

        return {
          transcript,
          detectedLanguageCode: validated.data.detected_language_code ?? null,
          processingTimeSec: validated.data.processing_time ?? null,
          diagnostics: makeDiagnostics(
            rootUrl,
            validated.data.model || config.sttModel,
            account,
            accounts.failoverEnabled,
            accounts.fallbackConfigured,
            totalAttempts,
            res.status,
            latencyMs,
            providerRequestId
          ),
        };
      } catch (err) {
        if (err instanceof GnaniError) throw err;
        const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
        const isAbort = err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
        if (!isAbort && retry < maxRetries) {
          await new Promise(r => setTimeout(r, 250));
          continue;
        }
        throw new GnaniError(
          isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
          isAbort ? 504 : 503,
          isAbort
            ? `Gnani STT timed out after ${config.sttTimeoutMs} ms.`
            : 'Unable to reach Gnani STT service.',
          makeDiagnostics(
            rootUrl,
            config.sttModel,
            account,
            accounts.failoverEnabled,
            accounts.fallbackConfigured,
            totalAttempts,
            null,
            latencyMs,
            null
          )
        );
      } finally {
        clearTimeout(timeout);
      }
    }
    throw new GnaniError('PROVIDER_ERROR', 502, 'Gnani STT failed without a response.');
  };

  try {
    return await callAccount(accounts.primary);
  } catch (err) {
    if (err instanceof GnaniError && canFailoverToFallback(accounts, err.code) && accounts.fallback) {
      return await callAccount(accounts.fallback);
    }
    throw err;
  }
}

export interface TtsRequest {
  text: string;
  language?: 'en-IN' | 'hi-IN' | 'auto';
  voice?: string;
  container?: 'mp3' | 'wav';
  sampleRate?: 16000 | 24000;
  speed?: 0.8 | 1.0 | 1.2;
  requestId?: string;
}

export interface TtsResult {
  audioBuffer: Buffer;
  contentType: string;
  container: 'mp3' | 'wav';
  diagnostics: GnaniDiagnostics;
}

const MAX_TTS_CHARS = 1200;

// Serialize Timbre TTS calls to respect documented 1 req/s free/PAYG rate limit per key.
let ttsQueueChain: Promise<unknown> = Promise.resolve();
let lastTtsStartMs = 0;

async function scheduleTtsSlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = ttsQueueChain;
  let release!: () => void;
  ttsQueueChain = new Promise<void>(resolve => {
    release = resolve;
  });
  await prev;
  try {
    const waitMs = Math.max(0, 1050 - (Date.now() - lastTtsStartMs));
    if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs));
    lastTtsStartMs = Date.now();
    return await fn();
  } finally {
    release();
  }
}

export function prepareTextForSpeech(text: string): string {
  // Remove markdown symbols/bullets so spoken audio sounds natural.
  const cleaned = text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= MAX_TTS_CHARS) return cleaned;
  const slice = cleaned.slice(0, MAX_TTS_CHARS);
  const lastPeriod = Math.max(slice.lastIndexOf('.'), slice.lastIndexOf('।'));
  return lastPeriod > 200 ? slice.slice(0, lastPeriod + 1) : slice;
}

export async function synthesizeGnaniSpeech(
  input: TtsRequest,
  options: { config?: GnaniVoiceRuntimeConfig; fetchImpl?: typeof fetch; bypassRateQueue?: boolean } = {}
): Promise<TtsResult> {
  const config = options.config ?? getGnaniVoiceConfigFromEnv();
  const rootUrl = deriveVachanaRootUrl(config.baseUrl);
  const fetchFn = options.fetchImpl ?? fetch;
  const accounts = resolveGnaniAccounts(config);
  const keys = [accounts.primary?.apiKey ?? '', accounts.fallback?.apiKey ?? ''].filter(Boolean);

  if (!accounts.primary) {
    throw new GnaniError(
      'NOT_CONFIGURED',
      503,
      'Gnani primary API key is not configured on the server.',
      makeDiagnostics(rootUrl, config.ttsModel, null, accounts.failoverEnabled, false, 0, null, 0, null)
    );
  }

  const spokenText = prepareTextForSpeech(input.text);
  if (!spokenText) {
    throw new GnaniError('BAD_REQUEST', 400, 'Text for speech synthesis cannot be empty.');
  }

  const container = input.container ?? 'mp3';
  const sampleRate = input.sampleRate ?? (container === 'mp3' ? 24000 : 16000);
  const bodyPayload = {
    text: spokenText,
    voice: input.voice || config.ttsVoice,
    model: config.ttsModel,
    language: input.language || 'en-IN',
    ...(input.speed && input.speed !== 1.0 ? { speed: input.speed } : {}),
    audio_config: {
      sample_rate: sampleRate,
      container,
      ...(container === 'mp3' ? { bitrate: '64k' } : {}),
    },
  };

  const startedAt = performance.now();
  let totalAttempts = 0;

  const callAccount = async (account: ResolvedGnaniAccount): Promise<TtsResult> => {
    totalAttempts += 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.ttsTimeoutMs);
    try {
      const res = await fetchFn(`${rootUrl}/api/v1/tts/inference`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key-ID': account.apiKey,
          ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
        cache: 'no-store',
      });

      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      if (!res.ok) {
        const errText = await res.text();
        const classified = classifyVoiceHttpError(
          res.status,
          errText,
          keys,
          accounts.fallbackConfigured,
          'TTS'
        );
        logger.warn(
          {
            provider: 'gnani',
            op: 'tts',
            model: config.ttsModel,
            accountLabel: account.label,
            httpStatus: res.status,
            errorCode: classified.code,
            latencyMs,
            requestId: input.requestId,
          },
          'Gnani TTS request failed'
        );
        throw new GnaniError(
          classified.code,
          classified.httpStatus,
          classified.message,
          makeDiagnostics(
            rootUrl,
            config.ttsModel,
            account,
            accounts.failoverEnabled,
            accounts.fallbackConfigured,
            totalAttempts,
            res.status,
            latencyMs,
            res.headers.get('x-request-id')
          )
        );
      }

      const contentType = res.headers.get('content-type') || (container === 'mp3' ? 'audio/mpeg' : 'audio/wav');
      const audioBuffer = Buffer.from(await res.arrayBuffer());
      if (audioBuffer.length < 100) {
        throw new GnaniError(
          'INVALID_RESPONSE',
          502,
          'Gnani TTS returned empty audio.',
          makeDiagnostics(
            rootUrl,
            config.ttsModel,
            account,
            accounts.failoverEnabled,
            accounts.fallbackConfigured,
            totalAttempts,
            res.status,
            latencyMs,
            res.headers.get('x-request-id')
          )
        );
      }

      logger.info(
        {
          provider: 'gnani',
          op: 'tts',
          model: config.ttsModel,
          voice: bodyPayload.voice,
          language: bodyPayload.language,
          accountLabel: account.label,
          bytes: audioBuffer.length,
          container,
          latencyMs,
          requestId: input.requestId,
        },
        'Gnani TTS request succeeded'
      );

      return {
        audioBuffer,
        contentType,
        container,
        diagnostics: makeDiagnostics(
          rootUrl,
          config.ttsModel,
          account,
          accounts.failoverEnabled,
          accounts.fallbackConfigured,
          totalAttempts,
          res.status,
          latencyMs,
          res.headers.get('x-request-id')
        ),
      };
    } catch (err) {
      if (err instanceof GnaniError) throw err;
      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const isAbort = err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
      throw new GnaniError(
        isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        isAbort ? 504 : 503,
        isAbort
          ? `Gnani TTS timed out after ${config.ttsTimeoutMs} ms.`
          : 'Unable to reach Gnani TTS service.',
        makeDiagnostics(
          rootUrl,
          config.ttsModel,
          account,
          accounts.failoverEnabled,
          accounts.fallbackConfigured,
          totalAttempts,
          null,
          latencyMs,
          null
        )
      );
    } finally {
      clearTimeout(timeout);
    }
  };

  const run = async () => {
    try {
      return await callAccount(accounts.primary!);
    } catch (err) {
      if (err instanceof GnaniError && canFailoverToFallback(accounts, err.code) && accounts.fallback) {
        return await callAccount(accounts.fallback);
      }
      throw err;
    }
  };

  return options.bypassRateQueue ? run() : scheduleTtsSlot(run);
}
