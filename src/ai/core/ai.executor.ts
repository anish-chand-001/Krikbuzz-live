import { AiExecutionError } from './ai.errors';
import type { AiGenerationRequest, AiGenerationResult, TextGenerationProvider } from './ai.types';

export interface AiExecutorOptions {
  provider: TextGenerationProvider;
  timeoutMs?: number;
  maxConcurrent?: number;
}

/** Provider-neutral timeout and concurrency boundary for server-side AI calls. */
export class AiExecutor {
  private active = 0;
  private readonly timeoutMs: number;
  private readonly maxConcurrent: number;

  constructor(private readonly options: AiExecutorOptions) {
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.maxConcurrent = options.maxConcurrent ?? 4;
  }

  async execute(request: AiGenerationRequest): Promise<AiGenerationResult> {
    if (this.active >= this.maxConcurrent) {
      throw new AiExecutionError('rate_limited', 'AI execution capacity is full.', true);
    }
    this.active += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.options.provider.generate({ ...request, timeoutMs: Math.max(1, this.timeoutMs - 100) }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new AiExecutionError('timeout', 'AI generation timed out.', true)),
            this.timeoutMs
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      this.active -= 1;
    }
  }
}
