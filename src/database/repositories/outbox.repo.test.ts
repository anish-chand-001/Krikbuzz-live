import { describe, it, expect, vi } from 'vitest';
import {
  computeBackoffMs,
  runOutboxDispatchCycle,
  type ClaimedOutboxRecord,
} from './outbox.repo';

const SAMPLE_RECORD: ClaimedOutboxRecord = {
  outboxId: 'o1',
  eventId: 'e1',
  matchId: 'm1',
  cycleId: 'c1',
  sequence: 106,
  eventType: 'delivery.recorded',
  payload: { seq: 106 },
  attemptCount: 1,
  maxAttempts: 3,
};

describe('outbox.repo retry & dispatch lifecycle', () => {
  it('computes bounded exponential backoff with jitter', () => {
    expect(computeBackoffMs(1, { baseMs: 500, maxMs: 30_000, random: () => 0.5 })).toBe(500);
    expect(computeBackoffMs(2, { baseMs: 500, maxMs: 30_000, random: () => 0.5 })).toBe(1000);
    expect(computeBackoffMs(4, { baseMs: 500, maxMs: 30_000, random: () => 0.5 })).toBe(4000);
    expect(computeBackoffMs(20, { baseMs: 500, maxMs: 30_000, random: () => 0.5 })).toBe(30_000);
    // Lower jitter bound clamps to baseMs
    expect(computeBackoffMs(1, { baseMs: 500, maxMs: 30_000, random: () => 0 })).toBe(500);
  });

  it('publishes outside the claim transaction and marks published on success', async () => {
    const order: string[] = [];
    const summary = await runOutboxDispatchCycle({
      workerId: 'w1',
      claim: async () => {
        order.push('claim');
        return [SAMPLE_RECORD];
      },
      publish: async rec => {
        order.push(`publish:${rec.sequence}`);
      },
      onPublished: async () => {
        order.push('ack');
        return true;
      },
      onFailed: async () => {
        order.push('fail');
        return 'pending';
      },
    });

    expect(order).toEqual(['claim', 'publish:106', 'ack']);
    expect(summary).toEqual({ claimed: 1, published: 1, retried: 0, deadLettered: 0 });
  });

  it('schedules retry on transient error and dead-letters when maxAttempts reached', async () => {
    const retrySummary = await runOutboxDispatchCycle({
      workerId: 'w1',
      claim: async () => [SAMPLE_RECORD],
      publish: async () => {
        throw new Error('network timeout');
      },
      onPublished: async () => true,
      onFailed: async p => (p.attemptCount >= p.maxAttempts ? 'dead_letter' : 'pending'),
    });
    expect(retrySummary).toEqual({ claimed: 1, published: 0, retried: 1, deadLettered: 0 });

    const deadSummary = await runOutboxDispatchCycle({
      workerId: 'w1',
      claim: async () => [{ ...SAMPLE_RECORD, attemptCount: 3, maxAttempts: 3 }],
      publish: async () => {
        throw new Error('permanent failure');
      },
      onPublished: async () => true,
      onFailed: async p => (p.attemptCount >= p.maxAttempts ? 'dead_letter' : 'pending'),
    });
    expect(deadSummary).toEqual({ claimed: 1, published: 0, retried: 0, deadLettered: 1 });
  });

  it('tolerates lease loss without throwing when another worker completes first', async () => {
    const onFailed = vi.fn(async () => 'lease_lost' as const);
    const summary = await runOutboxDispatchCycle({
      workerId: 'stale-w',
      claim: async () => [SAMPLE_RECORD],
      publish: async () => {
        throw new Error('late failure');
      },
      onPublished: async () => false,
      onFailed,
    });
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({ claimed: 1, published: 0, retried: 0, deadLettered: 0 });
  });
});
