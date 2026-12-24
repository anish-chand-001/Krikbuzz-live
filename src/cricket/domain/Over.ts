/**
 * Over Domain Types and Functions
 * Pure domain types for cricket over progression
 * ZERO I/O DEPENDENCIES
 */

import type { Delivery } from './Delivery';
export type { Delivery }
import { isLegalDelivery } from './Delivery';

export interface OverStats {
  legalBalls: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  penaltyRuns: number;
  totalRuns: number;
  runsFromHitting: number;
}

export interface OverState {
  overNumber: number;
  deliveries: number; // 0-5 for 6-ball overs in T20
  legalBalls: number;
  status: 'in_progress' | 'completed' | 'no_ball_pending';
  lastBall: 'wide' | 'no_ball' | 'legal' | null;
}

export interface Over {
  overNumber: number;
  deliveries: Delivery[];
  stats: OverStats;
  bowler: string;
  battingTeam: string;
}

// Create initial over state
export function createOverState(overNumber: number): OverState {
  return {
    overNumber,
    deliveries: 0,
    legalBalls: 0,
    status: 'in_progress',
    lastBall: null,
  };
}

// Process a delivery into over stats
export function updateOverStats(delivery: Delivery, currentStats: OverStats | null = null): OverStats {
  if (!currentStats) {
    return {
      legalBalls: delivery.legal ? 1 : 0,
      wides: delivery.extras.wides,
      noBalls: delivery.extras.no_balls,
      byes: delivery.extras.byes,
      legByes: delivery.extras.leg_byes,
      penaltyRuns: delivery.extras.penalty_runs,
      totalRuns: delivery.totalRuns,
      runsFromHitting: delivery.batterRuns,
    };
  }

  const isLegal = isLegalDelivery(delivery);

  return {
    legalBalls: isLegal ? currentStats.legalBalls + 1 : currentStats.legalBalls,
    wides: currentStats.wides + delivery.extras.wides,
    noBalls: currentStats.noBalls + delivery.extras.no_balls,
    byes: currentStats.byes + delivery.extras.byes,
    legByes: currentStats.legByes + delivery.extras.leg_byes,
    penaltyRuns: currentStats.penaltyRuns + delivery.extras.penalty_runs,
    totalRuns: currentStats.totalRuns + delivery.totalRuns,
    runsFromHitting: currentStats.runsFromHitting + delivery.batterRuns,
  };
}

// Calculate boundary count (4s and 6s)
export function calculateBoundaries(delivery: Delivery, current: number = 0): number {
  if ((delivery.batterRuns === 4 || delivery.batterRuns === 6) && delivery.legal) {
    return current + 1;
  }
  return current;
}

// Check if over is complete (should be 6 legal balls in T20)
export function isOverComplete(over: OverState): boolean {
  return over.legalBalls >= 6 && over.status === 'in_progress';
}

// Calculate extras total for an over
export function calculateExtrasTotal(stats: OverStats): number {
  return stats.wides + stats.noBalls + stats.byes + stats.legByes + stats.penaltyRuns;
}

// Get extras breakdown by type
export function getExtrasBreakdown(stats: OverStats): Record<string, number> {
  return {
    wides: stats.wides,
    no_balls: stats.noBalls,
    byes: stats.byes,
    leg_byes: stats.legByes,
    penalty_runs: stats.penaltyRuns,
  };
}

// Check if bowling change is required (after over completion)
export function shouldChangeBowler(over: OverState): boolean {
  return isOverComplete(over);
}

// Get number of deliveries bowled in current over
export function getDeliveriesBowled(over: OverState): number {
  return over.deliveries;
}

// Calculate overs as decimal (for economy rate calculation)
export function calculateOversDecimal(legalBalls: number): number {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return overs + (balls / 6);
}

// Process delivery for over progression - returns updated state
export function processDeliveryInOver(delivery: Delivery, currentState: OverState): OverState {
  if (isOverComplete(currentState)) {
    return currentState;
  }

  const isLegal = isLegalDelivery(delivery);
  const newLegalBalls = isLegal ? currentState.legalBalls + 1 : currentState.legalBalls;

  // In T20, an over ends after 6 legal deliveries
  // Wide/no-ball deliveries don't count toward the 6-ball limit
  // but the ball must be rebowled

  return {
    ...currentState,
    deliveries: currentState.deliveries + 1,
    legalBalls: newLegalBalls,
    status: newLegalBalls >= 6 ? 'completed' : 'in_progress',
    lastBall: isLegal ? 'legal' : (delivery.extras.wides > 0 ? 'wide' : 'no_ball'),
  };
}

// Get current over number from ball count
export function getCurrentOver(ball: number): number {
  return Math.floor(ball / 6) + 1;
}

// Get position within over (0-5)
export function getPositionInOver(ball: number): number {
  return ball % 6;
}
