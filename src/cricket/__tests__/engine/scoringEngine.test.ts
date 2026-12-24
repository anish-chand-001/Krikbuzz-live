/**
 * Scoring Engine Unit Tests
 * Tests for scoring logic: strike rotation, free hit, delivery processing
 */

import { describe, it, expect } from 'vitest';
import {
  processDelivery,
  applyDeliveryToInnings,
  isFreeHitActive,
  validateDelivery,
  createScoringContext,
  isInningsComplete,
  calculateFinalScorecard,
  type ScoringContext,
} from '../../engine/scoringEngine';
import { createDelivery, type Delivery } from '../../domain/Delivery';
import type { InningsState, InningsStatus } from '../../domain/Innings';

describe('Scoring Engine Tests', () => {
  describe('isFreeHitActive', () => {
    it('should return true when previous delivery was a no-ball', () => {
      expect(isFreeHitActive(true)).toBe(true);
    });

    it('should return false when previous delivery was NOT a no-ball', () => {
      expect(isFreeHitActive(false)).toBe(false);
    });
  });

  describe('validateDelivery', () => {
    const baseContext: ScoringContext = {
      matchId: 'match-001',
      inningsId: 'innings-001',
      inningsNumber: 1,
      teamId: 'team-001',
      strikeBatterId: 'b1',
      nonStrikeBatterId: 'b2',
      bowlerId: 'bowler-001',
      currentOver: 0,
      legalBallsInOver: 0,
      totalRuns: 0,
      totalWickets: 0,
      totalLegalBalls: 0,
      seq: 0,
      isFreeHit: false,
      lastSeq: 0,
    };

    it('should validate a legal delivery', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = validateDelivery(delivery, baseContext);
      expect(result.valid).toBe(true);
    });

    it('should reject delivery with invalid sequence number', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 0, // Same as lastSeq
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const context = { ...baseContext, lastSeq: 1 };
      const result = validateDelivery(delivery, context);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Sequence number must be greater than last delivery');
    });

    it('should reject legal delivery with wides', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = validateDelivery(delivery, baseContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Legal delivery cannot have wides');
    });

    it('should reject retired_hurt with runs scored', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 1,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 1,
        bowlerConcededRuns: 1,
        legal: true,
        isFreeHit: false,
        wicket: { kind: 'retired_hurt', batterId: 'b1', bowlerId: 'bowler-001' },
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = validateDelivery(delivery, baseContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Retired hurt batter cannot score runs');
    });
  });

  describe('Strike Rotation after Wicket', () => {
    const baseContext: ScoringContext = {
      matchId: 'match-001',
      inningsId: 'innings-001',
      inningsNumber: 1,
      teamId: 'team-001',
      strikeBatterId: 'b1',
      nonStrikeBatterId: 'b2',
      bowlerId: 'bowler-001',
      currentOver: 0,
      legalBallsInOver: 0,
      totalRuns: 0,
      totalWickets: 0,
      totalLegalBalls: 0,
      seq: 0,
      isFreeHit: false,
      lastSeq: 0,
    };

    it('should rotate strike after wicket - dismissed batter goes to non-striker end', () => {
      // b1 is on strike, b2 is at non-striker
      // Wicket falls to b1
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 0,
        bowlerConcededRuns: 0,
        legal: true,
        isFreeHit: false,
        wicket: { kind: 'bowled', batterId: 'b1', bowlerId: 'bowler-001' },
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = processDelivery(delivery, baseContext)!;

      // b2 should become striker, b1 (dismissed) should go to non-striker
      expect(result.nextContext!.strikeBatterId).toBe('b2');
      expect(result.nextContext!.nonStrikeBatterId).toBe('b1');
    });

    it('should rotate strike after 1 run', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 1,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 1,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = processDelivery(delivery, baseContext)!;
      expect(result.nextContext!.strikeBatterId).toBe('b2');
      expect(result.nextContext!.nonStrikeBatterId).toBe('b1');
    });

    it('should NOT rotate strike after 2 runs (even)', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 2,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 2 },
        totalRuns: 2,
        bowlerConcededRuns: 2,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = processDelivery(delivery, baseContext)!;
      expect(result.nextContext!.strikeBatterId).toBe('b1');
      expect(result.nextContext!.nonStrikeBatterId).toBe('b2');
    });

    it('should NOT rotate strike after wide', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = processDelivery(delivery, baseContext)!;
      // Strike unchanged for wide
      expect(result.nextContext!.strikeBatterId).toBe('b1');
      expect(result.nextContext!.nonStrikeBatterId).toBe('b2');
    });

    it('should NOT rotate strike after no-ball', () => {
      const delivery = createDelivery({
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 0,
        position: 1,
        legalBallInOver: 1,
        batterId: 'b1',
        nonStrikerId: 'b2',
        bowlerId: 'bowler-001',
        batterRuns: 1,
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 2,
        bowlerConcededRuns: 1,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = processDelivery(delivery, baseContext)!;
      // Strike unchanged for no-ball
      expect(result.nextContext!.strikeBatterId).toBe('b1');
      expect(result.nextContext!.nonStrikeBatterId).toBe('b2');
    });
  });

  describe('applyDeliveryToInnings - Strike Rotation', () => {
    const createTestInnings = (inningsNumber: 1 | 2): InningsState => ({
      inningsNumber,
      battingTeamId: 'team-001',
      bowlingTeamId: 'team-002',
      score: 50,
      wickets: 2,
      balls: 30,
      oversCompleted: 5,
      strike: 'b1',
      status: 'in_progress',
      nonStrike: 'b2',
      extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
      fallOfWickets: [],
    });

    it('should rotate strike after wicket in innings state', () => {
      const innings = createTestInnings(1);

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
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 0,
        bowlerConcededRuns: 0,
        legal: true,
        isFreeHit: false,
        wicket: { kind: 'bowled', batterId: 'b1', bowlerId: 'bowler-001' },
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = applyDeliveryToInnings(innings, delivery);

      // b2 should become striker, b1 (dismissed) should go to non-striker
      expect(result.strike).toBe('b2');
      expect(result.nonStrike).toBe('b1');
      expect(result.wickets).toBe(3); // Wicket counted
    });

    it('should rotate strike after 1 run in innings state', () => {
      const innings = createTestInnings(1);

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
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 1,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = applyDeliveryToInnings(innings, delivery);
      expect(result.strike).toBe('b2');
      expect(result.nonStrike).toBe('b1');
      expect(result.score).toBe(51);
    });

    it('should NOT rotate strike after 2 runs (even) in innings state', () => {
      const innings = createTestInnings(1);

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
        batterRuns: 2,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 2 },
        totalRuns: 2,
        bowlerConcededRuns: 2,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      const result = applyDeliveryToInnings(innings, delivery);
      expect(result.strike).toBe('b1');
      expect(result.nonStrike).toBe('b2');
      expect(result.score).toBe(52);
    });
  });

  describe('isInningsComplete', () => {
    const createTestInnings = (inningsNumber: 1 | 2): InningsState => ({
      inningsNumber,
      battingTeamId: 'team-001',
      bowlingTeamId: 'team-002',
      score: 50,
      wickets: 2,
      balls: 30,
      oversCompleted: 5,
      strike: 'b1',
      status: 'in_progress',
      nonStrike: 'b2',
      extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
      fallOfWickets: [],
    });

    it('should return true when wickets >= 10', () => {
      const innings = createTestInnings(1);
      innings.wickets = 10;
      innings.status = 'in_progress';
      expect(isInningsComplete(innings)).toBe(true);
    });

    it('should return true when balls >= 120', () => {
      const innings = createTestInnings(1);
      innings.balls = 120;
      innings.status = 'in_progress';
      expect(isInningsComplete(innings)).toBe(true);
    });

    it('should return true when status is completed', () => {
      const innings = createTestInnings(1);
      innings.status = 'completed';
      expect(isInningsComplete(innings)).toBe(true);
    });

    it('should return true when target reached (2nd innings)', () => {
      const innings = createTestInnings(1);
      innings.inningsNumber = 2;
      innings.requiredRuns = 100;
      innings.score = 100;
      expect(isInningsComplete(innings)).toBe(true);
    });

    it('should return false when innings is still in progress', () => {
      const innings = createTestInnings(1);
      innings.wickets = 5;
      innings.balls = 50;
      innings.score = 90;
      innings.status = 'in_progress';
      expect(isInningsComplete(innings)).toBe(false);
    });
  });

  describe('calculateFinalScorecard', () => {
    const createTestInnings = (inningsNumber: 1 | 2): InningsState => ({
      inningsNumber,
      battingTeamId: 'team-001',
      bowlingTeamId: 'team-002',
      score: 50,
      wickets: 2,
      balls: 30,
      oversCompleted: 5,
      strike: 'b1',
      status: 'in_progress',
      nonStrike: 'b2',
      extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 },
      fallOfWickets: [],
    });

    it('should calculate correct scorecard for in-progress innings', () => {
      const innings = createTestInnings(1);
      innings.inningsNumber = 2;
      innings.requiredRuns = 100;

      const scorecard = calculateFinalScorecard(innings);

      expect(scorecard.runs).toBe(50);
      expect(scorecard.wickets).toBe(2);
      expect(scorecard.legalBalls).toBe(30);
      expect(scorecard.oversCompleted).toBe(5);
      expect(scorecard.runRate).toBe(10); // 50 runs / 5 overs = 10
      expect(scorecard.target).toBe(100);
      expect(scorecard.status.isComplete).toBe(false);
    });

    it('should calculate correct scorecard for completed innings', () => {
      const innings = createTestInnings(1);
      innings.status = 'completed';

      const scorecard = calculateFinalScorecard(innings);

      expect(scorecard.status.isComplete).toBe(true);
      expect(scorecard.status.result).toBe('lost');
    });

    it('should calculate winning scorecard for completed innings', () => {
      const innings = createTestInnings(2);
      innings.requiredRuns = 100;
      innings.score = 120;
      innings.status = 'completed';

      const scorecard = calculateFinalScorecard(innings);

      expect(scorecard.status.isComplete).toBe(true);
      expect(scorecard.status.result).toBe('won');
    });
  });
});