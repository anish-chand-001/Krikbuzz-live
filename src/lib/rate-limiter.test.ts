import { describe, it, expect } from 'vitest';
import { consume, getLimit } from './rate-limiter';

describe('Rate limiter (src/lib/rate-limiter.ts)', () => {
  it('blocks requests once the quota is exceeded (RateLimiterRes regression test)', async () => {
    const userId = `test-user-${Date.now()}-${Math.random()}`;

    // Chat limit is 5 messages per 10 seconds
    for (let i = 0; i < 5; i++) {
      const res = await consume('chat', userId);
      expect(res.isLimited).toBe(false);
    }

    const sixth = await consume('chat', userId);
    expect(sixth.isLimited).toBe(true);
    expect(sixth.remaining).toBe(0);
    expect(sixth.retryAfter).toBeGreaterThanOrEqual(1);

    const status = await getLimit('chat', userId);
    expect(status.isLimited).toBe(true);
  });
});
