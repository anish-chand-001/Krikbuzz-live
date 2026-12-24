/**
 * Match Domain Types and Lifecycle Engine
 * Pure domain types for cricket match lifecycle management
 * ZERO I/O DEPENDENCIES - No external imports beyond standard types
 */

import type { FormatConfig } from './FormatConfig';
import type { InningsState, InningsStatus } from './Innings';
import type { Delivery } from './Delivery';
import { isLegalDelivery } from './Delivery';
import {
  calculateTarget,
  determineWinner,
  calculateRequiredRunRate,
} from './Target';
import { needsFollowOn } from './Innings';
import { getOversFromBalls, getBallsRemaining } from './FormatConfig';
import { updateInningsWithDelivery, createInningsState, isInningsComplete } from './Innings';

// Match lifecycle state machine states
export type MatchLifecycleState =
  | 'SCHEDULED'        // Match created, teams assigned, ready to begin
  | 'READY'            // Teams and players confirmed, all pre-match checks passed
  | 'TOSS_COMPLETED'   // Toss performed, decision made (bat/field)
  | 'IN_PROGRESS'      // Match is actively in progress
  | 'INNINGS_BREAK'    // Between innings
  | 'SUPER_OVER_PENDING' // Super over needed
  | 'SUPER_OVER_IN_PROGRESS' // Super over active
  | 'COMPLETED'        // Match finished with result
  | 'ABANDONED'        // Match stopped (weather, etc.)
  | 'NO_RESULT';       // Match could not be completed

// Toss decision types
export type TossDecision = 'bat_first' | 'field_first';

// Match result types
export type MatchResultType =
  | 'won'
  | 'lost'
  | 'tie'
  | 'no_result'
  | 'abandoned';

// Domain event types
export type MatchDomainEvent =
  | { type: 'MATCH_SCHEDULED'; matchId: string; timestamp: string }
  | { type: 'MATCH_READY'; matchId: string; timestamp: string }
  | { type: 'TOSS_COMPLETED'; matchId: string; winningTeamId: string; decision: TossDecision; timestamp: string }
  | { type: 'MATCH_STARTED'; matchId: string; firstInningsTeamId: string; timestamp: string }
  | { type: 'INNINGS_COMPLETED'; matchId: string; inningsNumber: 1 | 2; winningTeamId: string; timestamp: string }
  | { type: 'MATCH_COMPLETED'; matchId: string; winnerTeamId: string; resultType: MatchResultType; timestamp: string }
  | { type: 'MATCH_ABANDONED'; matchId: string; reason: string; timestamp: string }
  | { type: 'INNINGS_STARTED'; matchId: string; inningsNumber: 1 | 2; battingTeamId: string; bowlingTeamId: string; timestamp: string }
  | { type: 'DELIVERY_PROCESSED'; matchId: string; inningsNumber: number; seq: number; timestamp: string }
  | { type: 'INNINGS_PAUSED'; matchId: string; inningsNumber: number; reason: string; timestamp: string };

// Toss information
export interface TossInfo {
  wonByTeamId: string;
  decision: TossDecision;
  timestamp: string;
}

// Player participation types
export interface PlayerParticipation {
  playerId: string;
  teamId: string;
  isCaptain: boolean;
  isWicketKeeper: boolean;
}

// Team assignment for match
export interface TeamAssignment {
  teamId: string;
  opponentTeamId: string;
}

// Match configuration
export interface MatchConfig {
  formatId: string;
  venue?: string;
  startDate?: string;
  matchNumber?: number;
  seriesId?: string;
}

// Match result
export interface MatchResult {
  winningTeamId: string;
  margin: number | string; // runs or wickets
  resultType: MatchResultType;
  target?: number;
  actualScore?: number;
}

// Main match aggregate state
export interface MatchState {
  // Identity
  matchId: string;

  // Configuration
  formatId: string;
  format?: FormatConfig;

  // Teams
  homeTeamId: string;
  awayTeamId: string;
  firstInningsTeamId?: string;  // Determined by toss
  secondInningsTeamId?: string;

  // Toss
  toss?: TossInfo;

  // Innings
  innings1?: InningsState;
  innings2?: InningsState;
  currentInningsNumber: 1 | 2 | 0; // 0 means not started

  // Match state
  state: MatchLifecycleState;

  // Results
  result?: MatchResult;

  // Domain events
  events: MatchDomainEvent[];

  // Metadata
  createdAt: string;
  updatedAt: string;
  version: number; // For optimistic concurrency
}

// Create initial match state
export function createMatchState(
  matchId: string,
  homeTeamId: string,
  awayTeamId: string,
  formatId: string,
  formatConfig: FormatConfig,
  createdAt: string = new Date().toISOString()
): MatchState {
  return {
    matchId,
    homeTeamId,
    awayTeamId,
    formatId,
    format: formatConfig,
    firstInningsTeamId: undefined,
    secondInningsTeamId: undefined,
    toss: undefined,
    innings1: undefined,
    innings2: undefined,
    currentInningsNumber: 0,
    state: 'SCHEDULED',
    result: undefined,
    events: [
      {
        type: 'MATCH_SCHEDULED',
        matchId,
        timestamp: createdAt,
      },
    ],
    createdAt,
    updatedAt: createdAt,
    version: 1,
  };
}

// ==================== State Machine Transitions ====================

/**
 * Transition match to READY state
 * Called when teams are confirmed and pre-match checks are complete
 */
export function setMatchReady(state: MatchState): MatchState {
  if (state.state !== 'SCHEDULED') {
    throw new Error(`Cannot transition from ${state.state} to READY`);
  }

  const newEvents: MatchDomainEvent[] = [
    ...state.events,
    {
      type: 'MATCH_READY',
      matchId: state.matchId,
      timestamp: new Date().toISOString(),
    },
  ];

  return {
    ...state,
    state: 'READY',
    events: newEvents,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Complete the toss
 * Returns the team that won the toss
 */
export function completeToss(
  state: MatchState,
  wonByTeamId: string,
  decision: TossDecision
): MatchState {
  if (state.state !== 'READY' && state.state !== 'SCHEDULED') {
    throw new Error(`Cannot complete toss from state ${state.state}`);
  }

  const firstInningsTeamId = decision === 'bat_first' ? wonByTeamId : (wonByTeamId === state.homeTeamId ? state.awayTeamId : state.homeTeamId);
  const secondInningsTeamId = (firstInningsTeamId === state.homeTeamId ? state.awayTeamId : state.homeTeamId);

  const newEvents: MatchDomainEvent[] = [
    ...state.events,
    {
      type: 'TOSS_COMPLETED',
      matchId: state.matchId,
      winningTeamId: wonByTeamId,
      decision,
      timestamp: new Date().toISOString(),
    },
  ];

  return {
    ...state,
    toss: {
      wonByTeamId,
      decision,
      timestamp: new Date().toISOString(),
    },
    firstInningsTeamId,
    secondInningsTeamId,
    state: 'TOSS_COMPLETED',
    events: newEvents,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Start the first innings
 */
export function startFirstInnings(state: MatchState): MatchState {
  if (state.state !== 'TOSS_COMPLETED' && state.state !== 'READY') {
    throw new Error(`Cannot start innings from state ${state.state}`);
  }

  const firstInningsTeamId = state.firstInningsTeamId!;
  const secondInningsTeamId = state.secondInningsTeamId!;

  // Create innings 1 state with initial batter (batter 1 and batter 2)
  // These would normally come from team selection
  const innings1 = createInningsState(1, firstInningsTeamId, secondInningsTeamId, 'batter1', 'batter2');

  const newEvents: MatchDomainEvent[] = [
    ...state.events,
    {
      type: 'INNINGS_STARTED',
      matchId: state.matchId,
      inningsNumber: 1,
      battingTeamId: firstInningsTeamId,
      bowlingTeamId: secondInningsTeamId,
      timestamp: new Date().toISOString(),
    },
    {
      type: 'MATCH_STARTED',
      matchId: state.matchId,
      firstInningsTeamId,
      timestamp: new Date().toISOString(),
    },
  ];

  return {
    ...state,
    innings1,
    currentInningsNumber: 1,
    state: 'IN_PROGRESS',
    events: newEvents,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Start the second innings
 * Sets target based on first innings score
 */
export function startSecondInnings(state: MatchState): MatchState {
  if (state.state !== 'INNINGS_BREAK') {
    throw new Error(`Cannot start second innings from state ${state.state}`);
  }

  if (!state.innings1 || state.innings1.status !== 'completed') {
    throw new Error('First innings must be completed before starting second innings');
  }

  const firstInningsTeamId = state.innings1.battingTeamId;
  const secondInningsTeamId = state.secondInningsTeamId!;
  const targetRuns = state.innings1.score + 1;

  // Create innings 2 state with target
  const innings2 = createInningsState(2, secondInningsTeamId, state.innings1.battingTeamId, 'batter1', 'batter2');

  // Apply target to innings 2 using helper functions
  const ballsRemaining = getBallsRemaining(innings2.balls, state.format!);
  const ballsPerOver = state.format?.ballsPerOver ?? 6;
  const requiredOvers = ballsRemaining !== null ? ballsRemaining / ballsPerOver : 0;
  const requiredRate = ballsRemaining !== null && ballsRemaining > 0
    ? calculateRequiredRunRate(targetRuns, requiredOvers)
    : 0;

  const innings2WithTarget = {
    ...innings2,
    requiredRuns: targetRuns,
    requiredOvers,
    requiredRate,
  };

  const newEvents: MatchDomainEvent[] = [
    ...state.events,
    {
      type: 'INNINGS_STARTED',
      matchId: state.matchId,
      inningsNumber: 2,
      battingTeamId: secondInningsTeamId,
      bowlingTeamId: firstInningsTeamId,
      timestamp: new Date().toISOString(),
    },
  ];

  return {
    ...state,
    innings2: innings2WithTarget,
    currentInningsNumber: 2,
    state: 'IN_PROGRESS',
    events: newEvents,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Process a delivery and update match state
 */
export function processDelivery(state: MatchState, delivery: Delivery): MatchState {
  const innings = state.currentInningsNumber === 1 ? state.innings1 : state.innings2;
  if (!innings) {
    throw new Error(`No innings found for innings number ${state.currentInningsNumber}`);
  }

  // Update innings with delivery using Innings module function
  const updatedInnings = updateInningsWithDelivery(delivery, innings);

  // Check for innings completion
  const isComplete = isInningsComplete(updatedInnings, state.format);

  let newState = state;
  let newEvents = [...state.events];

  // Update the innings
  if (state.currentInningsNumber === 1) {
    newState = { ...newState, innings1: updatedInnings };
  } else {
    newState = { ...newState, innings2: updatedInnings };
  }

  // Add delivery event
  newEvents.push({
    type: 'DELIVERY_PROCESSED',
    matchId: state.matchId,
    inningsNumber: delivery.innings,
    seq: delivery.seq,
    timestamp: delivery.occurredAt,
  });

  // Handle innings completion
  if (isComplete) {
    const inningsId = state.currentInningsNumber;
    const inningsData = inningsId === 1 ? state.innings1! : state.innings2!;

    newEvents.push({
      type: 'INNINGS_COMPLETED',
      matchId: state.matchId,
      inningsNumber: inningsId as 1 | 2,
      winningTeamId: inningsId === 1 ? state.secondInningsTeamId! : state.firstInningsTeamId!,
      timestamp: new Date().toISOString(),
    });

    // Check if second innings completed
    if (inningsId === 2) {
      // Determine final result
      const resultType = determineResultType(
        state.innings1!.score,
        inningsData.score,
        inningsData.wickets,
        state.format!
      );

      // Target is set for second innings via startSecondInnings
      const targetRuns = inningsData.requiredRuns!;

      newState = {
        ...newState,
        result: {
          winningTeamId: resultType === 'tie' ? '' : (inningsData.score >= targetRuns ? state.secondInningsTeamId! : state.firstInningsTeamId!),
          margin: inningsData.score >= targetRuns
            ? inningsData.score - targetRuns + 1
            : targetRuns - inningsData.score,
          resultType,
          target: targetRuns,
          actualScore: inningsData.score,
        },
        state: 'COMPLETED',
      };

      newEvents.push({
        type: 'MATCH_COMPLETED',
        matchId: state.matchId,
        winnerTeamId: newState.result!.winningTeamId,
        resultType,
        timestamp: new Date().toISOString(),
      });
    } else {
      // First innings completed - start second innings
      newState = {
        ...newState,
        state: 'INNINGS_BREAK',
      };
    }
  }

  return {
    ...newState,
    events: newEvents,
    updatedAt: new Date().toISOString(),
    version: state.version + 1,
  };
}

/**
 * Mark match as abandoned
 */
export function abandonMatch(state: MatchState, reason: string): MatchState {
  if (state.state === 'COMPLETED' || state.state === 'ABANDONED') {
    throw new Error(`Match already ${state.state.toLowerCase()}`);
  }

  const newEvents: MatchDomainEvent[] = [
    ...state.events,
    {
      type: 'MATCH_ABANDONED',
      matchId: state.matchId,
      reason,
      timestamp: new Date().toISOString(),
    },
  ];

  const result: MatchResult = {
    winningTeamId: '',
    margin: 0,
    resultType: 'abandoned',
  };

  return {
    ...state,
    state: 'ABANDONED',
    result,
    events: newEvents,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Declare no result (rare circumstances)
 */
export function declareNoResult(state: MatchState): MatchState {
  if (state.state === 'COMPLETED' || state.state === 'ABANDONED') {
    throw new Error(`Cannot declare no result from state ${state.state}`);
  }

  const result: MatchResult = {
    winningTeamId: '',
    margin: 0,
    resultType: 'no_result',
  };

  return {
    ...state,
    state: 'NO_RESULT',
    result,
    events: [
      ...state.events,
      {
        type: 'MATCH_COMPLETED',
        matchId: state.matchId,
        winnerTeamId: '',
        resultType: 'no_result',
        timestamp: new Date().toISOString(),
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

// ==================== Helper Functions ====================

/**
 * Determine match result type between first and second innings
 */
function determineResultType(
  firstInningsRuns: number,
  secondInningsRuns: number,
  secondInningsWickets: number,
  config: FormatConfig
): MatchResultType {
  // Tie
  if (firstInningsRuns === secondInningsRuns) {
    return 'tie';
  }

  // Second innings won (chased target)
  if (secondInningsRuns > firstInningsRuns) {
    return 'won';
  }

  // Second innings lost (all out or insufficient balls)
  if (secondInningsWickets >= config.maxWickets) {
    return 'lost';
  }

  // Second innings lost (ran out of balls)
  if (config.maxBalls !== null && secondInningsRuns < firstInningsRuns) {
    return 'lost';
  }

  // Default case - match in progress or abandoned
  return 'no_result';
}

// ==================== Transition Helpers ====================

/**
 * Check if match can start first innings
 */
export function canStartFirstInnings(state: MatchState): boolean {
  return (
    (state.state === 'TOSS_COMPLETED' || state.state === 'READY') &&
    state.firstInningsTeamId !== undefined
  );
}

/**
 * Check if match can start second innings after first is complete
 */
export function canStartSecondInnings(state: MatchState): boolean {
  if (state.state !== 'INNINGS_BREAK') {
    return false;
  }

  if (!state.innings1 || state.innings1.status !== 'completed') {
    return false;
  }

  return true;
}

/**
 * Check if match can continue (not completed/abandoned)
 */
export function canMatchContinue(state: MatchState): boolean {
  return !['COMPLETED', 'ABANDONED', 'NO_RESULT'].includes(state.state);
}

/**
 * Get current innings being played
 */
export function getCurrentInnings(state: MatchState): InningsState | undefined {
  return state.currentInningsNumber === 1 ? state.innings1 : state.innings2;
}

/**
 * Get the opposing team ID
 */
export function getOpposingTeamId(state: MatchState, teamId: string): string {
  return teamId === state.homeTeamId ? state.awayTeamId : state.homeTeamId;
}