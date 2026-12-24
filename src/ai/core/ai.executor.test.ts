import { describe, expect, it } from 'vitest';
import { AiExecutor } from './ai.executor';
import { AiExecutionError } from './ai.errors';
import type { TextGenerationProvider } from './ai.types';

const request = { systemPrompt: 'system', prompt: '{}', requestId: 'test' };

describe('AI executor', () => {
  it('returns provider results and applies request timeout', async () => {
    const provider: TextGenerationProvider = { name: 'test', generate: async () => ({ text: 'ok', provider: 'test', model: 'm', accountLabel: 'primary', latencyMs: 1, providerRequestId: null, usage: null }) };
    expect((await new AiExecutor({ provider }).execute(request)).text).toBe('ok');
    const slow: TextGenerationProvider = { name: 'slow', generate: () => new Promise(() => undefined) };
    await expect(new AiExecutor({ provider: slow, timeoutMs: 2 }).execute(request)).rejects.toMatchObject({ category: 'timeout' });
  });
});
