import { describe, expect, it } from 'vitest';
import type { CommentaryMatchContext } from '@/ai/context/match-context.service';
import { generateGroundedCommentary } from './agent';

const context: CommentaryMatchContext = {
  match: { id: 'demo', name: 'Demo Match', format: 't20', status: 'live', cycleNumber: 1 },
  event: { deliveryId: 'delivery-1', sequence: 12, over: 2, deliveryNumber: 3, legalBallInOver: 3,
    batter: 'Asha Rao', nonStriker: 'Ravi Sen', bowler: 'Mina Das', batterRuns: 1, totalRuns: 1,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0 }, legal: true, wicket: null },
  innings: { number: 1, status: 'in_progress', phase: 'early', score: 22, wickets: 0, legalBalls: 15, overs: '2.3',
    runRate: 8.8, target: null, runsRequired: null, ballsRemaining: null, requiredRunRate: null },
  batter: { runs: 10, balls: 8, fours: 1, sixes: 0, strikeRate: 125 },
  bowler: { wickets: 0, runsConceded: 10, legalBalls: 9, economy: 6.67 }, recent: [],
  batch: { startSequence: 12, endSequence: 12, deliveryCount: 1, trigger: 'normal', deliveries: [] },
  partnership: { runs: 22, deliveries: 15, startAfterDelivery: 0 }, previousCommentary: [],
};
const result = (text: string) => ({ text, provider: 'gnani', model: 'evon-v3.5', accountLabel: 'primary', latencyMs: 20, providerRequestId: 'test-id', usage: { promptTokens: 50, completionTokens: 10, totalTokens: 60 } });

describe('commentary agent', () => {
  it('returns schema-validated, event-grounded provider output', async () => {
    const generated = await generateGroundedCommentary(context, 'test-request', async request => {
      expect(request.requestId).toBe('test-request');
      return result(JSON.stringify({ commentary: 'Asha Rao nudges a single.', category: 'runs', tone: 'neutral', importance: 'normal' }));
    });
    expect(generated.output.commentary).toBe('Asha Rao nudges a single.');
    expect(generated.generation.usage?.totalTokens).toBe(60);
  });

  it('rejects malformed and contradictory provider output', async () => {
    await expect(generateGroundedCommentary(context, 'bad-json', async () => result('not json'))).rejects.toMatchObject({ category: 'invalid_output' });
    await expect(generateGroundedCommentary(context, 'bad-fact', async () => result(JSON.stringify({
      commentary: 'Asha Rao clears the rope for six.', category: 'six', tone: 'excited', importance: 'high',
    })))).rejects.toMatchObject({ category: 'invalid_output' });
  });

  it('normalizes model vocabulary to enums and derives the category from the committed event', async () => {
    const output = await generateGroundedCommentary(context, 'category-normalization', async () => result(JSON.stringify({
      commentary: 'Asha Rao nudges a single.', category: 'live', tone: 'exciting', importance: 'medium',
    })));
    expect(output.output).toMatchObject({ category: 'runs', tone: 'excited', importance: 'normal' });
  });
});
