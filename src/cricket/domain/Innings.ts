/**
 * Innings Domain Types and Functions
 * Pure domain types for cricket innings lifecycle
 * ZERO I/O DEPENDENCIES
 */

import type { Delivery } from './Delivery';
import { isLegalDelivery } from './Delivery';
import type { FormatConfig } from './FormatConfig';

export interface InningsState {
  inningsNumber: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  score: number;
  wickets: number;
  balls: number;
  oversCompleted: number;
  requiredRuns?: number;
  requiredOvers?: number;
  requiredRate?: number;
  status: 'not_started' | 'in_progress' | 'completed' | 'follow_on_not_required' | 'rain_interrupted';
  strike: string; // batter on strike
  nonStrike: string; // batter off strike
  extrasConceded: {
    wides: number;
    no_balls: number;
    byes: number;
    leg_byes: number;
    penalty_runs: number;
  };
  fallOfWickets: Array<{
    batterId: string;
    scoreAtFall: number;
    over: number;
    wicketType: string;
  }>;
}

export interface InningsStatus {
  isComplete: boolean;
  target?: number;
  result?: 'won' | 'lost' | 'tie' | 'no_result';
  winnerId?: string;
  declaration?: boolean;
  retirement?: string[];
}

// Create initial innings state
export function createInningsState(
  inningsNumber: 1 | 2,
  battingTeamId: string,
  bowlingTeamId: string,
  strike: string,
  nonStrike: string
): InningsState {
  return {
    inningsNumber,
    battingTeamId,
    bowlingTeamId,
    score: 0,
    wickets: 0,
    balls: 0,
    oversCompleted: 0,
    status: 'not_started',
    strike,
    nonStrike,
    extrasConceded: {
      wides: 0,
      no_balls: 0,
      byes: 0,
      leg_byes: 0,
      penalty_runs: 0,
    },
    fallOfWickets: [],
  };
}

// Process delivery for strike rotation
// Strike rotates after:
// 1. Odd number of runs from the bat
// 2. Wicket falls (new batter comes in)
// 3. Wide or no-ball - NO strike rotation (they don't count as legal deliveries)
export function rotateStrike(
  delivery: Delivery,
  currentStrike: string,
  currentNonStrike: string,
  currentWickets: number,
  totalRuns: number
): { strike: string; nonStrike: string } {
  // Wide and no-ball do NOT rotate strike
  if (!isLegalDelivery(delivery)) {
    return { strike: currentStrike, nonStrike: currentNonStrike };
  }

  // Wicket fell - new batter comes in (striker remains if same wicket, otherwise non-striker)
  if (delivery.wicket && delivery.wicket.kind !== 'retired_hurt') {
    // The new batter faces the next ball from the same end
    // In standard cricket, if a wicket falls, the new batter takes the strike
    // unless the ball was played to the bowler's end (which is unusual)
    return { strike: currentNonStrike, nonStrike: currentStrike };
  }

  // Odd runs rotate strike
  if (delivery.batterRuns % 2 === 1) {
    return { strike: currentNonStrike, nonStrike: currentStrike };
  }

  // Even runs or no runs - strike stays
  return { strike: currentStrike, nonStrike: currentNonStrike };
}

// Update innings with delivery result
export function updateInningsWithDelivery(
  delivery: Delivery,
  current: InningsState
): InningsState {
  const isLegal = isLegalDelivery(delivery);
  const wickets = current.wickets + (delivery.wicket && delivery.wicket.kind !== 'retired_hurt' ? 1 : 0);

  // Update strike rotation for legal deliveries only
  const strikeRotation = isLegal
    ? rotateStrike(delivery, current.strike, current.nonStrike, wickets, current.score)
    : { strike: current.strike, nonStrike: current.nonStrike };

  // Update balls count (legal deliveries only)
  const balls = current.balls + (isLegal ? 1 : 0);

  // Update overs completed
  const oversCompleted = Math.floor(balls / 6);

  // Update extras
  const extras = {
    wides: current.extrasConceded.wides + delivery.extras.wides,
    no_balls: current.extrasConceded.no_balls + delivery.extras.no_balls,
    byes: current.extrasConceded.byes + delivery.extras.byes,
    leg_byes: current.extrasConceded.leg_byes + delivery.extras.leg_byes,
    penalty_runs: current.extrasConceded.penalty_runs + delivery.extras.penalty_runs,
  };

  // Record fall of wicket if applicable
  const fallOfWickets = delivery.wicket && delivery.wicket.kind !== 'retired_hurt'
    ? [
        ...current.fallOfWickets,
        {
          batterId: delivery.batterId,
          scoreAtFall: current.score + delivery.totalRuns,
          over: delivery.over,
          wicketType: delivery.wicket.kind,
        },
      ]
    : current.fallOfWickets;

  return {
    ...current,
    score: current.score + delivery.totalRuns,
    wickets,
    balls,
    oversCompleted,
    strike: strikeRotation.strike,
    nonStrike: strikeRotation.nonStrike,
    extrasConceded: extras,
    fallOfWickets,
  };
}

// Check if innings is complete (T20 format defaults for backward compatibility)
// Updated to support format-agnostic innings completion
export function isInningsComplete(
  state: InningsState,
  formatConfig?: FormatConfig
): boolean {
  // Use provided config or default to T20
  const config = formatConfig ?? {
    maxWickets: 10,
    maxBalls: 120,
    maxOvers: 20,
    ballsPerOver: 6,
    formatId: 't20',
    formatName: 'Twenty20',
  };

  // Wickets condition
  if (state.wickets >= config.maxWickets) {
    return true;
  }

  // Balls condition (null means unlimited - Test cricket)
  if (config.maxBalls !== null && state.balls >= config.maxBalls) {
    return true;
  }

  return false;
}

// Get innings status
export function getInningsStatus(state: InningsState): InningsStatus {
  if (!isInningsComplete(state)) {
    return { isComplete: false };
  }

  // Winner is determined by match logic (score comparison), not innings status
  // This function only indicates completion, not who won
  const ballsCompleted = state.balls;
  const overs = ballsCompleted / 6;

  return {
    isComplete: true,
    // winnerId is determined at match level - innings just shows it's over
    winnerId: undefined,
  };
}

// Transition innings to completed
export function completeInnings(
  state: InningsState,
  result: 'completed' | 'follow_on_not_required' | 'rain_interrupted'
): InningsState {
  return {
    ...state,
    status: result,
  };
}

// Set target for second innings (from first innings)
// Accepts optional format config for format-agnostic ball calculations
export function setTargetForSecondInnings(
  targetRuns: number,
  state: InningsState,
  formatConfig?: FormatConfig
): InningsState {
  if (state.inningsNumber !== 2) {
    return state;
  }

  const maxBalls = formatConfig?.maxBalls ?? 120;
  const ballsPerOver = formatConfig?.ballsPerOver ?? 6;

  const ballsRemaining = maxBalls - state.balls;
  const requiredRuns = targetRuns - state.score + 1;
  const requiredOvers = ballsRemaining / ballsPerOver;
  const requiredRate = requiredRuns / requiredOvers || 0;

  return {
    ...state,
    requiredRuns,
    requiredOvers,
    requiredRate,
  };
}

// Calculate run rate
export function calculateRunRate(runs: number, balls: number): number {
  if (balls === 0) return 0;
  return (runs / balls) * 6;
}

// Calculate required run rate
export function calculateRequiredRunRate(requiredRuns: number, requiredOvers: number): number {
  if (requiredOvers === 0) return 0;
  return requiredRuns / requiredOvers;
}

// Check if follow-on applies (teams are within 180 runs of each other)
// Follow-on only applies when the second innings target is HIGHER than the first innings score
// and the deficit is less than 180 runs
export function needsFollowOn(firstInningsScore: number, secondInningsTarget: number): boolean {
  // Team is already leading or tied - no follow-on needed
  if (firstInningsScore >= secondInningsTarget) {
    return false;
  }
  // Team is behind by less than 180 runs
  return firstInningsScore > 0 && (secondInningsTarget - firstInningsScore) < 180;
}

// Get current batting order position
export function getBattingPosition(state: InningsState): number {
  return state.balls + 1; // Next ball number
}

// Validate innings transition
export function canStartInnings(state: InningsState): boolean {
  return state.status === 'not_started';
}

// Check if match can continue (not abandoned/rain affected)
export function isMatchActive(state: InningsState): boolean {
  return state.status === 'in_progress';
}
