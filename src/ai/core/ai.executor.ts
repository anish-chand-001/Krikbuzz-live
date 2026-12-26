import { AiExecutionError } from './ai.errors';
import type { AiGenerationRequest, AiGenerationResult, TextGenerationProvider } from './ai.types';

export interface AiExecutorOptions {
  provider: TextGenerationProvider;
  timeoutMs?: number;
  maxConcurrent?: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
}

/**
 * Lightweight per-instance circuit breaker protecting live match latency
 * when an external AI provider experiences sustained outages.
 */
export class AiCircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    private readonly failureThreshold = 5,
    private readonly cooldownMs = 30_000,
    private readonly now: () => number = Date.now
  ) {}

  public isOpen(): boolean {
    if (this.openedAt === null) return false;
    if (this.now() - this.openedAt >= this.cooldownMs) {
      // Half-open: allow next probe request through
      this.openedAt = null;
      return false;
    }
    return true;
  }

  public recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  public recordFailure(isInfraFailure: boolean): void {
    if (!isInfraFailure) return;
    this.failures += 1;
    if (this.failures >= this.failureThreshold) {
      this.openedAt = this.now();
    }
  }

  public getState(): 'closed' | 'open' {
    return this.isOpen() ? 'open' : 'closed';
  }
}

/** Provider-neutral timeout, concurrency, and circuit-breaker boundary for server-side AI calls. */
export class AiExecutor {
  private active = 0;
  private readonly timeoutMs: number;
  private readonly maxConcurrent: number;
  private readonly breaker: AiCircuitBreaker;

  constructor(private readonly options: AiExecutorOptions) {
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.maxConcurrent = options.maxConcurrent ?? 4;
    this.breaker = new AiCircuitBreaker(
      options.circuitFailureThreshold ?? 5,
      options.circuitCooldownMs ?? 30_000
    );
  }

  public getCircuitState(): 'closed' | 'open' {
    return this.breaker.getState();
  }

  async execute(request: AiGenerationRequest): Promise<AiGenerationResult> {
    if (this.breaker.isOpen()) {
      throw new AiExecutionError(
        'provider_error',
        'AI provider circuit breaker is temporarily open.',
        true
      );
    }
    if (this.active >= this.maxConcurrent) {
      throw new AiExecutionError('rate_limited', 'AI execution capacity is full.', true);
    }
    this.active += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.options.provider.generate({ ...request, timeoutMs: Math.max(1, this.timeoutMs - 100) }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new AiExecutionError('timeout', 'AI generation timed out.', true)),
            this.timeoutMs
          );
        }),
      ]);
      this.breaker.recordSuccess();
      return result;
    } catch (err) {
      const infraFailure =
        err instanceof AiExecutionError
          ? err.category === 'timeout' || err.category === 'provider_error' || err.category === 'unavailable'
          : true;
      this.breaker.recordFailure(infraFailure);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      this.active -= 1;
    }
  }
}
