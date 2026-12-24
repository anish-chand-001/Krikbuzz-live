/**
 * Delivery Domain Unit Tests
 * Tests for F-02 canonical delivery validation
 */

import { describe, it, expect } from 'vitest';
import {
  createDelivery,
  isLegalDelivery,
  getExtraType,
  calculateStrikeRotation,
  calculateExtrasTotal,
  type Delivery,
  type Extras,
} from '../../domain/Delivery';

describe('Delivery Domain', () => {
  describe('createDelivery', () => {
    it('should create a delivery with default extras values', () => {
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
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 4,
        extras: {},
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      expect(delivery.extras.total).toBe(0);
      expect(delivery.extras.wides).toBe(0);
      expect(delivery.extras.no_balls).toBe(0);
    });

    it('should calculate extras total correctly', () => {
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
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        bowlerId: 'bowler-001',
        batterRuns: 2,
        extras: { wides: 1, byes: 1 },
        totalRuns: 4,
        bowlerConcededRuns: 4,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      });

      expect(delivery.extras.total).toBe(2);
    });
  });

  describe('isLegalDelivery', () => {
    it('should return true for legal delivery with no extras', () => {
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

      expect(isLegalDelivery(delivery)).toBe(true);
    });

    it('should return false for delivery with wides', () => {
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
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      expect(isLegalDelivery(delivery)).toBe(false);
    });

    it('should return false for delivery with no-balls', () => {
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
        batterRuns: 1,
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 2,
        bowlerConcededRuns: 1,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      expect(isLegalDelivery(delivery)).toBe(false);
    });

    it('should return true for delivery with byes', () => {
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
        batterRuns: 0,
        extras: { wides: 0, no_balls: 0, byes: 1, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: true,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      expect(isLegalDelivery(delivery)).toBe(true);
    });
  });

  describe('getExtraType', () => {
    it('should return wide when wides present', () => {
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
        batterRuns: 0,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 1,
        bowlerConcededRuns: 0,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      expect(getExtraType(delivery)).toBe('wide');
    });

    it('should return no_ball when no_balls present', () => {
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
        batterRuns: 1,
        extras: { wides: 0, no_balls: 1, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        totalRuns: 2,
        bowlerConcededRuns: 1,
        legal: false,
        isFreeHit: false,
        wicket: null,
        occurredAt: '2024-01-01T00:00:00Z',
      };

      expect(getExtraType(delivery)).toBe('no_ball');
    });

    it('should return none when no extras', () => {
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

      expect(getExtraType(delivery)).toBe('none');
    });
  });

  describe('calculateStrikeRotation', () => {
    it('should rotate strike for odd runs', () => {
      const result = calculateStrikeRotation({
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        batterRuns: 3,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        wicket: null,
        legal: true,
      });

      expect(result.newBatter).toBe('batter-002');
      expect(result.newNonStriker).toBe('batter-001');
    });

    it('should keep strike for even runs', () => {
      const result = calculateStrikeRotation({
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        batterRuns: 4,
        extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
        wicket: null,
        legal: true,
      });

      expect(result.newBatter).toBe('batter-001');
      expect(result.newNonStriker).toBe('batter-002');
    });

    it('should keep strike for non-legal delivery', () => {
      const result = calculateStrikeRotation({
        batterId: 'batter-001',
        nonStrikerId: 'batter-002',
        batterRuns: 4,
        extras: { wides: 1, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 1 },
        wicket: null,
        legal: false,
      });

      expect(result.newBatter).toBe('batter-001');
      expect(result.newNonStriker).toBe('batter-002');
    });
  });

  describe('calculateExtrasTotal', () => {
    it('should calculate extras total correctly', () => {
      const extras: Extras = {
        wides: 2,
        no_balls: 1,
        byes: 3,
        leg_byes: 1,
        penalty_runs: 1,
        total: 8,
      };

      expect(calculateExtrasTotal(extras)).toBe(8);
    });

    it('should return 0 for no extras', () => {
      const extras: Extras = {
        wides: 0,
        no_balls: 0,
        byes: 0,
        leg_byes: 0,
        penalty_runs: 0,
        total: 0,
      };

      expect(calculateExtrasTotal(extras)).toBe(0);
    });
  });
});