/**
 * Innings Domain Unit Tests
 * Tests for innings state management and lifecycle
 * Format-agnostic tests for T20, ODI, T10, Test cricket
 */

import { describe, it, expect } from 'vitest';
import {
  createInningsState,
  rotateStrike,
  updateInningsWithDelivery,
  isInningsComplete,
  calculateRunRate,
  calculateRequiredRunRate,
  setTargetForSecondInnings,
  getInningsStatus,
  completeInnings,
  needsFollowOn,
  type InningsState,
} from '../../domain/Innings';
import { createDelivery, type Delivery } from '../../domain/Delivery';
import {
  T20_FORMAT,
  ODI_FORMAT,
  T10_FORMAT,
  TEST_FORMAT,
  type FormatConfig,
} from '../../domain/FormatConfig';

// Helper to create mock delivery based on scenario
function createMockDelivery(overrides: Partial<{
  batterRuns: number;
  totalRuns: number;
  extras: { wides: number; no_balls: number; byes: number; leg_byes: number; penalty_runs: number };
  legal: boolean;
  wicketKind: string | null;
  over: number;
  batterId: string;
}>): Delivery {
  const batterRuns = overrides.batterRuns ?? 0;
  const extras = overrides.extras ?? { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 };
  const totalRuns = overrides.totalRuns ?? batterRuns + (extras.wides + extras.no_balls + extras.byes + extras.leg_byes + extras.penalty_runs);
  const legal = overrides.legal ?? true;
  const wicketKind = overrides.wicketKind;

  return createDelivery({
    id: 'del-001',
    matchId: 'match-001',
    inningsId: 'innings-001',
    cycleNumber: 1,
    streamEpoch: 100,
    innings: 1,
    seq: 1,
    over: overrides.over ?? 1,
    position: 1,
    legalBallInOver: 1,
    batterId: overrides.batterId ?? 'b1',
    nonStrikerId: 'b2',
    bowlerId: 'bowler-001',
    batterRuns,
    extras,
    totalRuns,
    bowlerConcededRuns: totalRuns,
    legal,
    isFreeHit: false,
    wicket: wicketKind ? { kind: wicketKind as any, batterId: 'b1', bowlerId: 'bowler-001' } : null,
    occurredAt: '2024-01-01T00:00:00Z',
  });
}

describe('Innings Domain Tests', () => {
  describe('createInningsState', () => {
    it('should create initial innings state with default values', () => {
      const innings = createInningsState(1, 'team-001', 'team-002', 'b1', 'b2');
      
      expect(innings.inningsNumber).toBe(1);
      expect(innings.battingTeamId).toBe('team-001');
      expect(innings.bowlingTeamId).toBe('team-002');
      expect(innings.score).toBe(0);
      expect(innings.wickets).toBe(0);
      expect(innings.balls).toBe(0);
      expect(innings.oversCompleted).toBe(0);
      expect(innings.strike).toBe('b1');
      expect(innings.nonStrike).toBe('b2');
      expect(innings.status).toBe('not_started');
    });

    it('should create second innings state', () => {
      const innings = createInningsState(2, 'team-002', 'team-001', 'b3', 'b4');
      
      expect(innings.inningsNumber).toBe(2);
      expect(innings.battingTeamId).toBe('team-002');
      expect(innings.bowlingTeamId).toBe('team-001');
    });
  });

  describe('rotateStrike', () => {
    it('should rotate strike after 1 run', () => {
      const delivery = createMockDelivery({ batterRuns: 1, totalRuns: 1 });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 1);
      expect(result.strike).toBe('b2');
      expect(result.nonStrike).toBe('b1');
    });

    it('should rotate strike after 3 runs', () => {
      const delivery = createMockDelivery({ batterRuns: 3, totalRuns: 3 });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 3);
      expect(result.strike).toBe('b2');
      expect(result.nonStrike).toBe('b1');
    });

    it('should rotate strike after wicket', () => {
      const delivery = createMockDelivery({ batterRuns: 0, totalRuns: 0, wicketKind: 'bowled' });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 0);
      expect(result.strike).toBe('b2');
      expect(result.nonStrike).toBe('b1');
    });

    it('should NOT rotate strike after 2 runs (even)', () => {
      const delivery = createMockDelivery({ batterRuns: 2, totalRuns: 2 });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 2);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after 4 runs (even)', () => {
      const delivery = createMockDelivery({ batterRuns: 4, totalRuns: 4 });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 4);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after 6 runs (even)', () => {
      const delivery = createMockDelivery({ batterRuns: 6, totalRuns: 6 });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 6);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after wide', () => {
      const delivery = createMockDelivery({ 
        batterRuns: 0, 
        totalRuns: 1,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        legal: false,
      });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 1);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after no-ball', () => {
      const delivery = createMockDelivery({ 
        batterRuns: 1,
        totalRuns: 2,
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0 },
        legal: false,
      });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 2);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after bye', () => {
      const delivery = createMockDelivery({ 
        batterRuns: 0,
        totalRuns: 1,
        extras: { wides: 0, no_balls: 0, byes: 1, leg_byes: 0, penalty_runs: 0 },
        legal: false,
      });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 1);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after leg-bye', () => {
      const delivery = createMockDelivery({ 
        batterRuns: 0,
        totalRuns: 1,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 1, penalty_runs: 0 },
        legal: false,
      });
      const result = rotateStrike(delivery, 'b1', 'b2', 0, 1);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });

    it('should NOT rotate strike after retired_hurt (batter stays on strike)', () => {
      // retired_hurt is treated like a wicket in terms of replacement,
      // but the striker is replaced by new batter at non-striker end
      const delivery = createMockDelivery({ 
        batterRuns: 0,
        totalRuns: 0,
        wicketKind: 'retired_hurt',
      });
      const result = rotateStrike(delivery, 'b1', 'b2', 2, 0);
      // After retired_hurt, new batter comes to non-striker end, original striker stays
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });
  });

  describe('isLegalDelivery', () => {
    it('should return true for legal delivery with no extras', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 1,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      expect(delivery.legal).toBe(true);
    });
  });

  describe('updateInningsWithDelivery', () => {
    it('should update score with single run', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 50,
        wickets: 2,
        balls: 30,
        oversCompleted: 5,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 7,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 1,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        totalRuns: 1,
        bowlerConcededRuns: 1,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = updateInningsWithDelivery(delivery, innings);
      expect(result.score).toBe(51);
      expect(result.balls).toBe(31);
    });

    it('should update wickets on dismissal', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 100,
        wickets: 3,
        balls: 50,
        oversCompleted: 8,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 9,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        totalRuns: 0,
        bowlerConcededRuns: 0,
        legal: true,
        isFreeHit: false,
        wicket: { kind: 'bowled', batterId: 'b1', bowlerId: 'bowler-001' },
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = updateInningsWithDelivery(delivery, innings);
      expect(result.wickets).toBe(4);
      expect(result.fallOfWickets).toHaveLength(1);
      expect(result.fallOfWickets[0].wicketType).toBe('bowled');
    });

    it('should handle retired_hurt as non-wicket', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 50,
        wickets: 2,
        balls: 30,
        oversCompleted: 5,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 7,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        totalRuns: 0,
        bowlerConcededRuns: 0,
        legal: true,
        isFreeHit: false,
        wicket: { kind: 'retired_hurt', batterId: 'b1', bowlerId: 'bowler-001' },
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = updateInningsWithDelivery(delivery, innings);
      // retired_hurt should NOT count as a wicket fall
      expect(result.wickets).toBe(2);
      expect(result.fallOfWickets).toHaveLength(0);
    });

    it('should NOT rotate strike after wide', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 50,
        wickets: 2,
        balls: 30,
        oversCompleted: 5,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 7,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = updateInningsWithDelivery(delivery, innings);
      expect(result.score).toBe(51); // Wide adds to score as extra
      expect(result.balls).toBe(30); // Wide doesn't count as legal ball
      expect(result.strike).toBe('b1'); // Strike stays same for wide
    });

    it('should handle 4 byes - score increases but no strike rotation', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 50,
        wickets: 2,
        balls: 30,
        oversCompleted: 5,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 7,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 0, no_balls: 0, byes: 4, leg_byes: 0, penalty_runs: 0 },
        totalRuns: 4,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = updateInningsWithDelivery(delivery, innings);
      expect(result.score).toBe(54);
      // Strike should NOT rotate - ball was a bye
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
    });
  });

  describe('calculateRunRate', () => {
    it('should calculate run rate correctly', () => {
      const rrr = calculateRunRate(96, 120);
      expect(rrr).toBeCloseTo(4.8, 1);
    });

    it('should return 0 for zero balls', () => {
      const rrr = calculateRunRate(100, 0);
      expect(rrr).toBe(0);
    });

    it('should calculate run rate for 80 runs in 10 overs', () => {
      const rrr = calculateRunRate(80, 60);
      expect(rrr).toBe(8);
    });
  });

  describe('calculateRequiredRunRate', () => {
    it('should calculate RRR correctly for chase', () => {
      const rrr = calculateRequiredRunRate(161, 20);
      expect(rrr).toBe(8.05);
    });

    it('should return 0 for zero required overs', () => {
      const rrr = calculateRequiredRunRate(100, 0);
      expect(rrr).toBe(0);
    });
  });

  describe('isInningsComplete', () => {
    it('should return true when 10 wickets lost (T20)', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 150,
        wickets: 10,
        balls: 100,
        oversCompleted: 16,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      expect(isInningsComplete(innings, T20_FORMAT)).toBe(true);
    });

    it('should return true when 120 balls bowled (T20)', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 100,
        wickets: 3,
        balls: 120,
        oversCompleted: 20,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      expect(isInningsComplete(innings, T20_FORMAT)).toBe(true);
    });

    it('should return false when still playing (T20)', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 80,
        wickets: 2,
        balls: 100,
        oversCompleted: 16,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      expect(isInningsComplete(innings, T20_FORMAT)).toBe(false);
    });

    it('should work without format config (default T20 behavior)', () => {
      const innings: InningsState = {
        inningsNumber: 1,
        battingTeamId: 'team-001',
        bowlingTeamId: 'team-002',
        score: 100,
        wickets: 3,
        balls: 120,
        oversCompleted: 20,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      expect(isInningsComplete(innings)).toBe(true);
    });
  });

  describe('setTargetForSecondInnings', () => {
    it('should set target for T20 second innings', () => {
      const innings: InningsState = {
        inningsNumber: 2,
        battingTeamId: 'team-002',
        bowlingTeamId: 'team-001',
        score: 0,
        wickets: 0,
        balls: 0,
        oversCompleted: 0,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const result = setTargetForSecondInnings(160, innings, T20_FORMAT);
      
      expect(result.requiredRuns).toBe(161);
      expect(result.requiredOvers).toBe(20);
      expect(result.requiredRate).toBe(8.05);
    });

    it('should set target for ODI second innings', () => {
      const innings: InningsState = {
        inningsNumber: 2,
        battingTeamId: 'team-002',
        bowlingTeamId: 'team-001',
        score: 0,
        wickets: 0,
        balls: 0,
        oversCompleted: 0,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const result = setTargetForSecondInnings(280, innings, ODI_FORMAT);
      
      expect(result.requiredRuns).toBe(281);
      expect(result.requiredOvers).toBe(50);
      expect(result.requiredRate).toBeCloseTo(5.62, 1);
    });

    it('should calculate target with balls already bowled', () => {
      const innings: InningsState = {
        inningsNumber: 2,
        battingTeamId: 'team-002',
        bowlingTeamId: 'team-001',
        score: 50,
        wickets: 0,
        balls: 60,
        oversCompleted: 10,
        strike: 'b1',
        nonStrike: 'b2',
        extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
        fallOfWickets: [],
        status: 'in_progress',
      };

      const result = setTargetForSecondInnings(160, innings, T20_FORMAT);
      
      expect(result.requiredRuns).toBe(111); // 161 - 50
      expect(result.requiredOvers).toBeCloseTo(10, 0); // (120-60)/6 = 10
    });
  });

  describe('needsFollowOn', () => {
    it('should return true when target is within 180 (Test cricket)', () => {
      expect(needsFollowOn(300, 351)).toBe(true); // 51 runs behind
    });

    it('should return false when target is more than 180 ahead', () => {
      expect(needsFollowOn(150, 400)).toBe(false); // 250 runs ahead
    });

    it('should return false when first innings is 0', () => {
      expect(needsFollowOn(0, 150)).toBe(false);
    });

    it('should return false when already leading', () => {
      expect(needsFollowOn(400, 351)).toBe(false); // Already leading
    });

    it('should return true when exactly 179 runs behind', () => {
      expect(needsFollowOn(120, 299)).toBe(true); // 179 runs behind
    });
  });

  describe('Complete Format-Agnostic Tests', () => {
    describe('T10 Format', () => {
      it('should complete innings when 10 wickets lost (T10)', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 45,
          wickets: 10,
          balls: 35,
          oversCompleted: 5,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        expect(isInningsComplete(innings, T10_FORMAT)).toBe(true);
      });

      it('should complete innings when 60 balls bowled (T10)', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 35,
          wickets: 2,
          balls: 60,
          oversCompleted: 10,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        expect(isInningsComplete(innings, T10_FORMAT)).toBe(true);
      });

      it('should NOT complete innings before 10 wickets or 60 balls (T10)', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 45,
          wickets: 5,
          balls: 45,
          oversCompleted: 7,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        expect(isInningsComplete(innings, T10_FORMAT)).toBe(false);
      });
    });

    describe('Test Cricket Format', () => {
      it('should complete innings when 10 wickets lost (Test)', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 350,
          wickets: 10,
          balls: 1500,
          oversCompleted: 250,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        expect(isInningsComplete(innings, TEST_FORMAT)).toBe(true);
      });

      it('should NOT complete innings before 10 wickets fall (Test - no ball limit)', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 150,
          wickets: 3,
          balls: 500,
          oversCompleted: 83,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        expect(isInningsComplete(innings, TEST_FORMAT)).toBe(false);
      });

      it('should NOT complete innings by balls in Test cricket', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 150,
          wickets: 3,
          balls: 1500, // Exceeds T20/ODI limits
          oversCompleted: 250,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        expect(isInningsComplete(innings, TEST_FORMAT)).toBe(false);
      });

      it('should set target for Test second innings', () => {
        const innings: InningsState = {
          inningsNumber: 2,
          battingTeamId: 'team-002',
          bowlingTeamId: 'team-001',
          score: 0,
          wickets: 0,
          balls: 0,
          oversCompleted: 0,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        const testConfig: FormatConfig = {
          formatId: 'test',
          formatName: 'Test',
          maxOvers: null,
          maxBalls: null,
          maxWickets: 10,
          ballsPerOver: 6,
          ball_per_over: 6,
        };

        const result = setTargetForSecondInnings(350, innings, testConfig);
        
        expect(result.requiredRuns).toBe(351);
      });
    });

    describe('Follow-on Decision (Format-Agnostic)', () => {
      it('should apply follow-on for Test cricket when within 180 runs', () => {
        expect(needsFollowOn(300, 351)).toBe(true);
      });

      it('should NOT apply follow-on for Test cricket when ahead', () => {
        expect(needsFollowOn(400, 351)).toBe(false);
      });

      it('should NOT apply follow-on for Test cricket when behind by more than 180', () => {
        expect(needsFollowOn(150, 400)).toBe(false);
      });

      it('should NOT apply follow-on when first innings is 0', () => {
        expect(needsFollowOn(0, 150)).toBe(false);
      });
    });

    describe('Required Run Rate Calculation', () => {
      it('should calculate RRR correctly for T20 chase', () => {
        const rrr = calculateRequiredRunRate(161, 20);
        expect(rrr).toBe(8.05);
      });

      it('should calculate RRR correctly for ODI chase', () => {
        const rrr = calculateRequiredRunRate(281, 50);
        expect(rrr).toBeCloseTo(5.62, 1);
      });

      it('should handle zero required overs', () => {
        const rrr = calculateRequiredRunRate(100, 0);
        expect(rrr).toBe(0);
      });
    });

    describe('Retire Hurt Handling', () => {
      it('should NOT count retired_hurt as a wicket fall', () => {
        const innings: InningsState = {
          inningsNumber: 1,
          battingTeamId: 'team-001',
          bowlingTeamId: 'team-002',
          score: 50,
          wickets: 2,
          balls: 30,
          oversCompleted: 5,
          strike: 'b1',
          nonStrike: 'b2',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          fallOfWickets: [],
          status: 'in_progress',
        };

        const delivery = createDelivery({
          id: 'del-001',
          matchId: 'match-001',
          inningsId: 'innings-001',
          cycleNumber: 1,
          streamEpoch: 100,
          innings: 1,
          seq: 1,
          over: 7,
          position: 1,
          legalBallInOver: 1,
          batterId: 'b1',
          nonStrikerId: 'b2',
          bowlerId: 'bowler-001',
          batterRuns: 0,
          extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
          totalRuns: 0,
          bowlerConcededRuns: 0,
          legal: true,
          isFreeHit: false,
          wicket: { kind: 'retired_hurt', batterId: 'b1', bowlerId: 'bowler-001' },
          occurredAt: '2024-01-01T00:00:00Z',
        });

        const result = updateInningsWithDelivery(delivery, innings);
        expect(result.wickets).toBe(2);
        expect(result.fallOfWickets).toHaveLength(0);
      });
    });
  });
});
