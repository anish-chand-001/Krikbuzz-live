import { generateGnaniCompletion, getGnaniConfigFromEnv } from '@/ai/gnani/client';
import { GnaniError } from '@/ai/gnani/types';
import { AiExecutionError } from '@/ai/core/ai.errors';
import type { AiGenerationRequest, TextGenerationProvider } from '@/ai/core/ai.types';

export class GnaniProvider implements TextGenerationProvider {
  readonly name = 'gnani';

  async generate(request: AiGenerationRequest) {
    try {
      const result = await generateGnaniCompletion({
        prompt: request.prompt,
        systemPrompt: request.systemPrompt,
        maxTokens: request.maxTokens,
        temperature: request.temperature,
        requestId: request.requestId,
        reasoningEffort: request.reasoningEffort,
        responseFormat: request.responseFormat,
      }, { config: { ...getGnaniConfigFromEnv(), timeoutMs: request.timeoutMs ?? getGnaniConfigFromEnv().timeoutMs, maxRetries: 0 } });
      return {
        text: result.text,
        provider: result.diagnostics.provider,
        model: result.diagnostics.model,
        accountLabel: result.diagnostics.accountLabel,
        latencyMs: result.diagnostics.latencyMs,
        providerRequestId: result.diagnostics.providerRequestId,
        usage: result.diagnostics.usage,
      };
    } catch (error) {
      if (!(error instanceof GnaniError)) {
        throw new AiExecutionError('unavailable', 'AI provider request failed.', true);
      }
      const categories = {
        NOT_CONFIGURED: 'not_configured',
        AUTH_ERROR: 'authentication',
        CREDIT_EXHAUSTED: 'quota',
        RATE_LIMITED: 'rate_limited',
        TIMEOUT: 'timeout',
        PROVIDER_ERROR: 'unavailable',
        INVALID_RESPONSE: 'invalid_output',
        NETWORK_ERROR: 'unavailable',
        BAD_REQUEST: 'provider_error',
      } as const;
      const retryable = ['TIMEOUT', 'PROVIDER_ERROR', 'NETWORK_ERROR', 'RATE_LIMITED', 'CREDIT_EXHAUSTED'].includes(error.code);
      throw new AiExecutionError(categories[error.code], error.message, retryable);
    }
  }
}
