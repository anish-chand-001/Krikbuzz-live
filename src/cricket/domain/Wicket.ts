/**
 * Wicket Domain Types and Functions
 * Pure domain types for cricket wicket handling
 * ZERO I/O DEPENDENCIES
 */

// Wicket kind types - no imports needed
export type WicketKind =
  | 'bowled'
  | 'caught'
  | 'caught_fielder'
  | 'caught_keeper'
  | 'lbw'
  | 'stumped'
  | 'run_out'
  | 'hit_wicket'
  | 'obstructing_the_field'
  | 'timed_out'
  | 'retired_hurt'
  | 'retired_out';

export interface WicketDetails {
  kind: WicketKind;
  batterId: string;
  bowlerId: string;
  fielderId?: string;
  description?: string;
  // For run_outs
  fielderWhoHit?: string;
  // For stumpings
  fielderWhoStumped?: string;
  // For retired cases
  retiredAt?: number; // ball number when retired
}

export interface Wicket {
  kind: WicketKind;
  batterId: string;
  bowlerId: string;
  fielderId?: string;
  description?: string;
}

// Check if wicket counts as dismissal
export function isDismissal(wicket: Wicket | null): boolean {
  return wicket !== null && wicket.kind !== 'retired_hurt';
}

// Check if wicket is caught
export function isCaught(wicket: Wicket | null): boolean {
  if (!wicket) return false;
  return wicket.kind === 'caught' || wicket.kind === 'caught_fielder' || wicket.kind === 'caught_keeper';
}

// Check if wicket is caught by keeper
export function isCaughtByKeeper(wicket: Wicket | null): boolean {
  if (!wicket) return false;
  return wicket.kind === 'caught_keeper';
}

// Check if wicket is caught by fielder
export function isCaughtByFielder(wicket: Wicket | null): boolean {
  if (!wicket) return false;
  return wicket.kind === 'caught' && wicket.fielderId !== undefined;
}

// Get wicket fielding team (opposite of batter's team)
export function getWicketFieldingTeam(wicket: Wicket | null, battingTeamId: string): string | null {
  if (!wicket || !isDismissal(wicket)) return null;
  return 'opponent'; // Wicket fielding team is the bowling team
}

// Validate wicket type combination with delivery result
export function validateWicketWithDelivery(wicket: Wicket | null, deliveryResult: string): boolean {
  if (!wicket) {
    return deliveryResult !== 'wicket';
  }

  if (deliveryResult === 'wicket') {
    return true; // Wicket expected
  }

  // Non-wicket deliveries shouldn't have kkk
  if (wicket) {
    return false;
  }

  return true;
}

// Format wicket description
export function formatWicketDescription(wicket: Wicket | null): string {
  if (!wicket) return '';

  const kindMap: Record<WicketKind, string> = {
    bowled: 'bowled',
    caught: 'caught',
    caught_fielder: 'caught',
    caught_keeper: 'caught',
    lbw: 'lbw',
    stumped: 'stumped',
    run_out: 'run out',
    hit_wicket: 'hit wicket',
    obstructing_the_field: 'obstructing the field',
    timed_out: 'timed out',
    retired_hurt: 'retired out',
    retired_out: 'retired out',
  };

  let desc = kindMap[wicket.kind];

  if (wicket.kind === 'caught_fielder' && wicket.fielderId) {
    desc = `caught by ${wicket.fielderId}`;
  } else if (wicket.kind === 'caught_keeper' || wicket.kind === 'caught') {
    desc = 'caught';
  } else if (wicket.kind === 'run_out' && wicket.description) {
    desc = `run out (${wicket.description})`;
  }

  return desc;
}

// Check if wicket is valid for free-hit delivery (T20/ODI playing conditions)
export function isValidWicketOnFreeHit(wicket: Wicket | null): boolean {
  if (!wicket) return true;

  // On a free hit a batter may only be dismissed by run_out or obstructing_the_field.
  // retired_hurt is not a dismissal.
  const validOnFreeHit: WicketKind[] = ['run_out', 'obstructing_the_field', 'retired_hurt'];

  return validOnFreeHit.includes(wicket.kind);
}

// Check if dismissal is credited to the bowler's wickets tally
export function isBowlerCreditedWicket(wicket: Wicket | null): boolean {
  if (!wicket) return false;
  const credited: WicketKind[] = [
    'bowled',
    'caught',
    'caught_fielder',
    'caught_keeper',
    'lbw',
    'stumped',
    'hit_wicket',
  ];
  return credited.includes(wicket.kind);
}

// Check if delivery results in wicket
export function resultsInWicket(wicket: Wicket | null): boolean {
  if (!wicket) return false;
  return wicket.kind !== 'retired_hurt';
}
