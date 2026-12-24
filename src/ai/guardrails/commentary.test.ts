import { describe, expect, it } from 'vitest';
import { validateCommentaryGrounding } from './commentary';
import type { CommentaryMatchContext } from '@/ai/context/match-context.service';
import type { CommentaryOutput } from '@/ai/agents/commentary/schema';

const context: CommentaryMatchContext = {
  match: { id: 'demo', name: 'Demo Match', format: 't20', status: 'live', cycleNumber: 1 },
  event: { deliveryId: 'd1', sequence: 10, over: 3, deliveryNumber: 6, legalBallInOver: 6,
    batter: 'Asha Rao', nonStriker: 'Ravi Sen', bowler: 'Mina Das', batterRuns: 4, totalRuns: 4,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0 }, legal: true, wicket: null },
  innings: { number: 1, status: 'in_progress', phase: 'early', score: 40, wickets: 1, legalBalls: 18, overs: '3.0', runRate: 13.33,
    target: null, runsRequired: null, ballsRemaining: null, requiredRunRate: null },
  batter: { runs: 20, balls: 12, fours: 2, sixes: 1, strikeRate: 166.67 },
  bowler: { wickets: 1, runsConceded: 21, legalBalls: 18, economy: 7 },
  recent: [],
  batch: { startSequence: 12, endSequence: 12, deliveryCount: 1, trigger: 'normal', deliveries: [] },
  partnership: { runs: 20, deliveries: 15, startAfterDelivery: 2 }, previousCommentary: [],
};
const output = (commentary: string, category: CommentaryOutput['category'] = 'boundary'): CommentaryOutput => ({
  commentary, headline: 'Boundary found', skip: false, category, tone: 'excited', importance: 'normal', language: 'en', highlights: [],
});

describe('commentary grounding', () => {
  it('accepts a supported boundary and rejects contradictory outcome claims', () => {
    expect(validateCommentaryGrounding(output('Asha Rao finds the boundary for four.'), context)).toBe(true);
    expect(validateCommentaryGrounding(output('Asha Rao clears the rope for six.', 'six'), context)).toBe(false);
    expect(validateCommentaryGrounding(output('Mina Das has a wicket.', 'wicket'), context)).toBe(false);
  });

  it('rejects names absent from the source event context', () => {
    expect(validateCommentaryGrounding(output('Virat Kohli finds the boundary for four.'), context)).toBe(false);
  });

  it('allows ordinary sentence starts while keeping multi-word player names grounded', () => {
    expect(validateCommentaryGrounding(output('A boundary shifts the momentum. The bowling side needs a response.'), context)).toBe(true);
    expect(validateCommentaryGrounding(output('A boundary shifts the momentum. Virat Kohli changes the match.'), context)).toBe(false);
  });
});
