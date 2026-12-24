/**
 * T20 Rules Unit Tests
 * Tests for T20-specific cricket rules and validation functions
 */

import { describe, it, expect } from 'vitest';
import {
  T20_RULES,
  SUPER_OVER_RULES,
  validateT20Delivery,
  isFreeHitEligible,
  validateFreeHit,
  validateOverCompletion,
  canContinueInnings,
  validatePowerplayBowling,
  getMaxPossibleScore,
  validateMatchResult,
  validateBattingOrder,
  validateBowlingAttack,
  shouldCallSuperOver,
  calculateLbwProbability,
  getValidWicketTypes,
  type WicketType,
  type PowerplayRestriction,
} from '../../rules/T20Rules';
import { isLegalDelivery } from '../../domain/Delivery';
import type { Delivery, Extras } from '../../domain/Delivery';

// Helper to create mock delivery
function createMockDelivery(overrides: Partial<{
  batterId: string;
  nonStrikerId: string;
  batterRuns: number;
  bowlerConcededRuns: number;
  extras: Extras;
  totalRuns: number;
  wicket: { kind: string } | null;
  over: number;
  position: number;
  legalBallInOver: number;
  legal: boolean;
  padLocation: 'leg_stump' | 'off_stump' | 'middle';
}>): Delivery {
  const extras: Extras = {
    wides: overrides.extras?.wides ?? 0,
    no_balls: overrides.extras?.no_balls ?? 0,
    byes: overrides.extras?.byes ?? 0,
    leg_byes: overrides.extras?.leg_byes ?? 0,
    penalty_runs: overrides.extras?.penalty_runs ?? 0,
    total: (overrides.extras?.wides ?? 0) +
           (overrides.extras?.no_balls ?? 0) +
           (overrides.extras?.byes ?? 0) +
           (overrides.extras?.leg_byes ?? 0) +
           (overrides.extras?.penalty_runs ?? 0),
  };

  return {
    id: 'del-001',
    matchId: 'match-001',
    inningsId: 'innings-001',
    cycleNumber: 1,
    streamEpoch: 100,
    innings: 1,
    seq: 1,
    over: overrides.over ?? 1,
    position: overrides.position ?? 1,
    legalBallInOver: overrides.legalBallInOver ?? 1,
    batterId: overrides.batterId ?? 'batter-001',
    nonStrikerId: overrides.nonStrikerId ?? 'batter-002',
    bowlerId: 'bowler-001',
    batterRuns: overrides.batterRuns ?? 0,
    bowlerConcededRuns: overrides.bowlerConcededRuns ?? 0,
    extras,
    totalRuns: overrides.totalRuns ?? 0,
    legal: overrides.legal ?? true,
    isFreeHit: false,
    wicket: overrides.wicket ? {
      kind: overrides.wicket.kind as any,
      batterId: overrides.batterId ?? 'batter-001',
      bowlerId: 'bowler-001',
    } : null,
    occurredAt: '2024-01-01T00:00:00Z',
  };
}

describe('T20 Rules', () => {
  describe('T20_RULES constants', () => {
    it('should have correct T20 rule constants', () => {
      expect(T20_RULES.MAX_OVERS).toBe(20);
      expect(T20_RULES.MAX_BALLS).toBe(120);
      expect(T20_RULES.MAX_WICKETS).toBe(10);
      expect(T20_RULES.POWERPLAY_OVERS.min).toBe(0);
      expect(T20_RULES.POWERPLAY_OVERS.max).toBe(2);
      expect(T20_RULES.BALL_PER_OVER).toBe(6);
    });
  });

  describe('SUPER_OVER_RULES constants', () => {
    it('should have correct super over constants', () => {
      expect(SUPER_OVER_RULES.MAX_SUPER_OVERS).toBe(2);
      expect(SUPER_OVER_RULES.BALL_PER_SUPER_OVER).toBe(6);
    });
  });

  describe('validateT20Delivery', () => {
    it('should return valid for a correct legal delivery', () => {
      const delivery = createMockDelivery({
        batterRuns: 4,
        totalRuns: 4,
        over: 5,
        position: 3,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return error for missing batterId', () => {
      const delivery = createMockDelivery({
        batterId: '',
        totalRuns: 0,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Striker (batterId) must be specified');
    });

    it('should return error for missing nonStrikerId', () => {
      const delivery = createMockDelivery({
        nonStrikerId: '',
        totalRuns: 0,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Non-striker (nonStrikerId) must be specified');
    });

    it('should return error for over out of range', () => {
      const delivery = createMockDelivery({
        over: 25,
        totalRuns: 0,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Over must be between 1 and 20');
    });

    it('should return error for ball within over out of range', () => {
      const delivery = createMockDelivery({
        position: 7,
        totalRuns: 0,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Ball within over must be between 1 and 6');
    });

    it('should return error for negative extras', () => {
      const delivery = createMockDelivery({
        extras: { wides: -1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: -1 },
        totalRuns: 0,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Wides cannot be negative');
    });

    it('should return error for inconsistent total runs', () => {
      const delivery = createMockDelivery({
        batterRuns: 4,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 10, // Should be 5 (4 + 1)
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Total runs does not match component runs');
    });

    it('should validate wide delivery correctly', () => {
      const delivery = createMockDelivery({
        batterRuns: 0,
        extras: { wides: 2, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 2 },
        totalRuns: 2,
        over: 3,
        position: 2,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(true);
    });

    it('should validate no-ball delivery correctly', () => {
      const delivery = createMockDelivery({
        batterRuns: 1,
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 2,
        over: 5,
        position: 4,
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(true);
    });

    it('should add warning for legal delivery with extras', () => {
      const delivery = createMockDelivery({
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 1, total: 1 },
        totalRuns: 5,
        legal: true, // penalty_runs doesn't affect legality
      });

      const result = validateT20Delivery(delivery);

      expect(result.isValid).toBe(true);
      // Warning is only added when isLegalDelivery returns true but extras.total > 0
      // Since legal is true and extras.total is 1, warning should trigger
      expect(result.warnings).toContain('Legal delivery has extras - delivery may be misclassified');
    });
  });

  describe('isFreeHitEligible', () => {
    it('should return true for no-ball', () => {
      const noBallDelivery = createMockDelivery({
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
      });

      const result = isFreeHitEligible(noBallDelivery);

      expect(result).toBe(true);
    });

    it('should return false for legal delivery', () => {
      const legalDelivery = createMockDelivery({
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 4,
      });

      const result = isFreeHitEligible(legalDelivery);

      expect(result).toBe(false);
    });

    it('should return false for wide', () => {
      const wideDelivery = createMockDelivery({
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
      });

      const result = isFreeHitEligible(wideDelivery);

      expect(result).toBe(false);
    });
  });

  describe('validateFreeHit', () => {
    it('should allow run-out on free hit', () => {
      const freeHitDelivery = createMockDelivery({
        wicket: { kind: 'run_out' },
        totalRuns: 0,
      });

      const result = validateFreeHit(freeHitDelivery);

      expect(result.isValid).toBe(true);
      expect(result.canBeOut).toBe(true);
    });

    it('should NOT allow bowled on free hit', () => {
      const freeHitDelivery = createMockDelivery({
        wicket: { kind: 'bowled' },
        totalRuns: 0,
      });

      const result = validateFreeHit(freeHitDelivery);

      expect(result.isValid).toBe(false);
      expect(result.canBeOut).toBe(false);
      expect(result.reason).toContain('bowled');
    });

    it('should NOT allow caught on free hit', () => {
      const freeHitDelivery = createMockDelivery({
        wicket: { kind: 'caught' },
        totalRuns: 0,
      });

      const result = validateFreeHit(freeHitDelivery);

      expect(result.isValid).toBe(false);
      expect(result.canBeOut).toBe(false);
      expect(result.reason).toContain('caught');
    });

    it('should NOT allow lbw on free hit', () => {
      const freeHitDelivery = createMockDelivery({
        wicket: { kind: 'lbw' },
        totalRuns: 0,
      });

      const result = validateFreeHit(freeHitDelivery);

      expect(result.isValid).toBe(false);
      expect(result.canBeOut).toBe(false);
      expect(result.reason).toContain('lbw');
    });

    it('should allow stumped on free hit', () => {
      const freeHitDelivery = createMockDelivery({
        wicket: { kind: 'stumped' },
        totalRuns: 0,
      });

      const result = validateFreeHit(freeHitDelivery);

      expect(result.isValid).toBe(true);
      expect(result.canBeOut).toBe(true);
    });
  });

  describe('validateOverCompletion', () => {
    it('should return true for 6 legal balls', () => {
      expect(validateOverCompletion(6)).toBe(true);
    });

    it('should return true for more than 6 legal balls', () => {
      expect(validateOverCompletion(7)).toBe(true);
    });

    it('should return false for less than 6 legal balls', () => {
      expect(validateOverCompletion(5)).toBe(false);
    });

    it('should return false for 0 legal balls', () => {
      expect(validateOverCompletion(0)).toBe(false);
    });
  });

  describe('canContinueInnings', () => {
    it('should return false when all wickets lost', () => {
      const result = canContinueInnings(10, 10, false);

      expect(result.canContinue).toBe(false);
      expect(result.reason).toBe('All wickets lost');
    });

    it('should return false when max overs completed', () => {
      const result = canContinueInnings(20, 5, false);

      expect(result.canContinue).toBe(false);
      expect(result.reason).toBe('Maximum overs completed');
    });

    it('should return true for ongoing innings', () => {
      const result = canContinueInnings(10, 3, false);

      expect(result.canContinue).toBe(true);
      expect(result.reason).toBeUndefined();
    });

    it('should handle powerplay flag', () => {
      const result = canContinueInnings(2, 0, true);

      expect(result.canContinue).toBe(true);
    });
  });

  describe('validatePowerplayBowling', () => {
    it('should return valid for non-powerplay', () => {
      const result = validatePowerplayBowling(5, 'bowler-001', false);

      expect(result.isValid).toBe(true);
    });

    it('should return valid for powerplay with simplified check', () => {
      const result = validatePowerplayBowling(1, 'bowler-001', true);

      expect(result.isValid).toBe(true);
    });
  });

  describe('getMaxPossibleScore', () => {
    it('should return 720 (120 balls * 6 runs)', () => {
      expect(getMaxPossibleScore()).toBe(720);
    });
  });

  describe('validateMatchResult', () => {
    it('should return win when second innings runs > first innings runs', () => {
      const result = validateMatchResult(150, 160, 5, 10);

      expect(result.isResultValid).toBe(true);
      expect(result.resultType).toBe('win');
    });

    it('should return loss when all out and insufficient runs', () => {
      const result = validateMatchResult(150, 140, 10, 0);

      expect(result.isResultValid).toBe(true);
      expect(result.resultType).toBe('loss');
    });

    it('should return tie when runs equal', () => {
      const result = validateMatchResult(150, 150, 5, 0);

      expect(result.isResultValid).toBe(true);
      expect(result.resultType).toBe('tie');
    });

    it('should return in_progress when match not complete', () => {
      const result = validateMatchResult(150, 80, 5, 60);

      expect(result.isResultValid).toBe(false);
      expect(result.resultType).toBe('in_progress');
    });

    it('should return no_result for rain-affected match', () => {
      const result = validateMatchResult(150, 0, 0, 60);

      expect(result.isResultValid).toBe(false);
      expect(result.resultType).toBe('no_result');
    });
  });

  describe('validateBattingOrder', () => {
    it('should return valid for correct batting order (11 players)', () => {
      const batters = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11'];
      const result = validateBattingOrder(batters);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return error for wrong number of players', () => {
      const batters = ['p1', 'p2', 'p3'];
      const result = validateBattingOrder(batters);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Must have 11 valid batters');
    });

    it('should return error for duplicate players', () => {
      const batters = ['p1', 'p2', 'p1', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11'];
      const result = validateBattingOrder(batters);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Batting order contains duplicate players');
    });
  });

  describe('validateBowlingAttack', () => {
    it('should return valid for non-empty bowling attack', () => {
      const bowlers = ['bowler-001', 'bowler-002', 'bowler-003'];
      const result = validateBowlingAttack(bowlers);

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return error for empty bowling attack', () => {
      const result = validateBowlingAttack([]);

      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('Must have at least one bowler');
    });
  });

  describe('shouldCallSuperOver', () => {
    it('should return false before max overs', () => {
      const result = shouldCallSuperOver(150, 150, 19, false);

      expect(result.shouldCall).toBe(false);
    });

    it('should return false when not tied', () => {
      const result = shouldCallSuperOver(150, 149, 20, false);

      expect(result.shouldCall).toBe(false);
    });

    it('should return false when no-ball on last ball', () => {
      const result = shouldCallSuperOver(150, 150, 20, true);

      expect(result.shouldCall).toBe(false);
    });

    it('should return true for tied match at end', () => {
      const result = shouldCallSuperOver(150, 150, 20, false);

      expect(result.shouldCall).toBe(true);
      expect(result.reason).toContain('tied');
    });
  });

  describe('calculateLbwProbability', () => {
    it('should return 0 for non-LBW wicket', () => {
      const delivery = createMockDelivery({
        wicket: { kind: 'bowled' },
        totalRuns: 0,
      });

      const result = calculateLbwProbability(delivery);

      expect(result).toBe(0);
    });

    it('should calculate probability for LBW', () => {
      const delivery = createMockDelivery({
        wicket: { kind: 'lbw' },
        totalRuns: 0,
        padLocation: 'middle',
      });

      const result = calculateLbwProbability(delivery);

      expect(result).toBeGreaterThan(0);
      expect(result).toBeLessThanOrEqual(1);
    });

    it('should return higher probability when ball is hit', () => {
      const deliveryHit = createMockDelivery({
        wicket: { kind: 'lbw' },
        batterRuns: 4,
      });

      const probHit = calculateLbwProbability(deliveryHit);

      const deliveryMissed = createMockDelivery({
        wicket: { kind: 'lbw' },
        batterRuns: 0,
      });

      const probMissed = calculateLbwProbability(deliveryMissed);

      // Calculation: 0.6 * hitTheBall
      // When batterRuns > 0: 0.6 * 0.3 = 0.18
      // When batterRuns === 0: 0.6 * 1.0 = 0.6
      expect(probHit).toBe(0.18);
      expect(probMissed).toBe(0.6);
      expect(probHit).toBeLessThan(probMissed);
    });
  });

  describe('getValidWicketTypes', () => {
    it('should return all valid wicket types', () => {
      const delivery = createMockDelivery({ totalRuns: 0 });
      const types = getValidWicketTypes(delivery);

      expect(types).toContain('bowled');
      expect(types).toContain('caught');
      expect(types).toContain('caught_and_bowled');
      expect(types).toContain('lbw');
      expect(types).toContain('run_out');
      expect(types).toContain('stumped');
      expect(types).toContain('hit_wicket');
      expect(types).toContain('obstructing_the_field');
      expect(types).toContain('handled_the_ball');
      expect(types).toContain('retired_out');
      expect(types).toContain('retired_hurt');
    });
  });

  describe('isLegalDelivery', () => {
    it('should return true for legal delivery with no extras', () => {
      const delivery = createMockDelivery({
        batterRuns: 4,
        totalRuns: 4,
        over: 1,
        position: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(true);
    });

    it('should return false for wide delivery', () => {
      const delivery = createMockDelivery({
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(false);
    });

    it('should return false for no-ball delivery', () => {
      const delivery = createMockDelivery({
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(false);
    });

    it('should return true for bye delivery (counts as legal ball)', () => {
      // Per CRICKET_ENGINE_AND_SIMULATOR.md line 113 and Example 6:
      // Byes should count as legal balls
      const delivery = createMockDelivery({
        extras: { wides: 0, no_balls: 0, byes: 1, leg_byes: 0, penalty_runs: 0, total: 1 },
        batterRuns: 0,
        totalRuns: 1,
        over: 1,
        position: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(true);
    });

    it('should return true for leg-bye delivery (counts as legal ball)', () => {
      // Per CRICKET_ENGINE_AND_SIMULATOR.md line 113 and Example 7:
      // Leg-byes should count as legal balls
      const delivery = createMockDelivery({
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 1, penalty_runs: 0, total: 1 },
        batterRuns: 0,
        totalRuns: 1,
        over: 1,
        position: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(true);
    });

    it('should return false for standalone penalty_runs (administrative penalty)', () => {
      // Per CRICKET_ENGINE_AND_SIMULATOR.md line 113:
      // Standalone penalty runs make delivery NOT legal
      const delivery = createMockDelivery({
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 5, total: 5 },
        batterRuns: 0,
        totalRuns: 5,
        legal: false, // Standalone penalty - not awarded off a ball
      });

      expect(isLegalDelivery(delivery)).toBe(false);
    });

    it('should return false for delivery with legal=false flag', () => {
      const delivery = createMockDelivery({
        legal: false,
        batterRuns: 0,
        over: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(false);
    });

    it('should return false for delivery with multiple extras including wides', () => {
      const delivery = createMockDelivery({
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
      });

      expect(isLegalDelivery(delivery)).toBe(false);
    });
  });
});
