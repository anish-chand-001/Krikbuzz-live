import { describe, it, expect, vi } from 'vitest';
import { generateGnaniCompletion } from './client';
import { getSafeAccountStatus, isConfiguredApiKey } from './account-manager';
import { GnaniError, type GnaniRuntimeConfig } from './types';

const BASE_CONFIG: GnaniRuntimeConfig = {
  baseUrl: 'https://api.vachana.ai/v1',
  model: 'evon-v3.5',
  primaryApiKey: 'test-primary-secret-key-123456',
  fallbackApiKey: '',
  failoverEnabled: true,
  timeoutMs: 2000,
  maxRetries: 1,
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Gnani account manager (mocked)', () => {
  it('treats blank and template placeholder keys as unconfigured', () => {
    expect(isConfiguredApiKey(undefined)).toBe(false);
    expect(isConfiguredApiKey('')).toBe(false);
    expect(isConfiguredApiKey('   ')).toBe(false);
    expect(isConfiguredApiKey('<your-key>')).toBe(false);
    expect(isConfiguredApiKey('YOUR_FALLBACK_KEY')).toBe(false);
    expect(isConfiguredApiKey('REPLACE_WITH_KEY')).toBe(false);
    expect(isConfiguredApiKey('PLACEHOLDER')).toBe(false);
    expect(isConfiguredApiKey('real-key-abc-123')).toBe(true);
  });

  it('reports safe non-secret account status', () => {
    const status = getSafeAccountStatus({
      ...BASE_CONFIG,
      fallbackApiKey: 'YOUR_SECOND_KEY',
    });
    expect(status).toEqual({
      provider: 'gnani',
      baseUrl: 'https://api.vachana.ai/v1',
      model: 'evon-v3.5',
      primaryConfigured: true,
      fallbackConfigured: false,
      failoverEnabled: true,
    });
    expect(JSON.stringify(status)).not.toContain('test-primary-secret-key-123456');
  });
});

describe('generateGnaniCompletion (mocked — zero real credits used)', () => {
  it('returns parsed response, latency, usage, and request id on success', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          id: 'chatcmpl-gnani-001',
          model: 'evon-v3.5',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Run rate is runs scored per over.' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 24, completion_tokens: 48, total_tokens: 72 },
        },
        200,
        { 'x-request-id': 'req-abc-123' }
      )
    );

    const result = await generateGnaniCompletion(
      { prompt: 'Explain run rate', requestId: 'local-req-1' },
      { config: BASE_CONFIG, fetchImpl: fetchMock }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.vachana.ai/v1/chat/completions');
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-primary-secret-key-123456'
    );
    expect(result.text).toBe('Run rate is runs scored per over.');
    expect(result.diagnostics.provider).toBe('gnani');
    expect(result.diagnostics.model).toBe('evon-v3.5');
    expect(result.diagnostics.accountLabel).toBe('primary');
    expect(result.diagnostics.fallbackConfigured).toBe(false);
    expect(result.diagnostics.httpStatus).toBe(200);
    expect(result.diagnostics.attempts).toBe(1);
    expect(result.diagnostics.usage).toEqual({
      promptTokens: 24,
      completionTokens: 48,
      totalTokens: 72,
    });
    expect(result.diagnostics.providerRequestId).toBe('req-abc-123');
    expect(result.diagnostics.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('succeeds cleanly when provider omits token usage and request ID header', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        choices: [{ message: { content: 'No usage field returned.' } }],
      })
    );

    const result = await generateGnaniCompletion(
      { prompt: 'Hello cricket' },
      { config: BASE_CONFIG, fetchImpl: fetchMock }
    );

    expect(result.text).toBe('No usage field returned.');
    expect(result.diagnostics.usage).toBeNull();
    expect(result.diagnostics.providerRequestId).toBeNull();
  });

  it('extracts generated text from OpenAI-compatible content-part arrays without modifying it', async () => {
    const exactGenerated = '{"commentary":"Asha Rao takes one.","category":"runs"}';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({
      id: 'array-content-response',
      choices: [{ message: { role: 'assistant', content: [{ type: 'text', text: exactGenerated }] } }],
    }));
    const result = await generateGnaniCompletion({ prompt: 'Return JSON' }, { config: BASE_CONFIG, fetchImpl: fetchMock });
    expect(result.text).toBe(exactGenerated);
  });

  it('passes supported JSON and low-latency reasoning settings through the shared client', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({
      choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }],
    }));
    await generateGnaniCompletion({ prompt: 'Return JSON', responseFormat: 'json_object', reasoningEffort: 'none' }, {
      config: BASE_CONFIG, fetchImpl: fetchMock,
    });
    const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(payload.response_format).toEqual({ type: 'json_object' });
    expect(payload.reasoning_effort).toBe('none');
  });

  it('classifies null message content as no generated text, not a malformed response envelope', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({
      choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null, reasoning: 'not logged' } }],
      usage: { completion_tokens: 512 },
    }));
    await expect(generateGnaniCompletion({ prompt: 'Test' }, { config: BASE_CONFIG, fetchImpl: fetchMock }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', message: 'Gnani returned no generated text.' });
  });

  it('throws NOT_CONFIGURED without calling fetch when primary key is missing', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(
      generateGnaniCompletion(
        { prompt: 'Test' },
        { config: { ...BASE_CONFIG, primaryApiKey: '' }, fetchImpl: fetchMock }
      )
    ).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
      status: 503,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws AUTH_ERROR on 401 and never retries or calls fallback even if configured', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        { error: { message: 'Invalid Bearer test-primary-secret-key-123456' } },
        401
      )
    );

    try {
      await generateGnaniCompletion(
        { prompt: 'Test auth' },
        {
          config: { ...BASE_CONFIG, fallbackApiKey: 'real-fallback-key-987654' },
          fetchImpl: fetchMock,
        }
      );
      expect.unreachable('Expected AUTH_ERROR');
    } catch (err) {
      expect(err).toBeInstanceOf(GnaniError);
      const ge = err as GnaniError;
      expect(ge.code).toBe('AUTH_ERROR');
      expect(ge.status).toBe(401);
      expect(ge.message).not.toContain('test-primary-secret-key-123456');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('reports credit exhaustion cleanly without calling empty or placeholder fallback', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({ error: { message: 'insufficient_quota: credits exhausted' } }, 402)
    );

    try {
      await generateGnaniCompletion(
        { prompt: 'Test credit exhaustion' },
        { config: { ...BASE_CONFIG, fallbackApiKey: 'YOUR_SECOND_KEY' }, fetchImpl: fetchMock }
      );
      expect.unreachable('Expected CREDIT_EXHAUSTED');
    } catch (err) {
      const ge = err as GnaniError;
      expect(ge.code).toBe('CREDIT_EXHAUSTED');
      expect(ge.status).toBe(402);
      expect(ge.message).toMatch(/no fallback account is configured/i);
      expect(ge.diagnostics.fallbackConfigured).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('fails over to fallback only when configured and primary credits are exhausted', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: 'insufficient_credits' } }, 402)
      )
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [{ message: { content: 'Served by fallback.' } }],
        })
      );

    const result = await generateGnaniCompletion(
      { prompt: 'Test future failover' },
      {
        config: { ...BASE_CONFIG, fallbackApiKey: 'real-fallback-key-987654' },
        fetchImpl: fetchMock,
      }
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.text).toBe('Served by fallback.');
    expect(result.diagnostics.accountLabel).toBe('fallback');
    expect(result.diagnostics.fallbackConfigured).toBe(true);
    expect(result.diagnostics.attempts).toBe(2);
  });

  it('classifies 429 rate limiting cleanly without retrying empty fallback', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'Rate limit exceeded' } }, 429));

    await expect(
      generateGnaniCompletion({ prompt: 'Rate test' }, { config: BASE_CONFIG, fetchImpl: fetchMock })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('handles AbortError timeouts cleanly', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(abortErr);

    await expect(
      generateGnaniCompletion({ prompt: 'Timeout test' }, { config: BASE_CONFIG, fetchImpl: fetchMock })
    ).rejects.toMatchObject({ code: 'TIMEOUT', status: 504 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries once on transient 503 outage then fails safely if still unavailable', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: 'down' }, 503))
      .mockResolvedValueOnce(jsonResponse({ error: 'still down' }, 503));

    await expect(
      generateGnaniCompletion({ prompt: 'Outage test' }, { config: BASE_CONFIG, fetchImpl: fetchMock })
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed JSON and invalid response schemas safely', async () => {
    const fetchBadJson = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('not-json{{{', { status: 200 }));
    await expect(
      generateGnaniCompletion({ prompt: 'Bad json' }, { config: BASE_CONFIG, fetchImpl: fetchBadJson })
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 502 });

    const fetchBadShape = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ choices: [] }, 200));
    await expect(
      generateGnaniCompletion(
        { prompt: 'Bad shape' },
        { config: BASE_CONFIG, fetchImpl: fetchBadShape }
      )
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 502 });
  });
});
