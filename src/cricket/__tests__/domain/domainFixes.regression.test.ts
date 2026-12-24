import { describe, it, expect } from 'vitest';
import { createDelivery } from '../../domain/Delivery';
import { isBowlerCreditedWicket, isValidWicketOnFreeHit } from '../../domain/Wicket';
import { calculateBowlingStats } from '../../domain/PlayerStats';
import { determineWinner } from '../../domain/Target';
import { isInningsComplete } from '../../engine/scoringEngine';
import { createInningsState } from '../../domain/Innings';
import { TEST_FORMAT, T10_FORMAT } from '../../domain/FormatConfig';
import { getValidWicketTypes, validateT20Delivery } from '../../rules/T20Rules';

describe('Phase 3 Cricket Domain Regression Fixes', () => {
  it('Wicket.ts: enforces accurate free-hit dismissals and bowler credit', () => {
    expect(isValidWicketOnFreeHit({ kind: 'run_out', batterId: 'b1', bowlerId: 'bw1' })).toBe(true);
    expect(isValidWicketOnFreeHit({ kind: 'obstructing_the_field', batterId: 'b1', bowlerId: 'bw1' })).toBe(true);
    expect(isValidWicketOnFreeHit({ kind: 'bowled', batterId: 'b1', bowlerId: 'bw1' })).toBe(false);
    expect(isValidWicketOnFreeHit({ kind: 'caught_keeper', batterId: 'b1', bowlerId: 'bw1' })).toBe(false);
    expect(isValidWicketOnFreeHit({ kind: 'hit_wicket', batterId: 'b1', bowlerId: 'bw1' })).toBe(false);

    expect(isBowlerCreditedWicket({ kind: 'run_out', batterId: 'b1', bowlerId: 'bw1' })).toBe(false);
    expect(isBowlerCreditedWicket({ kind: 'bowled', batterId: 'b1', bowlerId: 'bw1' })).toBe(true);
    expect(isBowlerCreditedWicket({ kind: 'caught', batterId: 'b1', bowlerId: 'bw1' })).toBe(true);
  });

  it('PlayerStats.ts: charges only bowlerConcededRuns and excludes run_out wickets', () => {
    const legByeRunOut = createDelivery({
      id: 'd1',
      matchId: 'm1',
      inningsId: 'i1',
      cycleNumber: 1,
      streamEpoch: 1,
      innings: 1,
      seq: 1,
      over: 1,
      position: 1,
      legalBallInOver: 1,
      batterId: 'b1',
      nonStrikerId: 'b2',
      bowlerId: 'bw1',
      batterRuns: 0,
      extras: { leg_byes: 2 },
      totalRuns: 2,
      bowlerConcededRuns: 0,
      legal: true,
      isFreeHit: false,
      wicket: { kind: 'run_out', batterId: 'b2', bowlerId: 'bw1' },
      occurredAt: '2026-12-23T00:00:00Z',
    });

    const stats = calculateBowlingStats(legByeRunOut, null);
    expect(stats.runs).toBe(0);
    expect(stats.wickets).toBe(0);
    expect(stats.extrasConceded).toBe(0);
    expect(stats.economy).toBe(0);
  });

  it('Target.ts: reports chasing victory by wickets and defending victory by runs', () => {
    const chaseWin = determineWinner(150, 151, 4, 6);
    expect(chaseWin.resultType).toBe('wickets');
    expect(chaseWin.margin).toBe(6);

    const defendWin = determineWinner(150, 140, 10, 0);
    expect(defendWin.resultType).toBe('runs');
    expect(defendWin.margin).toBe(10);
  });

  it('scoringEngine.ts: respects FormatConfig limits for T10 and Test cricket', () => {
    const t10 = { ...createInningsState(1, 't1', 't2', 'b1', 'b2'), balls: 60, status: 'in_progress' as const };
    expect(isInningsComplete(t10, T10_FORMAT)).toBe(true);

    const test = { ...createInningsState(1, 't1', 't2', 'b1', 'b2'), balls: 600, wickets: 5, status: 'in_progress' as const };
    expect(isInningsComplete(test, TEST_FORMAT)).toBe(false);
  });

  it('T20Rules.ts: does not double-count batterRuns against bowlerConcededRuns and checks isFreeHit', () => {
    const four = createDelivery({
      id: 'd2',
      matchId: 'm1',
      inningsId: 'i1',
      cycleNumber: 1,
      streamEpoch: 1,
      innings: 1,
      seq: 2,
      over: 1,
      position: 2,
      legalBallInOver: 2,
      batterId: 'b1',
      nonStrikerId: 'b2',
      bowlerId: 'bw1',
      batterRuns: 4,
      extras: {},
      totalRuns: 4,
      bowlerConcededRuns: 4,
      legal: true,
      isFreeHit: true,
      wicket: null,
      occurredAt: '2026-12-23T00:00:00Z',
    });

    const validation = validateT20Delivery(four);
    expect(validation.isValid).toBe(true);

    const freeHitTypes = getValidWicketTypes(four);
    expect(freeHitTypes).toEqual(['run_out', 'obstructing_the_field', 'retired_hurt']);
  });
});
