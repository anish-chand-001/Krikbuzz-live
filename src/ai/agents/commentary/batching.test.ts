import { describe, expect, it } from 'vitest';
import { detectCommentaryTrigger, planCommentaryBatches, type CommentaryDeliveryFact } from './batching';

const fact = (sequence: number, overrides: Partial<CommentaryDeliveryFact> = {}): CommentaryDeliveryFact => ({
  sequence, deliveryOrder: sequence, batterId: 'batter-a', bowlerId: 'bowler-a', runsBatter: 0,
  totalRuns: 0, isLegal: true, overNumber: Math.ceil(sequence / 6), wicket: null, ...overrides,
});
const state = { format: 't20', matchStatus: 'live', inningsStatus: 'in_progress', targetRuns: null, maxBalls: 120 };

describe('commentary batch ownership', () => {
  it('waits below the threshold and groups four deliveries once', () => {
    expect(planCommentaryBatches([1, 2, 3].map(sequence => ({ sequence, trigger: null })), 4)).toEqual([]);
    expect(planCommentaryBatches([5, 6, 7, 8].map(sequence => ({ sequence, trigger: null })), 4)).toEqual([
      { startSequence: 5, endSequence: 8, deliveryCount: 4, trigger: 'normal' },
    ]);
  });

  it('counts wides and no-balls as deliveries while retaining non-contiguous match sequence ranges', () => {
    const pending = [9, 10, 12, 13].map(sequence => ({ sequence, trigger: null }));
    expect(planCommentaryBatches(pending, 4)[0]).toMatchObject({ startSequence: 9, endSequence: 13, deliveryCount: 4 });
  });

  it('closes the pending prefix immediately at a wicket without replaying it', () => {
    const planned = planCommentaryBatches([
      { sequence: 20, trigger: null }, { sequence: 21, trigger: null }, { sequence: 22, trigger: null },
      { sequence: 23, trigger: 'wicket' }, { sequence: 24, trigger: null },
    ], 4);
    expect(planned).toEqual([
      { startSequence: 20, endSequence: 23, deliveryCount: 4, trigger: 'wicket' },
    ]);
    expect(planned[0].endSequence).toBeLessThan(24);
  });

  it('keeps a distant priority event after complete normal ranges', () => {
    expect(planCommentaryBatches([
      { sequence: 1, trigger: null }, { sequence: 2, trigger: null }, { sequence: 3, trigger: null },
      { sequence: 4, trigger: null }, { sequence: 5, trigger: 'wicket' },
    ], 4)).toEqual([
      { startSequence: 1, endSequence: 4, deliveryCount: 4, trigger: 'normal' },
      { startSequence: 5, endSequence: 5, deliveryCount: 1, trigger: 'wicket' },
    ]);
  });

  it('retains a sub-threshold tail so the next delivery completes that batch', () => {
    expect(planCommentaryBatches([1, 2, 3, 4, 5].map(sequence => ({ sequence, trigger: null })), 4))
      .toEqual([{ startSequence: 1, endSequence: 4, deliveryCount: 4, trigger: 'normal' }]);
  });
});

describe('persisted cricket priority triggers', () => {
  it('detects a wicket and a bowler hat-trick without guessing', () => {
    const rows = [
      fact(1, { wicket: { bowlerCredited: true } }),
      fact(2, { wicket: { bowlerCredited: true } }),
      fact(3, { wicket: { bowlerCredited: true } }),
    ];
    expect(detectCommentaryTrigger(rows, 0, state)).toBe('wicket');
    expect(detectCommentaryTrigger(rows, 2, state)).toBe('hat_trick');
  });

  it('detects a hat-trick opportunity and a three-six streak once', () => {
    const wicketRun = [fact(1, { wicket: { bowlerCredited: true } }), fact(2, { wicket: { bowlerCredited: true } }), fact(3)];
    expect(detectCommentaryTrigger(wicketRun, 2, state)).toBe('hat_trick_opportunity');
    const sixes = [fact(1, { runsBatter: 6 }), fact(2, { runsBatter: 6 }), fact(3, { runsBatter: 6 }), fact(4, { runsBatter: 6 })];
    expect(detectCommentaryTrigger(sixes, 2, state)).toBe('six_streak');
    expect(detectCommentaryTrigger(sixes, 3, state)).toBeNull();
  });

  it('detects batter and bowler milestones from persisted figures', () => {
    const batter = [fact(1, { runsBatter: 49 }), fact(2, { runsBatter: 1 })];
    expect(detectCommentaryTrigger(batter, 1, state)).toBe('batter_milestone');
    const bowler = [
      fact(1, { wicket: { bowlerCredited: true } }),
      fact(2, { wicket: { bowlerCredited: true } }),
      fact(3, { bowlerId: 'bowler-b' }),
      fact(4, { wicket: { bowlerCredited: true } }),
      fact(5, { bowlerId: 'bowler-b' }),
      fact(6, { wicket: { bowlerCredited: true } }),
      fact(7),
      fact(8, { wicket: { bowlerCredited: true } }),
    ];
    expect(detectCommentaryTrigger(bowler, 7, state)).toBe('bowler_milestone');
  });

  it('detects final-over pressure and completed match state', () => {
    const finalOver = [fact(1, { deliveryOrder: 115, overNumber: 20 })];
    expect(detectCommentaryTrigger(finalOver, 0, { ...state, targetRuns: 90 })).toBe('final_over_pressure');
    expect(detectCommentaryTrigger([fact(2)], 0, { ...state, matchStatus: 'completed' })).toBe('match_complete');
  });
});
