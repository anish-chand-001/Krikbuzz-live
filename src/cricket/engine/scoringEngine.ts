/**
 * Scoring Engine
 * Pure domain scoring logic
 * ZERO I/O DEPENDENCIES - No external imports beyond standard types
 */

import type { Delivery } from '../domain/Delivery';
import type { WicketKind } from '../domain/Wicket';
import { isLegalDelivery } from '../domain/Delivery';
import type { InningsState, InningsStatus } from '../domain/Innings';
import { T20_FORMAT, type FormatConfig } from '../domain/FormatConfig';

// Wicket type for imports
type Wicket = {
  kind: WicketKind;
  batterId: string;
  bowlerId: string;
  fielderId?: string;
  description?: string;
};

export interface ScoringContext {
  matchId: string;
  inningsId: string;
  inningsNumber: 1 | 2;
  teamId: string;
  target?: number;
  strikeBatterId: string;
  nonStrikeBatterId: string;
  bowlerId: string;
  currentOver: number;
  legalBallsInOver: number;
  totalRuns: number;
  totalWickets: number;
  totalLegalBalls: number;
  seq: number;
  isFreeHit: boolean;
  lastSeq: number;
}

export interface DeliveryResult {
  delivery: Delivery;
  scorecard: Scorecard;
  nextContext: ScoringContext | null;
}

export interface Scorecard {
  runs: number;
  wickets: number;
  legalBalls: number;
  oversCompleted: number;
  target?: number;
  runRate: number;
  requiredRate?: number;
  status: InningsStatus;
}

// Create initial scoring context
export function createScoringContext(params: {
  matchId: string;
  inningsId: string;
  inningsNumber: 1 | 2;
  teamId: string;
  target?: number;
  strikeBatterId: string;
  nonStrikeBatterId: string;
  bowlerId: string;
}): ScoringContext {
  return {
    matchId: params.matchId,
    inningsId: params.inningsId,
    inningsNumber: params.inningsNumber,
    teamId: params.teamId,
    target: params.target,
    strikeBatterId: params.strikeBatterId,
    nonStrikeBatterId: params.nonStrikeBatterId,
    bowlerId: params.bowlerId,
    currentOver: 0,
    legalBallsInOver: 0,
    totalRuns: 0,
    totalWickets: 0,
    totalLegalBalls: 0,
    seq: 0,
    isFreeHit: false,
    lastSeq: 0,
  };
}

// Validate delivery based on canonical delivery invariants and FormatConfig
export function validateDelivery(
  delivery: Delivery,
  context: ScoringContext,
  formatConfig: FormatConfig = T20_FORMAT
): { valid: boolean; reason?: string } {
  // Check sequence number
  if (delivery.seq <= context.lastSeq) {
    return { valid: false, reason: 'Sequence number must be greater than last delivery' };
  }

  // Check innings matches
  if (delivery.innings !== context.inningsNumber) {
    return { valid: false, reason: 'Delivery innings does not match context' };
  }

  // Check match ID matches
  if (delivery.matchId !== context.matchId) {
    return { valid: false, reason: 'Delivery match ID does not match context' };
  }

  // Check over progression
  if (delivery.over < context.currentOver) {
    return { valid: false, reason: 'Over cannot go backwards' };
  }

  // Check format over limit (null = unlimited overs, e.g. Test cricket)
  if (formatConfig.maxOvers !== null && delivery.over >= formatConfig.maxOvers) {
    return {
      valid: false,
      reason: `${formatConfig.formatName} format: over cannot exceed ${formatConfig.maxOvers - 1}`,
    };
  }

  // Check extras consistency
  const extrasTotal = delivery.extras.wides + delivery.extras.no_balls +
                       delivery.extras.byes + delivery.extras.leg_byes +
                       delivery.extras.penalty_runs;

  if (delivery.extras.total !== extrasTotal) {
    return { valid: false, reason: 'Extras total mismatch' };
  }

  // Check legal delivery extras
  if (delivery.legal && delivery.extras.wides > 0) {
    return { valid: false, reason: 'Legal delivery cannot have wides' };
  }
  if (delivery.legal && delivery.extras.no_balls > 0) {
    return { valid: false, reason: 'Legal delivery cannot have no-balls' };
  }

  // Check wicket validity
  if (delivery.wicket && delivery.wicket.kind === 'retired_hurt') {
    // Retired hurt - check no runs scored
    if (delivery.batterRuns !== 0) {
      return { valid: false, reason: 'Retired hurt batter cannot score runs' };
    }
  }

  return { valid: true };
}

// Process a delivery through the scoring engine
export function processDelivery(
  delivery: Delivery,
  context: ScoringContext,
  formatConfig: FormatConfig = T20_FORMAT
): DeliveryResult {
  // Validate delivery first
  const validation = validateDelivery(delivery, context, formatConfig);
  if (!validation.valid) {
    throw new Error(`Invalid delivery: ${validation.reason}`);
  }

  // Calculate new scores
  const newRuns = context.totalRuns + delivery.totalRuns;
  const newWickets =
    context.totalWickets + (delivery.wicket && delivery.wicket.kind !== 'retired_hurt' ? 1 : 0);
  const newLegalBalls = context.totalLegalBalls + (isLegalDelivery(delivery) ? 1 : 0);
  const newSeq = delivery.seq;

  // Calculate overs
  const ballsPerOver = formatConfig.ballsPerOver;
  const oversCompleted = Math.floor(newLegalBalls / ballsPerOver);
  const ballsInOver = newLegalBalls % ballsPerOver;

  // Calculate run rates
  const runRate = newLegalBalls > 0 ? newRuns / (newLegalBalls / ballsPerOver) : 0;

  let requiredRate: number | undefined;
  if (context.target && formatConfig.maxBalls !== null) {
    const runsNeeded = context.target - newRuns;
    const ballsRemaining = formatConfig.maxBalls - newLegalBalls;
    if (ballsRemaining > 0) {
      requiredRate = runsNeeded / (ballsRemaining / ballsPerOver);
    }
  }

  // Determine innings status using FormatConfig
  const isComplete =
    newWickets >= formatConfig.maxWickets ||
    Boolean(context.target && newRuns >= context.target) ||
    (formatConfig.maxBalls !== null && newLegalBalls >= formatConfig.maxBalls);

  const status: InningsStatus = {
    isComplete,
    target: context.target,
    result: isComplete
      ? (context.target && newRuns >= context.target ? 'won' : 'lost')
      : undefined,
  };

  // Calculate next context
  const nextContext: ScoringContext = {
    ...context,
    totalRuns: newRuns,
    totalWickets: newWickets,
    totalLegalBalls: newLegalBalls,
    seq: newSeq,
    lastSeq: newSeq,
    currentOver: delivery.over,
    legalBallsInOver: ballsInOver,
    isFreeHit: delivery.isFreeHit,
  };

  // Update strike rotation for legal deliveries
  if (isLegalDelivery(delivery)) {
    const runsForStrike = delivery.batterRuns % 2;
    
    if (runsForStrike === 1) {
      // Odd runs rotate strike
      nextContext.strikeBatterId = delivery.nonStrikerId;
      nextContext.nonStrikeBatterId = delivery.batterId;
    } else if (delivery.wicket) {
      // Wicket falls - non-striker becomes new striker
      nextContext.strikeBatterId = delivery.nonStrikerId;
      nextContext.nonStrikeBatterId = delivery.batterId;
    }
    // Even runs keep strike unchanged
  }

  // Build scorecard
  const scorecard: Scorecard = {
    runs: newRuns,
    wickets: newWickets,
    legalBalls: newLegalBalls,
    oversCompleted,
    target: context.target,
    runRate,
    requiredRate,
    status,
  };

  // Update delivery ID for match/innings
  const enrichedDelivery: Delivery = {
    ...delivery,
    inningsId: context.inningsId,
    innings: context.inningsNumber,
  };

  return {
    delivery: enrichedDelivery,
    scorecard,
    nextContext,
  };
}

// Apply delivery to innings state
export function applyDeliveryToInnings(
  innings: InningsState,
  delivery: Delivery
): InningsState {
  const newInnings: InningsState = { ...innings };

  // Add runs to innings total
  newInnings.score += delivery.totalRuns;

  // Update legal balls
  if (isLegalDelivery(delivery)) {
    newInnings.balls += 1;

    // Update overs completed
    const newLegalBalls = innings.balls + 1;
    newInnings.oversCompleted = Math.floor(newLegalBalls / 6);
  }

  // Update wickets (excluding retired_hurt)
  if (delivery.wicket && delivery.wicket.kind !== 'retired_hurt') {
    newInnings.wickets += 1;
  }

  // Update strike rotation for legal deliveries only
  if (isLegalDelivery(delivery)) {
    const runsForStrike = delivery.batterRuns % 2;

    if (runsForStrike === 1) {
      // Odd runs rotate strike
      const temp = newInnings.strike;
      newInnings.strike = newInnings.nonStrike;
      newInnings.nonStrike = temp;
    } else if (delivery.wicket) {
      // Wicket falls - non-striker becomes new striker, dismissed batter goes to non-striker
      const oldStrike = newInnings.strike;
      newInnings.strike = newInnings.nonStrike;
      newInnings.nonStrike = oldStrike;
    }
    // Even runs - keep strike unchanged
  }

  // Update extras
  newInnings.extrasConceded = {
    wides: innings.extrasConceded.wides + delivery.extras.wides,
    no_balls: innings.extrasConceded.no_balls + delivery.extras.no_balls,
    byes: innings.extrasConceded.byes + delivery.extras.byes,
    leg_byes: innings.extrasConceded.leg_byes + delivery.extras.leg_byes,
    penalty_runs: innings.extrasConceded.penalty_runs + delivery.extras.penalty_runs,
  };

  // Record fall of wicket if applicable
  if (delivery.wicket && delivery.wicket.kind !== 'retired_hurt') {
    newInnings.fallOfWickets.push({
      batterId: delivery.batterId,
      scoreAtFall: newInnings.score,
      over: delivery.over,
      wicketType: delivery.wicket.kind,
    });
  }

  // Check for all out
  if (newInnings.wickets >= 10) {
    newInnings.status = 'completed';
  }

  // Check if target reached (for 2nd innings)
  if (innings.requiredRuns && newInnings.score >= innings.requiredRuns) {
    newInnings.status = 'completed';
  }

  // Check for overs completion
  if (newInnings.balls >= 120) {
    newInnings.status = 'completed';
  }

  return newInnings;
}

// Calculate final scorecard for innings
export function calculateFinalScorecard(
  state: InningsState,
  formatConfig: FormatConfig = T20_FORMAT
): Scorecard {
  const ballsPerOver = formatConfig.ballsPerOver;
  const oversCompleted = state.oversCompleted;
  const runRate = state.balls > 0 ? state.score / (state.balls / ballsPerOver) : 0;

  let requiredRate: number | undefined;
  if (state.requiredRuns && formatConfig.maxBalls !== null) {
    const runsNeeded = state.requiredRuns - state.score;
    const ballsRemaining = formatConfig.maxBalls - state.balls;
    if (ballsRemaining > 0) {
      requiredRate = runsNeeded / (ballsRemaining / ballsPerOver);
    }
  }

  const isComplete = isInningsComplete(state, formatConfig);

  return {
    runs: state.score,
    wickets: state.wickets,
    legalBalls: state.balls,
    oversCompleted,
    target: state.requiredRuns,
    runRate,
    requiredRate,
    status: {
      isComplete,
      target: state.requiredRuns,
      result: isComplete
        ? state.requiredRuns && state.score >= state.requiredRuns
          ? 'won'
          : 'lost'
        : undefined,
    },
  };
}

// Check if innings is complete
export function isInningsComplete(
  state: InningsState,
  formatConfig: FormatConfig = T20_FORMAT
): boolean {
  if (state.wickets >= formatConfig.maxWickets) return true;
  if (formatConfig.maxBalls !== null && state.balls >= formatConfig.maxBalls) return true;
  if (state.status === 'completed') return true;
  if (state.requiredRuns && state.score >= state.requiredRuns) return true;
  return false;
}

// Get overs as string representation
export function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${overs}.${balls}`;
}

// Check if free hit is active (T20 special rule: delivery immediately after a no-ball)
export function isFreeHitActive(previousDeliveryHadNoBall: boolean): boolean {
  return previousDeliveryHadNoBall;
}

// Calculate extras total from extras object
export function calculateExtrasTotal(extras: {
  wides: number;
  no_balls: number;
  byes: number;
  leg_byes: number;
  penalty_runs: number;
}): number {
  return extras.wides + extras.no_balls + extras.byes + extras.leg_byes + extras.penalty_runs;
}
