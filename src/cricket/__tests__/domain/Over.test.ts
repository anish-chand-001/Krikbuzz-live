/**
 * Over Domain Unit Tests
 */

import { describe, it, expect } from 'vitest';
import {
  createOverState,
  updateOverStats,
  isOverComplete,
  processDeliveryInOver,
  calculateOversDecimal,
  type OverState,
  type OverStats,
  type Delivery,
} from '../../domain/Over';

describe('Over Domain', () => {
  describe('createOverState', () => {
    it('should create initial over state', () => {
      const state = createOverState(1);

      expect(state.overNumber).toBe(1);
      expect(state.deliveries).toBe(0);
      expect(state.legalBalls).toBe(0);
      expect(state.status).toBe('in_progress');
      expect(state.lastBall).toBeNull();
    });
  });

  describe('updateOverStats', () => {
    it('should create stats for first delivery', () => {
      const delivery: Delivery = {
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
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      const stats = updateOverStats(delivery);

      expect(stats.legalBalls).toBe(1);
      expect(stats.totalRuns).toBe(4);
      expect(stats.runsFromHitting).toBe(4);
      expect(stats.wides).toBe(0);
      expect(stats.noBalls).toBe(0);
    });

    it('should accumulate extras correctly', () => {
      const firstDelivery: Delivery = {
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
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      const secondDelivery: Delivery = {
        id: 'del-002',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 2,
        over: 1,
        position: 2,
        legalBallInOver: 1,
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 2,
        extras: { wides: 0, no_balls: 0, byes: 1, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 3,
        bowlerConcededRuns: 2,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      const stats1 = updateOverStats(firstDelivery);
      const stats2 = updateOverStats(secondDelivery, stats1);

      expect(stats2.wides).toBe(1);
      expect(stats2.byes).toBe(1);
      expect(stats2.totalRuns).toBe(4);
    });
  });

  describe('isOverComplete', () => {
    it('should return false for incomplete over', () => {
      const state: OverState = {
        overNumber: 1,
        deliveries: 3,
        legalBalls: 3,
        status: 'in_progress',
        lastBall: 'legal',
      };

      expect(isOverComplete(state)).toBe(false);
    });

    it('should return true for complete over (6 legal balls)', () => {
      const state: OverState = {
        overNumber: 1,
        deliveries: 6,
        legalBalls: 6,
        status: 'in_progress',
        lastBall: 'legal',
      };

      expect(isOverComplete(state)).toBe(true);
    });

    it('should return true when exactly 6 legal balls', () => {
      const state: OverState = {
        overNumber: 1,
        deliveries: 8, // includes wides/no-balls
        legalBalls: 6,
        status: 'in_progress',
        lastBall: 'legal',
      };

      expect(isOverComplete(state)).toBe(true);
    });
  });

  describe('calculateOversDecimal', () => {
    it('should calculate overs correctly', () => {
      expect(calculateOversDecimal(6)).toBe(1);
      expect(calculateOversDecimal(12)).toBe(2);
      expect(calculateOversDecimal(7)).toBe(1.1666666666666667);
      expect(calculateOversDecimal(8.5)).toBe(1.4166666666666667);
    });
  });

  describe('processDeliveryInOver', () => {
    it('should progress over correctly for legal delivery', () => {
      const state: OverState = {
        overNumber: 1,
        deliveries: 0,
        legalBalls: 0,
        status: 'in_progress',
        lastBall: null,
      };

      const delivery: Delivery = {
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
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      const newState = processDeliveryInOver(delivery, state);

      expect(newState.deliveries).toBe(1);
      expect(newState.legalBalls).toBe(1);
      expect(newState.lastBall).toBe('legal');
      expect(newState.status).toBe('in_progress');
    });

    it('should mark over complete after 6 legal balls', () => {
      const state: OverState = {
        overNumber: 1,
        deliveries: 5,
        legalBalls: 5,
        status: 'in_progress',
        lastBall: 'legal',
      };

      const delivery: Delivery = {
        id: 'del-006',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 6,
        over: 1,
        position: 6,
        legalBallInOver: 6,
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 1,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        totalRuns: 1,
        bowlerConcededRuns: 1,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      const newState = processDeliveryInOver(delivery, state);

      expect(newState.legalBalls).toBe(6);
      expect(newState.status).toBe('completed');
    });

    it('should track wides correctly', () => {
      const state: OverState = {
        overNumber: 1,
        deliveries: 0,
        legalBalls: 0,
        status: 'in_progress',
        lastBall: null,
      };

      const delivery: Delivery = {
        id: 'del-001',
        matchId: 'match-001',
        inningsId: 'innings-001',
        cycleNumber: 1,
        streamEpoch: 100,
        innings: 1,
        seq: 1,
        over: 1,
        position: 1,
        legalBallInOver: 0,
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      const newState = processDeliveryInOver(delivery, state);

      expect(newState.deliveries).toBe(1);
      expect(newState.legalBalls).toBe(0);
      expect(newState.lastBall).toBe('wide');
    });
  });
});