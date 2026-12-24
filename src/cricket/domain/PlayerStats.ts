/**
 * Player Statistics Domain Types and Functions
 * Pure domain types for cricket player statistics
 * ZERO I/O DEPENDENCIES
 */

import type { Delivery } from './Delivery';
import { isLegalDelivery } from './Delivery';
import type { WicketKind } from './Wicket';
import { isBowlerCreditedWicket } from './Wicket';

export interface IndividualStats {
  playerId: string;
  name?: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number; // runs per 100 balls
  boundaries: number; // fours + sixes
}

export interface BowlingStats {
  playerId: string;
  name?: string;
  overs: number; // decimal, e.g., 10.3
  maidens: number;
  runs: number;
  wickets: number;
  economy: number; // runs per over
  extrasConceded: number;
  wides: number;
  no_balls: number;
  byes: number;
  leg_byes: number;
}

export interface TeamStats {
  teamId: string;
  name?: string;
  runs: number;
  wickets: number;
  overs: number;
  runRate: number;
  requiredRate?: number;
  extras: {
    wides: number;
    no_balls: number;
    byes: number;
    leg_byes: number;
    penalty_runs: number;
    total: number;
  };
}

export interface Partnership {
  batter1Id: string;
  batter1Name?: string;
  batter2Id: string;
  batter2Name?: string;
  runs: number;
  balls: number;
  strikeRate: number;
}

export interface FallOfWicket {
  batterId: string;
  over: number;
  ball: number;
  runs: number;
  wicketKind: WicketKind;
}

// Calculate batter statistics from deliveries
export function calculateBatterStats(delivery: Delivery, currentStats: IndividualStats | null = null): IndividualStats {
  if (!currentStats) {
    return {
      playerId: delivery.batterId,
      runs: delivery.batterRuns,
      balls: delivery.legal ? 1 : 0,
      fours: delivery.batterRuns === 4 && delivery.legal ? 1 : 0,
      sixes: delivery.batterRuns === 6 && delivery.legal ? 1 : 0,
      strikeRate: delivery.legal ? delivery.batterRuns * 100 : 0,
      boundaries: (delivery.batterRuns === 4 || delivery.batterRuns === 6) && delivery.legal ? 1 : 0,
    };
  }

  const balls = delivery.legal ? currentStats.balls + 1 : currentStats.balls;
  const runs = currentStats.runs + delivery.batterRuns;
  const fours = currentStats.fours + (delivery.batterRuns === 4 && delivery.legal ? 1 : 0);
  const sixes = currentStats.sixes + (delivery.batterRuns === 6 && delivery.legal ? 1 : 0);

  return {
    ...currentStats,
    runs,
    balls,
    fours,
    sixes,
    strikeRate: balls > 0 ? runs / balls * 100 : 0,
    boundaries: fours + sixes,
  };
}

// Calculate bowling statistics from deliveries
export function calculateBowlingStats(delivery: Delivery, currentStats: BowlingStats | null = null): BowlingStats {
  const isLegal = isLegalDelivery(delivery);
  const additionalOvers = isLegal ? 1 / 6 : 0;
  const conceded = delivery.bowlerConcededRuns;
  const bowlerWicket = isBowlerCreditedWicket(delivery.wicket) ? 1 : 0;

  if (!currentStats) {
    return {
      playerId: delivery.bowlerId,
      runs: conceded,
      overs: additionalOvers,
      maidens: 0,
      wickets: bowlerWicket,
      economy: additionalOvers > 0 ? conceded / additionalOvers : 0,
      extrasConceded: delivery.extras.wides + delivery.extras.no_balls,
      wides: delivery.extras.wides,
      no_balls: delivery.extras.no_balls,
      byes: delivery.extras.byes,
      leg_byes: delivery.extras.leg_byes,
    };
  }

  const totalOvers = currentStats.overs + additionalOvers;
  const totalRuns = currentStats.runs + conceded;
  const economy = totalOvers > 0 ? totalRuns / totalOvers : 0;

  return {
    ...currentStats,
    runs: totalRuns,
    overs: totalOvers,
    wickets: currentStats.wickets + bowlerWicket,
    economy,
    extrasConceded: currentStats.extrasConceded + delivery.extras.wides + delivery.extras.no_balls,
    wides: currentStats.wides + delivery.extras.wides,
    no_balls: currentStats.no_balls + delivery.extras.no_balls,
    byes: currentStats.byes + delivery.extras.byes,
    leg_byes: currentStats.leg_byes + delivery.extras.leg_byes,
  };
}

// Calculate team statistics from deliveries
export function calculateTeamStats(
  deliveries: Delivery[],
  teamId: string,
  isSecondInnings: boolean,
  target?: number,
  currentStats: TeamStats | null = null
): TeamStats {
  const teamDeliveries = deliveries.filter(d => d.batterId && d.innings === (isSecondInnings ? 2 : 1));

  const runs = teamDeliveries.reduce((sum, d) => sum + d.totalRuns, 0);
  const wickets = teamDeliveries.filter(d => d.wicket && (!d.wicket || d.wicket.kind !== 'retired_hurt')).length;

  const legalBalls = teamDeliveries.filter(d => d.legal).length;
  const overs = legalBalls / 6;
  const ballsRemaining = Math.max(0, 120 - legalBalls);
  const oversRemaining = ballsRemaining / 6;

  return {
    teamId,
    runs,
    wickets,
    overs,
    runRate: overs > 0 ? runs / overs : 0,
    requiredRate:
      target !== undefined && oversRemaining > 0
        ? Math.max(0, target - runs) / oversRemaining
        : undefined,
    extras: {
      wides: teamDeliveries.reduce((sum, d) => sum + d.extras.wides, 0),
      no_balls: teamDeliveries.reduce((sum, d) => sum + d.extras.no_balls, 0),
      byes: teamDeliveries.reduce((sum, d) => sum + d.extras.byes, 0),
      leg_byes: teamDeliveries.reduce((sum, d) => sum + d.extras.leg_byes, 0),
      penalty_runs: teamDeliveries.reduce((sum, d) => sum + d.extras.penalty_runs, 0),
      total: teamDeliveries.reduce((sum, d) => sum + d.extras.total, 0),
    },
  };
}

// Record fall of wicket
export function recordFallOfWicket(delivery: Delivery, scoreAtFall: number): FallOfWicket | null {
  if (!delivery.wicket || delivery.wicket.kind === 'retired_hurt') {
    return null;
  }

  return {
    batterId: delivery.batterId,
    over: delivery.over,
    ball: delivery.position,
    runs: scoreAtFall,
    wicketKind: delivery.wicket.kind,
  };
}

// Calculate overall match statistics
export interface MatchStats {
  totalRuns: number;
  totalWickets: number;
  totalOvers: number;
  runRate: number;
}

export function calculateMatchStats(deliveries: Delivery[]): MatchStats {
  const runs = deliveries.reduce((sum, d) => sum + d.totalRuns, 0);
  const wickets = deliveries.filter(d => d.wicket && d.wicket.kind !== 'retired_hurt').length;
  const legalBalls = deliveries.filter(d => d.legal).length;
  const overs = legalBalls / 6;

  return {
    totalRuns: runs,
    totalWickets: wickets,
    totalOvers: overs,
    runRate: runs / overs || 0,
  };
}

// Create new batter stats record
export function createBatterStats(playerId: string): IndividualStats {
  return {
    playerId,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0,
    boundaries: 0,
  };
}

// Create new bowling stats record
export function createBowlingStats(playerId: string): BowlingStats {
  return {
    playerId,
    runs: 0,
    overs: 0,
    maidens: 0,
    wickets: 0,
    economy: 0,
    extrasConceded: 0,
    wides: 0,
    no_balls: 0,
    byes: 0,
    leg_byes: 0,
  };
}