import { z } from 'zod';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import {
  canFailoverToFallback,
  resolveGnaniAccounts,
  type ResolvedGnaniAccount,
} from './account-manager';
import {
  GnaniError,
  type GnaniChatMessage,
  type GnaniCompletionRequest,
  type GnaniCompletionResult,
  type GnaniDiagnostics,
  type GnaniRuntimeConfig,
  type GnaniUsage,
} from './types';

const gnaniUsageSchema = z
  .object({
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
    total_tokens: z.number().int().nonnegative().optional(),
  })
  .passthrough();

const gnaniContentPartSchema = z.object({
  type: z.string().optional(),
  text: z.string().optional(),
  content: z.string().optional(),
}).passthrough();

const gnaniChoiceSchema = z.object({
  index: z.number().int().nonnegative().optional(),
  message: z.object({
    role: z.string().optional(),
    content: z.union([z.string(), z.array(gnaniContentPartSchema).min(1), z.null()]),
  }),
  finish_reason: z.string().nullable().optional(),
});

const gnaniCompletionResponseSchema = z
  .object({
    id: z.string().optional(),
    model: z.string().optional(),
    choices: z.array(gnaniChoiceSchema).min(1),
    usage: gnaniUsageSchema.optional().nullable(),
  })
  .passthrough();

/** A structure-only diagnostic. Never records any generated or supplied text. */
function summarizeResponseShape(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { rootType: Array.isArray(value) ? 'array' : typeof value };
  }
  const root = value as Record<string, unknown>;
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = choices[0] && typeof choices[0] === 'object'
    ? choices[0] as Record<string, unknown> : null;
  const message = first?.message && typeof first.message === 'object'
    ? first.message as Record<string, unknown> : null;
  const content = message?.content;
  const parts = Array.isArray(content) ? content : [];
  return {
    rootKeys: Object.keys(root).slice(0, 20),
    choiceCount: choices.length,
    firstChoiceKeys: first ? Object.keys(first).slice(0, 20) : [],
    messageKeys: message ? Object.keys(message).slice(0, 20) : [],
    contentType: Array.isArray(content) ? 'array' : typeof content,
    contentPartCount: parts.length,
    contentPartKeys: parts[0] && typeof parts[0] === 'object'
      ? Object.keys(parts[0] as object).slice(0, 12) : [],
    usageKeys: root.usage && typeof root.usage === 'object'
      ? Object.keys(root.usage as object).slice(0, 12) : [],
  };
}

function extractGeneratedText(content: string | Array<z.infer<typeof gnaniContentPartSchema>> | null): string {
  if (content === null) return '';
  if (typeof content === 'string') return content.trim();
  return content.map(part => {
    if (part.type && !['text', 'output_text'].includes(part.type)) return '';
    return part.text ?? part.content ?? '';
  }).join('').trim();
}

const DEFAULT_SYSTEM_PROMPT =
  'You are an expert cricket assistant for Krikbuzz Live. Provide clear, accurate, concise cricket explanations grounded in the prompt.';

const CREDIT_EXHAUSTION_PATTERNS = [
  /insufficient[_\s-]*(quota|credits?|balance|funds)/i,
  /out of credits/i,
  /credit[s]?\s*(exhausted|depleted|limit)/i,
  /billing/i,
  /quota exceeded/i,
];

function stripPotentialSecrets(text: string, keysToRedact: string[]): string {
  let clean = text
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/X-API-Key-ID["']?\s*[:=]\s*["']?\S+/gi, 'X-API-Key-ID: [REDACTED]');
  for (const key of keysToRedact) {
    if (key && key.length >= 4) {
      clean = clean.split(key).join('[REDACTED]');
    }
  }
  return clean.slice(0, 240);
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '');
}

function parseUsage(raw: z.infer<typeof gnaniUsageSchema> | null | undefined): GnaniUsage | null {
  if (!raw) return null;
  const promptTokens = typeof raw.prompt_tokens === 'number' ? raw.prompt_tokens : null;
  const completionTokens = typeof raw.completion_tokens === 'number' ? raw.completion_tokens : null;
  const totalTokens = typeof raw.total_tokens === 'number' ? raw.total_tokens : null;
  if (promptTokens === null && completionTokens === null && totalTokens === null) {
    return null;
  }
  return { promptTokens, completionTokens, totalTokens };
}

function extractProviderRequestId(headers: Headers, bodyId?: string): string | null {
  return (
    headers.get('x-request-id') ||
    headers.get('request-id') ||
    headers.get('openai-request-id') ||
    bodyId ||
    null
  );
}

function classifyHttpError(
  status: number,
  bodyText: string,
  fallbackConfigured: boolean,
  keysToRedact: string[]
): { code: GnaniError['code']; httpStatus: number; message: string; retrySameAccount: boolean } {
  const safeExcerpt = stripPotentialSecrets(bodyText, keysToRedact);
  const looksLikeCreditExhaustion = CREDIT_EXHAUSTION_PATTERNS.some(re => re.test(safeExcerpt));

  if (status === 401 || status === 403) {
    return {
      code: 'AUTH_ERROR',
      httpStatus: 401,
      message:
        status === 403
          ? 'Gnani access denied (HTTP 403). Check API key permissions.'
          : 'Gnani authentication failed. Check the configured API key.',
      retrySameAccount: false,
    };
  }

  if (status === 402 || (status === 429 && looksLikeCreditExhaustion) || looksLikeCreditExhaustion) {
    return {
      code: 'CREDIT_EXHAUSTED',
      httpStatus: 402,
      message: fallbackConfigured
        ? 'Gnani primary account credits are exhausted.'
        : 'Gnani primary account credits are exhausted and no fallback account is configured.',
      retrySameAccount: false,
    };
  }

  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      httpStatus: 429,
      message: 'Gnani rate limit reached. Please wait briefly and try again.',
      retrySameAccount: false,
    };
  }

  if (status === 400 || status === 404 || status === 422) {
    return {
      code: 'BAD_REQUEST',
      httpStatus: 502,
      message: `Gnani rejected the request (HTTP ${status}). Verify the configured model and endpoint.`,
      retrySameAccount: false,
    };
  }

  if (status === 502 || status === 503 || status === 504) {
    return {
      code: 'PROVIDER_ERROR',
      httpStatus: 503,
      message: `Gnani provider is temporarily unavailable (HTTP ${status}).`,
      retrySameAccount: true,
    };
  }

  return {
    code: 'PROVIDER_ERROR',
    httpStatus: 502,
    message: `Gnani returned an unexpected error (HTTP ${status}).`,
    retrySameAccount: false,
  };
}

export function getGnaniConfigFromEnv(): GnaniRuntimeConfig {
  return {
    baseUrl: normalizeBaseUrl(env.GNANI_BASE_URL),
    model: env.GNANI_MODEL,
    primaryApiKey: env.GNANI_API_KEY_PRIMARY,
    fallbackApiKey: env.GNANI_API_KEY_FALLBACK,
    failoverEnabled: env.GNANI_FAILOVER_ENABLED,
    timeoutMs: env.GNANI_TIMEOUT_MS,
    maxRetries: 1,
  };
}

export interface GenerateGnaniOptions {
  config?: GnaniRuntimeConfig;
  fetchImpl?: typeof fetch;
}

/**
 * Send a real OpenAI-compatible chat completion request to Gnani Evon.
 * - Server-only: callers must never expose credentials or invoke this from client code.
 * - Uses primary account by default; activates fallback ONLY if configured & eligible.
 */
export async function generateGnaniCompletion(
  input: GnaniCompletionRequest,
  options: GenerateGnaniOptions = {}
): Promise<GnaniCompletionResult> {
  const config = options.config ?? getGnaniConfigFromEnv();
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const fetchFn = options.fetchImpl ?? fetch;
  const maxRetries = Math.max(0, Math.min(config.maxRetries ?? 1, 2));
  const accounts = resolveGnaniAccounts(config);
  const keysToRedact = [accounts.primary?.apiKey ?? '', accounts.fallback?.apiKey ?? ''].filter(
    Boolean
  );

  if (!accounts.primary) {
    throw new GnaniError(
      'NOT_CONFIGURED',
      503,
      'Gnani primary API key is not configured on the server.',
      {
        provider: 'gnani',
        baseUrl,
        model: config.model,
        accountLabel: 'primary',
        failoverEnabled: accounts.failoverEnabled,
        fallbackConfigured: accounts.fallbackConfigured,
        attempts: 0,
        httpStatus: null,
        latencyMs: 0,
        usage: null,
        providerRequestId: null,
      }
    );
  }

  const messages: GnaniChatMessage[] = [
    { role: 'system', content: input.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT },
    { role: 'user', content: input.prompt },
  ];

  const payload = {
    model: config.model,
    messages,
    max_tokens: input.maxTokens ?? 1200,
    temperature: input.temperature ?? 0.3,
    ...(input.reasoningEffort ? { reasoning_effort: input.reasoningEffort } : {}),
    ...(input.responseFormat ? { response_format: { type: input.responseFormat } } : {}),
  };

  let totalAttempts = 0;
  const overallStartMs = performance.now();

  const waitBackoff = async (retryIndex: number): Promise<void> => {
    const baseMs = Math.min(1200, 200 * Math.pow(2, retryIndex));
    const jitterMs = Math.floor(Math.random() * 120);
    await new Promise(resolve => setTimeout(resolve, baseMs + jitterMs));
  };

  const callAccount = async (account: ResolvedGnaniAccount): Promise<GnaniCompletionResult> => {
    let lastError: GnaniError | null = null;

    for (let retry = 0; retry <= maxRetries; retry++) {
      totalAttempts += 1;
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), config.timeoutMs);

      try {
        const response = await fetchFn(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${account.apiKey}`,
            ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
          cache: 'no-store',
        });

        const latencyMs = Math.max(0, Math.round(performance.now() - overallStartMs));
        const rawText = await response.text();

        if (!response.ok) {
          const classified = classifyHttpError(
            response.status,
            rawText,
            accounts.fallbackConfigured,
            keysToRedact
          );
          const providerRequestId = extractProviderRequestId(response.headers);

          logger.warn(
            {
              provider: 'gnani',
              model: config.model,
              accountLabel: account.label,
              httpStatus: response.status,
              errorCode: classified.code,
              latencyMs,
              attempts: totalAttempts,
              providerRequestId,
              requestId: input.requestId,
            },
            'Gnani API request failed'
          );

          lastError = new GnaniError(classified.code, classified.httpStatus, classified.message, {
            provider: 'gnani',
            baseUrl,
            model: config.model,
            accountLabel: account.label,
            failoverEnabled: accounts.failoverEnabled,
            fallbackConfigured: accounts.fallbackConfigured,
            attempts: totalAttempts,
            httpStatus: response.status,
            latencyMs,
            usage: null,
            providerRequestId,
          });

          if (classified.retrySameAccount && retry < maxRetries) {
            await waitBackoff(retry);
            continue;
          }
          throw lastError;
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new GnaniError(
            'INVALID_RESPONSE',
            502,
            'Gnani returned malformed JSON.',
            {
              provider: 'gnani',
              baseUrl,
              model: config.model,
              accountLabel: account.label,
              failoverEnabled: accounts.failoverEnabled,
              fallbackConfigured: accounts.fallbackConfigured,
              attempts: totalAttempts,
              httpStatus: response.status,
              latencyMs,
              usage: null,
              providerRequestId: extractProviderRequestId(response.headers),
            }
          );
        }

        const validated = gnaniCompletionResponseSchema.safeParse(parsedJson);
        if (!validated.success) {
          logger.warn({
            provider: 'gnani',
            model: config.model,
            accountLabel: account.label,
            httpStatus: response.status,
            responseShape: summarizeResponseShape(parsedJson),
            schemaIssuePaths: validated.error.issues.map(issue => issue.path.join('.')).slice(0, 12),
          }, 'Gnani response shape was not supported');
          throw new GnaniError(
            'INVALID_RESPONSE',
            502,
            'Gnani response did not match the expected chat completion format.',
            {
              provider: 'gnani',
              baseUrl,
              model: config.model,
              accountLabel: account.label,
              failoverEnabled: accounts.failoverEnabled,
              fallbackConfigured: accounts.fallbackConfigured,
              attempts: totalAttempts,
              httpStatus: response.status,
              latencyMs,
              usage: null,
              providerRequestId: extractProviderRequestId(response.headers),
            }
          );
        }

        const data = validated.data;
        const text = extractGeneratedText(data.choices[0].message.content);
        if (!text) {
          throw new GnaniError('INVALID_RESPONSE', 502, 'Gnani returned no generated text.', {
            provider: 'gnani', baseUrl, model: config.model, accountLabel: account.label,
            failoverEnabled: accounts.failoverEnabled, fallbackConfigured: accounts.fallbackConfigured,
            attempts: totalAttempts, httpStatus: response.status, latencyMs, usage: null,
            providerRequestId: extractProviderRequestId(response.headers, data.id),
          });
        }
        const usage = parseUsage(data.usage);
        const providerRequestId = extractProviderRequestId(response.headers, data.id);
        const diagnostics: GnaniDiagnostics = {
          provider: 'gnani',
          baseUrl,
          model: data.model || config.model,
          accountLabel: account.label,
          failoverEnabled: accounts.failoverEnabled,
          fallbackConfigured: accounts.fallbackConfigured,
          attempts: totalAttempts,
          httpStatus: response.status,
          latencyMs,
          usage,
          providerRequestId,
        };

        logger.info(
          {
            provider: 'gnani',
            model: diagnostics.model,
            accountLabel: account.label,
            httpStatus: response.status,
            latencyMs,
            attempts: totalAttempts,
            totalTokens: usage?.totalTokens ?? null,
            providerRequestId,
            requestId: input.requestId,
          },
          'Gnani API request succeeded'
        );

        return { text, diagnostics };
      } catch (err) {
        if (err instanceof GnaniError) {
          throw err;
        }
        const latencyMs = Math.max(0, Math.round(performance.now() - overallStartMs));
        const isAbort =
          err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));

        const code: GnaniError['code'] = isAbort ? 'TIMEOUT' : 'NETWORK_ERROR';
        const httpStatus = isAbort ? 504 : 503;
        const message = isAbort
          ? `Gnani request timed out after ${config.timeoutMs} ms.`
          : 'Unable to reach the Gnani API endpoint.';

        logger.warn(
          {
            provider: 'gnani',
            model: config.model,
            accountLabel: account.label,
            errorCode: code,
            latencyMs,
            attempts: totalAttempts,
            requestId: input.requestId,
          },
          'Gnani transport failure'
        );

        lastError = new GnaniError(code, httpStatus, message, {
          provider: 'gnani',
          baseUrl,
          model: config.model,
          accountLabel: account.label,
          failoverEnabled: accounts.failoverEnabled,
          fallbackConfigured: accounts.fallbackConfigured,
          attempts: totalAttempts,
          httpStatus: null,
          latencyMs,
          usage: null,
          providerRequestId: null,
        });

        if (!isAbort && retry < maxRetries) {
          await waitBackoff(retry);
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    throw (
      lastError ??
      new GnaniError('PROVIDER_ERROR', 502, 'Gnani request failed without a response.')
    );
  };

  try {
    return await callAccount(accounts.primary);
  } catch (err) {
    if (
      err instanceof GnaniError &&
      canFailoverToFallback(accounts, err.code) &&
      accounts.fallback
    ) {
      logger.warn(
        {
          provider: 'gnani',
          fromAccount: 'primary',
          toAccount: 'fallback',
          reason: err.code,
          requestId: input.requestId,
        },
        'Attempting Gnani fallback account'
      );
      return await callAccount(accounts.fallback);
    }
    throw err;
  }
}
