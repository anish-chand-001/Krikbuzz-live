/**
 * Target Calculation Domain Types and Functions
 * Pure domain types for cricket target/chase calculations
 * ZERO I/O DEPENDENCIES
 */

import type { Delivery } from './Delivery';
import type { FormatConfig } from './FormatConfig';

export interface TargetCalculation {
  firstInningsRuns: number;
  secondInningsTarget: number;
  requiredRate: number;
  runRate: number;
  ballsRemaining: number;
  oversRemaining: number;
  winProbability?: number;
  lossProbability?: number;
}

export interface ChasingStatus {
  runsRequired: number;
  ballsRemaining: number;
  requiredRate: number;
  currentRate: number;
  requiredOvers: number;
  remainingOvers: number;
  isWin: boolean;
  isTie: boolean;
  isLoss: boolean;
}

export interface MatchResult {
  winningTeamId: string;
  margin: number;
  resultType: 'runs' | 'wickets' | 'tie' | 'no_result' | 'dnb';
}

// Calculate target for second innings (standard 1 extra run)
export function calculateTarget(firstInningsRuns: number, powerplayBonus: number = 0): number {
  return firstInningsRuns + powerplayBonus + 1;
}

// Calculate run rate
export function calculateRunRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return (runs / balls) * 6;
}

// Calculate required run rate
export function calculateRequiredRunRate(runsRequired: number, ballsRemaining: number, ballsPerOver: number = 6): number {
  if (ballsRemaining <= 0) return 0;
  return runsRequired / (ballsRemaining / ballsPerOver);
}

// Calculate chasing status
export function calculateChasingStatus(
  currentRuns: number,
  targetRuns: number,
  currentWickets: number,
  ballsFaced: number,
  config?: FormatConfig
): ChasingStatus {
  const maxWickets = config?.maxWickets ?? 10;
  const maxBalls = config?.maxBalls ?? 120;
  const ballsPerOver = config?.ballsPerOver ?? 6;

  const ballsRemaining = maxBalls - ballsFaced;
  const runsRequired = targetRuns - currentRuns;
  const currentRate = calculateRunRate(currentRuns, ballsFaced);
  const requiredRate = calculateRequiredRunRate(runsRequired, ballsRemaining, ballsPerOver);

  return {
    runsRequired,
    ballsRemaining,
    requiredRate,
    currentRate,
    requiredOvers: runsRequired / (ballsRemaining / ballsPerOver) || 0,
    remainingOvers: ballsRemaining / ballsPerOver || 0,
    isWin: runsRequired <= 0,
    isTie: runsRequired === 1,
    isLoss: runsRequired > 1 && (ballsRemaining <= 0 || currentWickets >= maxWickets),
  };
}

// Calculate target for second innings from innings state
export function createTargetCalculation(
  firstInningsRuns: number,
  secondInningsCurrentRuns: number,
  secondInningsCurrentBalls: number,
  secondInningsCurrentWickets: number,
  config?: FormatConfig
): TargetCalculation {
  const maxBalls = config?.maxBalls ?? 120;
  const ballsPerOver = config?.ballsPerOver ?? 6;

  const targetRuns = calculateTarget(firstInningsRuns);
  const ballsRemaining = maxBalls - secondInningsCurrentBalls;
  const requiredRuns = targetRuns - secondInningsCurrentRuns;
  const requiredRate = calculateRequiredRunRate(requiredRuns, ballsRemaining, ballsPerOver);
  const currentRate = calculateRunRate(secondInningsCurrentRuns, secondInningsCurrentBalls);

  return {
    firstInningsRuns,
    secondInningsTarget: targetRuns,
    requiredRate,
    runRate: currentRate,
    ballsRemaining,
    oversRemaining: ballsRemaining / ballsPerOver,
  };
}

// Check if chasing team needs to win
export function needsToWin(target: number, currentScore: number): boolean {
  return currentScore < target;
}

// Check if chasing team has won
export function hasWon(target: number, currentScore: number, ballsRemaining: number): boolean {
  if (currentScore >= target) return true;
  // If all balls bowled and tie
  if (ballsRemaining <= 0 && currentScore === target) return true;
  return false;
}

// Check if chasing team has lost
export function hasLost(target: number, currentScore: number, wickets: number, config?: FormatConfig): boolean {
  const maxWickets = config?.maxWickets ?? 10;
  return wickets >= maxWickets && currentScore < target;
}

// Determine match winner
export function determineWinner(
  firstInningsRuns: number,
  secondInningsScore: number,
  secondInningsWickets: number,
  ballsRemaining: number,
  config?: FormatConfig
): MatchResult {
  const maxWickets = config?.maxWickets ?? 10;

  // Tie
  if (firstInningsRuns === secondInningsScore) {
    return {
      winningTeamId: '',
      margin: 0,
      resultType: 'tie',
    };
  }

  // Second innings won (chasing team wins by wickets remaining)
  if (secondInningsScore > firstInningsRuns) {
    return {
      winningTeamId: 'second_innings',
      margin: Math.max(0, maxWickets - secondInningsWickets),
      resultType: 'wickets',
    };
  }

  // Second innings lost (defending team wins by runs margin)
  if (secondInningsWickets >= maxWickets || ballsRemaining <= 0) {
    return {
      winningTeamId: 'first_innings',
      margin: firstInningsRuns - secondInningsScore,
      resultType: 'runs',
    };
  }

  // Default - match in progress or abandoned
  return {
    winningTeamId: '',
    margin: 0,
    resultType: 'no_result',
  };
}

// Calculate required run rate at any point
export function getRequiredRunRateAtFallOfWicket(
  target: number,
  currentScore: number,
  wicketsFall: number,
  ballsRemaining: number,
  config?: FormatConfig
): number {
  const maxWickets = config?.maxWickets ?? 10;
  const runsRequired = target - currentScore;
  const ballsPerOver = config?.ballsPerOver ?? 6;
  return calculateRequiredRunRate(runsRequired, ballsRemaining, ballsPerOver);
}

// Is this a high chase (target + 50 or more)
export function isHighChase(target: number, secondInningsScore: number): boolean {
  return target - secondInningsScore >= 50;
}

// Is this a low chase (target - 20 or less, and chasing)
export function isLowChase(target: number, secondInningsScore: number): boolean {
  const chaseMargin = target - secondInningsScore;
  return chaseMargin <= 20 && chaseMargin >= 0;
}

// Calculate projected score
export function projectScore(startRuns: number, startOvers: number, ballsRemaining: number, config?: FormatConfig): number {
  const ballsPerOver = config?.ballsPerOver ?? 6;
  // Project using current run rate
  const runsPerOver = startRuns / startOvers || 0;
  const projectedOvers = ballsRemaining / ballsPerOver;
  return startRuns + (runsPerOver * projectedOvers);
}

// Get extras breakdown for team
export function calculateTeamExtras(deliveries: Delivery[]): {
  wides: number;
  no_balls: number;
  byes: number;
  leg_byes: number;
  penalty_runs: number;
  total: number;
} {
  return deliveries.reduce(
    (acc, d) => ({
      wides: acc.wides + d.extras.wides,
      no_balls: acc.no_balls + d.extras.no_balls,
      byes: acc.byes + d.extras.byes,
      leg_byes: acc.leg_byes + d.extras.leg_byes,
      penalty_runs: acc.penalty_runs + d.extras.penalty_runs,
      total: acc.total + d.extras.total,
    }),
    { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 }
  );
}
