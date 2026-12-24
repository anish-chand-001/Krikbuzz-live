/**
 * Canonical Delivery Model
 * Pure domain types for cricket delivery representation
 * ZERO I/O DEPENDENCIES - No external imports beyond standard types
 */

export type ExtraType = 'wides' | 'no_balls' | 'byes' | 'leg_byes' | 'penalty_runs';

export interface Extras {
  wides: number;
  no_balls: number;
  byes: number;
  leg_byes: number;
  penalty_runs: number;
  total: number;
}

export interface DeliveryResult {
  runs: number;
  extras: string; // 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye'
}

export interface Wicket {
  kind: 'bowled' | 'caught' | 'caught_fielder' | 'caught_keeper' | 'lbw' | 'stumped' | 'run_out' | 'hit_wicket' | 'obstructing_the_field' | 'timed_out' | 'retired_hurt' | 'retired_out';
  batterId: string;
  bowlerId: string;
  fielderId?: string;
  description?: string;
}

export interface Delivery {
  id: string; // UUID
  matchId: string;
  inningsId: string;
  cycleNumber: number;
  streamEpoch: number;
  innings: number;
  seq: number;
  over: number;
  position: number; // ball position in over (1-6)
  legalBallInOver: number;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extras: Extras;
  totalRuns: number;
  bowlerConcededRuns: number;
  legal: boolean;
  isFreeHit: boolean;
  wicket: Wicket | null;
  occurredAt: string; // ISO timestamp
}

// Factory function for creating canonical delivery
export function createDelivery(input: {
  id: string;
  matchId: string;
  inningsId: string;
  cycleNumber: number;
  streamEpoch: number;
  innings: number;
  seq: number;
  over: number;
  position: number;
  legalBallInOver: number;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extras: Partial<Extras>;
  totalRuns: number;
  bowlerConcededRuns: number;
  legal: boolean;
  isFreeHit: boolean;
  wicket: Wicket | null;
  occurredAt: string;
}): Delivery {
  const extras: Extras = {
    wides: input.extras.wides ?? 0,
    no_balls: input.extras.no_balls ?? 0,
    byes: input.extras.byes ?? 0,
    leg_byes: input.extras.leg_byes ?? 0,
    penalty_runs: input.extras.penalty_runs ?? 0,
    total: (input.extras.wides ?? 0) +
            (input.extras.no_balls ?? 0) +
            (input.extras.byes ?? 0) +
            (input.extras.leg_byes ?? 0) +
            (input.extras.penalty_runs ?? 0),
  };

  return {
    id: input.id,
    matchId: input.matchId,
    inningsId: input.inningsId,
    cycleNumber: input.cycleNumber,
    streamEpoch: input.streamEpoch,
    innings: input.innings,
    seq: input.seq,
    over: input.over,
    position: input.position,
    legalBallInOver: input.legalBallInOver,
    batterId: input.batterId,
    nonStrikerId: input.nonStrikerId,
    bowlerId: input.bowlerId,
    batterRuns: input.batterRuns,
    extras,
    totalRuns: input.totalRuns,
    bowlerConcededRuns: input.bowlerConcededRuns,
    legal: input.legal,
    isFreeHit: input.isFreeHit,
    wicket: input.wicket,
    occurredAt: input.occurredAt,
  };
}

// Calculate total extras from extras object
export function calculateExtrasTotal(extras: Extras): number {
  return extras.wides + extras.no_balls + extras.byes + extras.leg_byes + extras.penalty_runs;
}

// Check if delivery is legal (counts toward over)
// Per CRICKET_ENGINE_AND_SIMULATOR.md line 113:
// `legal` = false when extras.wides > 0 or extras.noBalls > 0 or standalone administrative penalty; true otherwise.
// Byes and leg-byes DO count as legal balls per line 113 and Example 6/7.
// Penalty runs only make delivery illegal when standalone (per line 129, 168-170):
//   penalty_runs > 0 && legal === false && extras.noBalls === 0
// An on-ball penalty (legal === true with penalty_runs > 0) counts as legal ball.
export function isLegalDelivery(delivery: Delivery): boolean {
  // Wide or no-ball makes delivery illegal
  if (delivery.extras.wides > 0 || delivery.extras.no_balls > 0) {
    return false;
  }

  // Check for standalone administrative penalty (line 129, 168-170)
  // Standalone penalty: penalty_runs > 0, legal === false, no other extras/balls/wickets
  if (delivery.extras.penalty_runs > 0 &&
      !delivery.legal &&
      delivery.extras.wides === 0 &&
      delivery.extras.no_balls === 0 &&
      delivery.extras.byes === 0 &&
      delivery.extras.leg_byes === 0 &&
      delivery.wicket === null) {
    return false;
  }

  // Delivery is legal if the legal flag is true
  return delivery.legal;
}

// Get extra type string for a delivery
export function getExtraType(delivery: Delivery): 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye' {
  if (delivery.extras.wides > 0) return 'wide';
  if (delivery.extras.no_balls > 0) return 'no_ball';
  if (delivery.extras.byes > 0) return 'bye';
  if (delivery.extras.leg_byes > 0) return 'leg_bye';
  return 'none';
}

// Calculate strike rotation for next ball
// Strike rotates after: odd runs, wicket
// Strike does NOT rotate after: even runs, any extras, wide/no-ball
export function calculateStrikeRotation(current: {
  batterId: string;
  nonStrikerId: string;
  batterRuns: number; // Only runs from bat count for strike
  extras: Extras;
  wicket: Wicket | null;
  legal: boolean;
}): { newBatter: string; newNonStriker: string } {
  // For non-legal deliveries (wide/no-ball), strike stays the same
  if (!current.legal) {
    return { newBatter: current.batterId, newNonStriker: current.nonStrikerId };
  }

  // For wickets (excluding retired_hurt), the non-striker becomes the new striker
  if (current.wicket) {
    return { newBatter: current.nonStrikerId, newNonStriker: current.batterId };
  }

  // Strike rotates on odd runs from the bat
  if (current.batterRuns % 2 === 1) {
    return { newBatter: current.nonStrikerId, newNonStriker: current.batterId };
  }

  // Even runs keep the same striker
  return { newBatter: current.batterId, newNonStriker: current.nonStrikerId };
}
