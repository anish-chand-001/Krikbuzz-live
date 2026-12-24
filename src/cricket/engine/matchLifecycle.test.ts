import { describe, it, expect } from 'vitest';
import {
  canTransitionMatchStatus,
  computeLimitedOversResult,
  deriveInningsScorecard,
} from './matchLifecycle';
import { calculateChasingStatus } from '../domain/Target';
import { calculateTeamStats } from '../domain/PlayerStats';
import { createDelivery } from '../domain/Delivery';
import { T20_FORMAT } from '../domain/FormatConfig';

describe('Phase 1 — Cricket engine lifecycle, scorecard & bug fixes', () => {
  it('enforces valid match_status transitions and locks terminal states', () => {
    expect(canTransitionMatchStatus('scheduled', 'toss_completed')).toBe(true);
    expect(canTransitionMatchStatus('toss_completed', 'live')).toBe(true);
    expect(canTransitionMatchStatus('live', 'innings_break')).toBe(true);
    expect(canTransitionMatchStatus('live', 'completed')).toBe(true);
    expect(canTransitionMatchStatus('completed', 'live')).toBe(false);
    expect(canTransitionMatchStatus('abandoned', 'live')).toBe(false);
    expect(canTransitionMatchStatus('no_result', 'live')).toBe(false);
  });

  it('computes limited-overs win by runs, win by wickets, and tie accurately', () => {
    expect(
      computeLimitedOversResult({
        firstInningsTeamId: 't1',
        firstInningsTeamName: 'India XI',
        firstInningsRuns: 180,
        secondInningsTeamId: 't2',
        secondInningsTeamName: 'Australia XI',
        secondInningsRuns: 181,
        secondInningsWickets: 4,
      })
    ).toEqual({
      resultType: 'win_by_wickets',
      winnerTeamId: 't2',
      winningMargin: 6,
      resultDescription: 'Australia XI won by 6 wickets',
    });

    expect(
      computeLimitedOversResult({
        firstInningsTeamId: 't1',
        firstInningsTeamName: 'India XI',
        firstInningsRuns: 180,
        secondInningsTeamId: 't2',
        secondInningsTeamName: 'Australia XI',
        secondInningsRuns: 165,
        secondInningsWickets: 10,
      })
    ).toEqual({
      resultType: 'win_by_runs',
      winnerTeamId: 't1',
      winningMargin: 15,
      resultDescription: 'India XI won by 15 runs',
    });

    expect(
      computeLimitedOversResult({
        firstInningsTeamId: 't1',
        firstInningsTeamName: 'India XI',
        firstInningsRuns: 150,
        secondInningsTeamId: 't2',
        secondInningsTeamName: 'Australia XI',
        secondInningsRuns: 150,
        secondInningsWickets: 8,
      }).resultType
    ).toBe('tie');
  });

  it('fixes calculateTeamStats legal wicket counting and requiredRate calculation', () => {
    const d1 = createDelivery({
      id: 'd1',
      matchId: 'm1',
      inningsId: 'i2',
      cycleNumber: 1,
      streamEpoch: 1,
      innings: 2,
      seq: 1,
      over: 0,
      position: 1,
      legalBallInOver: 1,
      batterId: 'b1',
      nonStrikerId: 'b2',
      bowlerId: 'bw1',
      batterRuns: 0,
      extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
      totalRuns: 0,
      bowlerConcededRuns: 0,
      legal: true,
      wicket: { kind: 'bowled', batterId: 'b1', bowlerId: 'bw1' },
      isFreeHit: false,
      occurredAt: new Date().toISOString(),
    });
    const stats = calculateTeamStats([d1], 't2', true, 120);
    expect(stats.wickets).toBe(1);
    expect(stats.overs).toBeCloseTo(1 / 6);
    expect(stats.requiredRate).toBeCloseTo(120 / (119 / 6), 4);
  });

  it('fixes calculateChasingStatus inverted isLoss/isTie semantics', () => {
    const won = calculateChasingStatus(151, 151, 3, 100, T20_FORMAT);
    expect(won.isWin).toBe(true);
    expect(won.isLoss).toBe(false);

    const tied = calculateChasingStatus(150, 151, 10, 120, T20_FORMAT);
    expect(tied.isTie).toBe(true);
    expect(tied.isWin).toBe(false);
    expect(tied.isLoss).toBe(false);

    const lost = calculateChasingStatus(140, 151, 10, 120, T20_FORMAT);
    expect(lost.isLoss).toBe(true);
  });

  it('derives reconciled scorecard, extras, maidens, FOW, and partnerships from deliveries', () => {
    const sc = deriveInningsScorecard([
      {
        deliveryOrder: 1, overNumber: 1, deliveryNumber: 1, legalBallInOver: 1,
        batterId: 'b1', nonStrikerId: 'b2', bowlerId: 'bw1',
        runsBatter: 4, wides: 0, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0,
        totalRuns: 4, bowlerConcededRuns: 4, isLegal: true, isFreeHit: false,
      },
      {
        deliveryOrder: 2, overNumber: 1, deliveryNumber: 2, legalBallInOver: 1,
        batterId: 'b1', nonStrikerId: 'b2', bowlerId: 'bw1',
        runsBatter: 0, wides: 1, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0,
        totalRuns: 1, bowlerConcededRuns: 1, isLegal: false, isFreeHit: false,
      },
      {
        deliveryOrder: 3, overNumber: 1, deliveryNumber: 3, legalBallInOver: 2,
        batterId: 'b1', nonStrikerId: 'b2', bowlerId: 'bw1',
        runsBatter: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0,
        totalRuns: 0, bowlerConcededRuns: 0, isLegal: true, isFreeHit: false,
        wicket: { dismissedPlayerId: 'b1', dismissalType: 'bowled', fielderId: null, bowlerCredited: true },
      },
      // Over 2: maiden over (6 dots)
      ...Array.from({ length: 6 }, (_, i) => ({
        deliveryOrder: 4 + i, overNumber: 2, deliveryNumber: i + 1, legalBallInOver: i + 1,
        batterId: 'b3', nonStrikerId: 'b2', bowlerId: 'bw2',
        runsBatter: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0,
        totalRuns: 0, bowlerConcededRuns: 0, isLegal: true, isFreeHit: false,
      })),
    ], T20_FORMAT);

    expect(sc.totalRuns).toBe(5);
    expect(sc.totalWickets).toBe(1);
    expect(sc.legalBalls).toBe(8);
    expect(sc.overs).toBe('1.2');
    expect(sc.extras).toEqual({ wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 });
    expect(sc.batters.find(b => b.playerId === 'b1')).toMatchObject({ runs: 4, balls: 2, fours: 1, isOut: true, dismissal: 'bowled' });
    expect(sc.bowlers.find(b => b.playerId === 'bw1')).toMatchObject({ runsConceded: 5, wickets: 1, wides: 1, overs: '0.2' });
    expect(sc.bowlers.find(b => b.playerId === 'bw2')).toMatchObject({ maidens: 1, runsConceded: 0, overs: '1.0' });
    expect(sc.fallOfWickets).toHaveLength(1);
    expect(sc.fallOfWickets[0]).toMatchObject({ wicketNumber: 1, scoreAtFall: 5, over: '0.2' });
    expect(sc.partnerships).toHaveLength(2);
    expect(sc.partnerships[0]).toMatchObject({ runs: 5, balls: 2, wicketNumber: 1 });
    expect(sc.partnerships[1]).toMatchObject({ runs: 0, balls: 6, wicketNumber: 2 });
  });
});
