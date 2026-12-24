/**
 * Centralized server-only types and sanitized error definitions for Gnani Evon.
 * API keys MUST NEVER appear in any error message, diagnostic payload, or log entry.
 */

export type GnaniAccountLabel = 'primary' | 'fallback';

export type GnaniErrorCode =
  | 'NOT_CONFIGURED'
  | 'AUTH_ERROR'
  | 'CREDIT_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'PROVIDER_ERROR'
  | 'INVALID_RESPONSE'
  | 'NETWORK_ERROR'
  | 'BAD_REQUEST';

export interface GnaniUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

export interface GnaniDiagnostics {
  provider: 'gnani';
  baseUrl: string;
  model: string;
  accountLabel: GnaniAccountLabel;
  failoverEnabled: boolean;
  fallbackConfigured: boolean;
  attempts: number;
  httpStatus: number | null;
  latencyMs: number;
  usage: GnaniUsage | null;
  providerRequestId: string | null;
}

export interface GnaniChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GnaniCompletionRequest {
  prompt: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
  requestId?: string;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  responseFormat?: 'text' | 'json_object';
}

export interface GnaniCompletionResult {
  text: string;
  diagnostics: GnaniDiagnostics;
}

export interface GnaniRuntimeConfig {
  baseUrl: string;
  model: string;
  primaryApiKey?: string;
  fallbackApiKey?: string;
  failoverEnabled: boolean;
  timeoutMs: number;
  maxRetries?: number;
}

export class GnaniError extends Error {
  public readonly code: GnaniErrorCode;
  public readonly status: number;
  public readonly diagnostics: Partial<GnaniDiagnostics>;

  constructor(
    code: GnaniErrorCode,
    status: number,
    message: string,
    diagnostics: Partial<GnaniDiagnostics> = {}
  ) {
    super(message);
    this.name = 'GnaniError';
    this.code = code;
    this.status = status;
    this.diagnostics = diagnostics;
  }
}
