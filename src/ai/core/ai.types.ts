export type AiTaskKind = 'commentary' | 'ask' | 'moderation' | 'evaluation';

export interface AiUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

export interface AiGenerationRequest {
  systemPrompt: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  requestId: string;
  timeoutMs?: number;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  responseFormat?: 'text' | 'json_object';
}

export interface AiGenerationResult {
  text: string;
  provider: string;
  model: string;
  accountLabel: string;
  latencyMs: number;
  providerRequestId: string | null;
  usage: AiUsage | null;
}

export interface TextGenerationProvider {
  readonly name: string;
  generate(request: AiGenerationRequest): Promise<AiGenerationResult>;
}
