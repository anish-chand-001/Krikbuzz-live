export type AiErrorCategory =
  | 'not_configured'
  | 'authentication'
  | 'quota'
  | 'rate_limited'
  | 'timeout'
  | 'unavailable'
  | 'invalid_output'
  | 'provider_error';

export class AiExecutionError extends Error {
  constructor(
    public readonly category: AiErrorCategory,
    message: string,
    public readonly retryable: boolean
  ) {
    super(message);
    this.name = 'AiExecutionError';
  }
}
