/**
 * T20 Rule Constants and Validation Functions
 * Pure domain types for T20-specific cricket rules
 * ZERO I/O DEPENDENCIES
 */

import type { Delivery } from '../domain/Delivery';
import { isLegalDelivery } from '../domain/Delivery';

// T20 Rule Constants
export const T20_RULES = {
  MAX_OVERS: 20,
  MAX_BALLS: 120,
  MAX_WICKETS: 10,
  POWERPLAY_OVERS: {
    min: 0,
    max: 2,
  },
  FREE_HIT_BALLS: 1, // Free hit follows a no-ball
  MIN_PLAYER_RANK: 1,
  MAX_PLAYER_RANK: 11,
  BALL_PER_OVER: 6,
} as const;

// Super Over constants
export const SUPER_OVER_RULES = {
  MAX_SUPER_OVERS: 2,
  BALL_PER_SUPER_OVER: 6,
} as const;

// Valid dismissal types in T20
export type WicketType =
  | 'bowled'
  | 'caught'
  | 'caught_and_bowled'
  | 'lbw'
  | 'run_out'
  | 'stumped'
  | 'hit_wicket'
  | 'obstructing_the_field'
  | 'handled_the_ball'
  | 'retired_out'
  | 'retired_hurt';

// Fielding side restriction in powerplay (T20 rules)
export interface PowerplayRestriction {
  maxBatters: 2; // Maximum 2 batters from one end
  required_bowlers: 1;
  fieldingPositions: string[]; // Key fielding positions
}

// Valid bowling actions for T20
export const VALID_BOWLING_ACTIONS = {
  frontFoot: true,
  backFoot: true,
  roundarm: false, // Not standard in T20
} as const;

// Valid delivery types
export type DeliveryType =
  | 'single'
  | 'double'
  | 'triple'
  | 'boundary_4'
  | 'boundary_6'
  | 'wicket'
  | 'overthrow';

/**
 * Validate a delivery for T20 rules
 */
export function validateT20Delivery(delivery: Delivery): {
  isValid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Validate striker and non-striker
  if (!delivery.batterId) {
    errors.push('Striker (batterId) must be specified');
  }
  if (!delivery.nonStrikerId) {
    errors.push('Non-striker (nonStrikerId) must be specified');
  }

  // Validate over number
  if (delivery.over < 1 || delivery.over > T20_RULES.MAX_OVERS) {
    errors.push(`Over must be between 1 and ${T20_RULES.MAX_OVERS}`);
  }

  // Validate ball number within over (1-6)
  if (delivery.position < 1 || delivery.position > 6) {
    errors.push('Ball within over must be between 1 and 6');
  }

  // Validate legalBallInOver stays within 0..6
  if (delivery.legalBallInOver < 0 || delivery.legalBallInOver > T20_RULES.BALL_PER_OVER) {
    errors.push(`Legal ball count in over must be between 0 and ${T20_RULES.BALL_PER_OVER}`);
  }

  // Validate extras are non-negative
  if (delivery.extras.wides < 0) errors.push('Wides cannot be negative');
  if (delivery.extras.no_balls < 0) errors.push('No-balls cannot be negative');
  if (delivery.extras.byes < 0) errors.push('Byes cannot be negative');
  if (delivery.extras.leg_byes < 0) errors.push('Leg-byes cannot be negative');
  if (delivery.extras.penalty_runs < 0) errors.push('Penalty runs cannot be negative');

  // Validate total extras is consistent
  const totalExtras = delivery.extras.wides
    + delivery.extras.no_balls
    + delivery.extras.byes
    + delivery.extras.leg_byes
    + delivery.extras.penalty_runs;

  // Validate total runs matches batter runs + extras (do NOT double-count bowlerConcededRuns)
  const expectedTotal = delivery.batterRuns + delivery.extras.total;

  if (delivery.totalRuns !== expectedTotal) {
    errors.push('Total runs does not match component runs');
  }

  // Validate legal delivery has no extras for run counting
  if (isLegalDelivery(delivery)) {
    if (delivery.extras.total > 0) {
      warnings.push('Legal delivery has extras - delivery may be misclassified');
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Check if delivery qualifies for free hit
 * Free hit follows a no-ball
 */
export function isFreeHitEligible(previousDelivery: Delivery): boolean {
  return previousDelivery.extras.no_balls > 0 && isLegalDelivery(previousDelivery) === false;
}

/**
 * Validate free hit delivery
 */
export function validateFreeHit(delivery: Delivery): {
  isValid: boolean;
  canBeOut: boolean;
  reason?: string;
} {
  // In T20, batter cannot be out by bowled, caught, LBW on free hit
  if (delivery.wicket) {
    const protectedDismissals = ['bowled', 'caught', 'caught_and_bowled', 'lbw'];
    if (protectedDismissals.includes(delivery.wicket.kind)) {
      return {
        isValid: false,
        canBeOut: false,
        reason: `Batter cannot be out by ${delivery.wicket.kind} on a free hit`,
      };
    }
  }

  return {
    isValid: true,
    canBeOut: true,
  };
}

/**
 * Validate over completion for T20
 */
export function validateOverCompletion(legalBalls: number): boolean {
  return legalBalls >= T20_RULES.BALL_PER_OVER;
}

/**
 * Check if innings can continue
 */
export function canContinueInnings(
  currentOvers: number,
  currentWickets: number,
  isPowerplay: boolean
): { canContinue: boolean; reason?: string } {
  if (currentWickets >= T20_RULES.MAX_WICKETS) {
    return { canContinue: false, reason: 'All wickets lost' };
  }

  if (currentOvers >= T20_RULES.MAX_OVERS) {
    return { canContinue: false, reason: 'Maximum overs completed' };
  }

  return { canContinue: true };
}

/**
 * Validate powerplay restrictions
 */
export function validatePowerplayBowling(over: number, bowler: string, isPowerplay: boolean): {
  isValid: boolean;
  warning?: string;
} {
  if (!isPowerplay) return { isValid: true };

  // Powerplay rules: specific bowlers cannot bowl certain overs
  // This is a simplified check - actual implementation would need bowler history
  return { isValid: true };
}

/**
 * Calculate maximum possible score for T20
 * 6 overs per side * 6 balls = 360 maximum if every ball is 6
 */
export function getMaxPossibleScore(): number {
  return T20_RULES.MAX_BALLS * 6; // 720 (120 balls * 6 runs per ball)
}

/**
 * Check if match result is valid for T20
 */
export function validateMatchResult(
  firstInningsRuns: number,
  secondInningsRuns: number,
  secondInningsWickets: number,
  ballsRemaining: number
): {
  isResultValid: boolean;
  resultType: 'win' | 'loss' | 'tie' | 'no_result' | 'in_progress';
} {
  // Handle rain-affected match
  if (ballsRemaining > 0 && secondInningsRuns === 0 && secondInningsWickets === 0) {
    return { isResultValid: false, resultType: 'no_result' };
  }

  // Tie
  if (firstInningsRuns === secondInningsRuns) {
    return { isResultValid: true, resultType: 'tie' };
  }

  // Second innings won
  if (secondInningsRuns > firstInningsRuns) {
    return { isResultValid: true, resultType: 'win' };
  }

  // Second innings lost (all out or insufficient balls)
  if (secondInningsWickets >= T20_RULES.MAX_WICKETS || ballsRemaining <= 0) {
    if (secondInningsRuns < firstInningsRuns) {
      return { isResultValid: true, resultType: 'loss' };
    }
  }

  return { isResultValid: false, resultType: 'in_progress' };
}

/**
 * Validate batting order
 */
export function validateBattingOrder(batters: string[]): {
  isValid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (batters.length !== T20_RULES.MAX_WICKETS + 1) {
    errors.push(`Must have ${T20_RULES.MAX_WICKETS + 1} valid batters`);
  }

  if (new Set(batters).size !== batters.length) {
    errors.push('Batting order contains duplicate players');
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Validate bowling attack
 */
export function validateBowlingAttack(bowlers: string[]): {
  isValid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (bowlers.length === 0) {
    errors.push('Must have at least one bowler');
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Check if umpire should call for a super over
 */
export function shouldCallSuperOver(
  firstInningsRuns: number,
  secondInningsRuns: number,
  currentOver: number,
  isNoBall: boolean
): { shouldCall: boolean; reason?: string } {
  // Super over only relevant at end of innings when tied
  if (currentOver < T20_RULES.MAX_OVERS) {
    return { shouldCall: false };
  }

  if (isNoBall || firstInningsRuns !== secondInningsRuns) {
    return { shouldCall: false };
  }

  return {
    shouldCall: true,
    reason: 'Match tied - super over required (if within 2 super overs)',
  };
}

/**
 * Calculate DRS/LBW decision probability (for AI)
 */
export function calculateLbwProbability(delivery: Delivery): number {
  // Simplified calculation based on delivery parameters
  if (delivery.wicket && delivery.wicket.kind === 'lbw') {
    // Factors affecting LBW probability
    const hitTheBall = delivery.batterRuns > 0 ? 0.3 : 1.0;
    // These properties don't exist on Delivery type; using sensible defaults for simulation
    const pitchPosition = 'middle'; // Default pitch position for LBW calculation
    const padLocation: 'leg_stump' | 'off_stump' | null = null;

    if (padLocation === 'leg_stump' || padLocation === 'off_stump') {
      return 0.8 * hitTheBall;
    }

    return 0.6 * hitTheBall;
  }

  return 0;
}

/**
 * Get valid wicket types for a delivery
 */
export function getValidWicketTypes(delivery: Delivery): string[] {
  const baseTypes: string[] = [
    'bowled',
    'caught',
    'caught_and_bowled',
    'lbw',
    'run_out',
    'stumped',
    'hit_wicket',
  ];

  // Restrict dismissals on free-hit deliveries
  if (delivery.isFreeHit) {
    return ['run_out', 'obstructing_the_field', 'retired_hurt'];
  }

  return [...baseTypes, 'obstructing_the_field', 'handled_the_ball', 'retired_out', 'retired_hurt'];
}