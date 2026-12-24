/**
 * Pure Match Lifecycle, Innings Transition & Derived Scorecard Engine.
 * ZERO I/O DEPENDENCIES — single authoritative source of truth for:
 *  - Legal match_status transitions
 *  - Innings/match completion & result computation
 *  - Canonical derived scorecards (batting, bowling, maidens, extras, FOW, partnerships, overs)
 */

import type { FormatConfig } from '../domain/FormatConfig';
import { T20_FORMAT } from '../domain/FormatConfig';

export type CanonicalMatchStatus =
  | 'scheduled'
  | 'ready'
  | 'toss_completed'
  | 'live'
  | 'innings_break'
  | 'super_over_pending'
  | 'super_over_in_progress'
  | 'interrupted'
  | 'completed'
  | 'abandoned'
  | 'no_result';

export type CanonicalResultType =
  | 'win_by_runs'
  | 'win_by_wickets'
  | 'tie'
  | 'draw'
  | 'no_result'
  | 'abandoned'
  | 'super_over';

const ALLOWED_MATCH_TRANSITIONS: Record<CanonicalMatchStatus, ReadonlyArray<CanonicalMatchStatus>> = {
  scheduled: ['ready', 'toss_completed', 'live', 'abandoned', 'no_result'],
  ready: ['toss_completed', 'live', 'abandoned', 'no_result'],
  toss_completed: ['live', 'interrupted', 'abandoned', 'no_result'],
  live: ['innings_break', 'interrupted', 'super_over_pending', 'completed', 'abandoned', 'no_result'],
  innings_break: ['live', 'interrupted', 'abandoned', 'no_result'],
  super_over_pending: ['super_over_in_progress', 'interrupted', 'completed', 'abandoned'],
  super_over_in_progress: ['completed', 'super_over_pending', 'interrupted', 'abandoned'],
  interrupted: ['live', 'innings_break', 'super_over_in_progress', 'completed', 'abandoned', 'no_result'],
  completed: [],
  abandoned: [],
  no_result: [],
};

export function isMatchTerminal(status: CanonicalMatchStatus): boolean {
  return status === 'completed' || status === 'abandoned' || status === 'no_result';
}

export function canTransitionMatchStatus(
  from: CanonicalMatchStatus,
  to: CanonicalMatchStatus
): boolean {
  if (from === to) return true;
  return ALLOWED_MATCH_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface ComputedMatchResult {
  resultType: CanonicalResultType;
  winnerTeamId: string | null;
  winningMargin: number | null;
  resultDescription: string;
}

export function computeLimitedOversResult(params: {
  firstInningsTeamId: string;
  firstInningsTeamName: string;
  firstInningsRuns: number;
  secondInningsTeamId: string;
  secondInningsTeamName: string;
  secondInningsRuns: number;
  secondInningsWickets: number;
  formatConfig?: FormatConfig;
}): ComputedMatchResult {
  const maxWickets = params.formatConfig?.maxWickets ?? T20_FORMAT.maxWickets;

  if (params.secondInningsRuns > params.firstInningsRuns) {
    const wicketsLeft = Math.max(0, maxWickets - params.secondInningsWickets);
    return {
      resultType: 'win_by_wickets',
      winnerTeamId: params.secondInningsTeamId,
      winningMargin: wicketsLeft,
      resultDescription: `${params.secondInningsTeamName} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`,
    };
  }

  if (params.firstInningsRuns > params.secondInningsRuns) {
    const runsMargin = params.firstInningsRuns - params.secondInningsRuns;
    return {
      resultType: 'win_by_runs',
      winnerTeamId: params.firstInningsTeamId,
      winningMargin: runsMargin,
      resultDescription: `${params.firstInningsTeamName} won by ${runsMargin} run${runsMargin === 1 ? '' : 's'}`,
    };
  }

  return {
    resultType: 'tie',
    winnerTeamId: null,
    winningMargin: 0,
    resultDescription: 'Match tied',
  };
}

export interface DeliveryLike {
  deliveryOrder: number;
  overNumber: number; // 1-based
  deliveryNumber: number; // 1-based
  legalBallInOver: number; // 0..6
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBatter: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  penaltyRuns: number;
  totalRuns: number;
  bowlerConcededRuns: number;
  isLegal: boolean;
  isFreeHit: boolean;
  wicket?: {
    dismissedPlayerId: string;
    dismissalType: string;
    fielderId: string | null;
    bowlerCredited: boolean;
  } | null;
}

export interface DerivedBatterRow {
  playerId: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface DerivedBowlerRow {
  playerId: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface DerivedOverSummary {
  overNumber: number;
  bowlerId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  isMaiden: boolean;
  deliveries: Array<{
    deliveryNumber: number;
    legalBallInOver: number;
    runsBatter: number;
    totalRuns: number;
    isLegal: boolean;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    wicket: string | null;
  }>;
}

export interface DerivedFallOfWicket {
  wicketNumber: number;
  dismissedPlayerId: string;
  dismissalType: string;
  scoreAtFall: number;
  over: string;
}

export interface DerivedPartnership {
  batter1Id: string;
  batter2Id: string;
  runs: number;
  balls: number;
  wicketNumber: number;
}

export interface DerivedInningsScorecard {
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    wides: number;
    no_balls: number;
    byes: number;
    leg_byes: number;
    penalty_runs: number;
    total: number;
  };
  batters: DerivedBatterRow[];
  bowlers: DerivedBowlerRow[];
  fallOfWickets: DerivedFallOfWicket[];
  partnerships: DerivedPartnership[];
  overSummaries: DerivedOverSummary[];
}

export function formatOversDisplay(legalBalls: number, ballsPerOver: number = 6): string {
  const safeBalls = Math.max(0, legalBalls);
  return `${Math.floor(safeBalls / ballsPerOver)}.${safeBalls % ballsPerOver}`;
}

/**
 * Derive a 100% consistent innings scorecard strictly from authoritative delivery rows.
 * Guaranteed to reconcile: sum(totalRuns) === totalRuns, sum(legalBalls) === legalBalls.
 */
export function deriveInningsScorecard(
  deliveries: DeliveryLike[],
  formatConfig: FormatConfig = T20_FORMAT
): DerivedInningsScorecard {
  const bpo = formatConfig.ballsPerOver;
  const ordered = [...deliveries].sort((a, b) => a.deliveryOrder - b.deliveryOrder);

  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  const extras = { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 };

  const battersMap = new Map<string, DerivedBatterRow>();
  const bowlersMap = new Map<string, DerivedBowlerRow>();
  const oversMap = new Map<number, DerivedOverSummary>();
  const fallOfWickets: DerivedFallOfWicket[] = [];
  const partnerships: DerivedPartnership[] = [];

  let activePartnership: { b1: string; b2: string; runs: number; balls: number } | null = null;

  const ensureBatter = (id: string) => {
    let row = battersMap.get(id);
    if (!row) {
      row = { playerId: id, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null };
      battersMap.set(id, row);
    }
    return row;
  };

  const ensureBowler = (id: string) => {
    let row = bowlersMap.get(id);
    if (!row) {
      row = {
        playerId: id,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      };
      bowlersMap.set(id, row);
    }
    return row;
  };

  for (const d of ordered) {
    totalRuns += d.totalRuns;
    if (d.isLegal) legalBalls += 1;
    extras.wides += d.wides;
    extras.no_balls += d.noBalls;
    extras.byes += d.byes;
    extras.leg_byes += d.legByes;
    extras.penalty_runs += d.penaltyRuns;
    extras.total += d.wides + d.noBalls + d.byes + d.legByes + d.penaltyRuns;

    // Batter stats (wide does not count as ball faced)
    const batter = ensureBatter(d.batterId);
    ensureBatter(d.nonStrikerId);
    batter.runs += d.runsBatter;
    if (d.wides === 0) batter.balls += 1;
    if (d.runsBatter === 4) batter.fours += 1;
    if (d.runsBatter === 6) batter.sixes += 1;

    // Bowler stats
    const bowler = ensureBowler(d.bowlerId);
    if (d.isLegal) bowler.legalBalls += 1;
    bowler.runsConceded += d.bowlerConcededRuns;
    bowler.wides += d.wides;
    bowler.noBalls += d.noBalls;
    if (d.wicket?.bowlerCredited) bowler.wickets += 1;

    // Over summary
    let overRow = oversMap.get(d.overNumber);
    if (!overRow) {
      overRow = {
        overNumber: d.overNumber,
        bowlerId: d.bowlerId,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        isMaiden: false,
        deliveries: [],
      };
      oversMap.set(d.overNumber, overRow);
    }
    overRow.runs += d.totalRuns;
    if (d.isLegal) overRow.legalBalls += 1;
    if (d.wicket && d.wicket.dismissalType !== 'retired_hurt') overRow.wickets += 1;
    overRow.deliveries.push({
      deliveryNumber: d.deliveryNumber,
      legalBallInOver: d.legalBallInOver,
      runsBatter: d.runsBatter,
      totalRuns: d.totalRuns,
      isLegal: d.isLegal,
      wides: d.wides,
      noBalls: d.noBalls,
      byes: d.byes,
      legByes: d.legByes,
      wicket: d.wicket ? d.wicket.dismissalType : null,
    });

    // Partnership tracking
    const pairKey = [d.batterId, d.nonStrikerId].sort().join(':');
    const currentKey = activePartnership
      ? [activePartnership.b1, activePartnership.b2].sort().join(':')
      : null;
    if (!activePartnership || currentKey !== pairKey) {
      activePartnership = { b1: d.batterId, b2: d.nonStrikerId, runs: 0, balls: 0 };
    }
    activePartnership.runs += d.totalRuns;
    if (d.isLegal) activePartnership.balls += 1;

    // Wicket & FOW
    if (d.wicket && d.wicket.dismissalType !== 'retired_hurt') {
      totalWickets += 1;
      const dismissed = ensureBatter(d.wicket.dismissedPlayerId);
      dismissed.isOut = true;
      dismissed.dismissal = d.wicket.dismissalType;
      fallOfWickets.push({
        wicketNumber: totalWickets,
        dismissedPlayerId: d.wicket.dismissedPlayerId,
        dismissalType: d.wicket.dismissalType,
        scoreAtFall: totalRuns,
        over: formatOversDisplay(legalBalls, bpo),
      });
      partnerships.push({
        batter1Id: activePartnership.b1,
        batter2Id: activePartnership.b2,
        runs: activePartnership.runs,
        balls: activePartnership.balls,
        wicketNumber: totalWickets,
      });
      activePartnership = null;
    }
  }

  if (activePartnership && (activePartnership.runs > 0 || activePartnership.balls > 0)) {
    partnerships.push({
      batter1Id: activePartnership.b1,
      batter2Id: activePartnership.b2,
      runs: activePartnership.runs,
      balls: activePartnership.balls,
      wicketNumber: totalWickets + 1,
    });
  }

  // Compute maidens & derived rates
  const overSummaries = Array.from(oversMap.values()).sort((a, b) => a.overNumber - b.overNumber);
  for (const ov of overSummaries) {
    if (ov.legalBalls === bpo && ov.runs === 0) {
      ov.isMaiden = true;
      const bw = bowlersMap.get(ov.bowlerId);
      if (bw) bw.maidens += 1;
    }
  }

  const batters = Array.from(battersMap.values()).map(b => ({
    ...b,
    strikeRate: b.balls > 0 ? Math.round((b.runs / b.balls) * 10000) / 100 : 0,
  }));

  const bowlers = Array.from(bowlersMap.values()).map(bw => {
    const oversDecimal = bw.legalBalls / bpo;
    return {
      ...bw,
      overs: formatOversDisplay(bw.legalBalls, bpo),
      economy: oversDecimal > 0 ? Math.round((bw.runsConceded / oversDecimal) * 100) / 100 : 0,
    };
  });

  const oversDecimal = legalBalls / bpo;
  return {
    totalRuns,
    totalWickets,
    legalBalls,
    overs: formatOversDisplay(legalBalls, bpo),
    runRate: oversDecimal > 0 ? Math.round((totalRuns / oversDecimal) * 100) / 100 : 0,
    extras,
    batters,
    bowlers,
    fallOfWickets,
    partnerships,
    overSummaries,
  };
}
