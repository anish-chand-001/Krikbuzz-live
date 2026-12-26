import type { CanonicalMatchStatus } from '@/cricket/engine/matchLifecycle';

export type MatchPhase =
  | 'powerplay'
  | 'middle'
  | 'death'
  | 'not_started'
  | 'completed'
  | 'abandoned'
  | 'declared';

export interface IntelligenceTeam {
  id: string;
  name: string;
  shortName: string;
  position: number;
}

export interface IntelligencePlayer {
  id: string;
  fullName: string;
  teamId: string | null;
  playingRole: string;
  battingOrder: number | null;
  isCaptain: boolean;
  isWicketkeeper: boolean;
}

export interface IntelligenceDeliveryFact {
  id: string;
  deliveryOrder: number;
  overNumber: number; // 1-based
  deliveryNumber: number; // 1-based within over
  legalBallInOver: number; // 0..6
  batterId: string;
  batterName: string;
  nonStrikerId: string;
  nonStrikerName: string;
  bowlerId: string;
  bowlerName: string;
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
  wicket: {
    dismissedPlayerId: string;
    dismissedPlayerName: string;
    dismissalType: string;
    fielderId: string | null;
    bowlerCredited: boolean;
  } | null;
}

export interface BatterIntelligence {
  playerId: string;
  name: string;
  teamId: string | null;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  strikeRate: number | null;
  boundaryPct: number | null;
  recentRunsLast10: number;
  recentBallsLast10: number;
  isOut: boolean;
  dismissal: string | null;
  isAtCrease: boolean;
}

export interface BowlerIntelligence {
  playerId: string;
  name: string;
  teamId: string | null;
  legalBalls: number;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  dotBalls: number;
  dotBallPct: number | null;
  boundaryBallsConceded: number;
  boundaryPct: number | null;
  economy: number | null;
  recentRunsLast6: number;
  isCurrentBowler: boolean;
}

export interface BatterVsBowlerStats {
  batterId: string;
  batterName: string;
  bowlerId: string;
  bowlerName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  wickets: number;
  strikeRate: number | null;
  sampleSizeNote: 'sufficient' | 'small_sample' | 'no_data';
}

export interface OverIntelligence {
  overNumber: number;
  bowlerId: string;
  bowlerName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  wides: number;
  noBalls: number;
  dots: number;
  fours: number;
  sixes: number;
  isMaiden: boolean;
  deliveries: Array<{
    deliveryNumber: number;
    batterName: string;
    bowlerName: string;
    runsBatter: number;
    totalRuns: number;
    extras: number;
    isLegal: boolean;
    wicket: string | null;
    summary: string;
  }>;
}

export interface PartnershipIntelligence {
  batter1Id: string;
  batter1Name: string;
  batter2Id: string;
  batter2Name: string;
  runs: number;
  balls: number;
  wicketNumber: number;
  isCurrent: boolean;
  batter1Contribution: number;
  batter2Contribution: number;
}

export interface FallOfWicketIntelligence {
  wicketNumber: number;
  dismissedPlayerId: string;
  dismissedPlayerName: string;
  dismissalType: string;
  scoreAtFall: number;
  over: string;
}

export interface MomentumSignal {
  type:
    | 'scoring_acceleration'
    | 'consecutive_wickets'
    | 'dot_ball_pressure'
    | 'boundary_burst'
    | 'key_partnership'
    | 'required_rate_spike'
    | 'required_rate_ease'
    | 'big_over'
    | 'maiden_over';
  severity: 'low' | 'medium' | 'high';
  title: string;
  description: string;
  supportingStats: Record<string, number | string>;
  overNumber: number | null;
}

export interface MilestoneSignal {
  type:
    | 'batter_fifty'
    | 'batter_hundred'
    | 'bowler_three_for'
    | 'bowler_five_for'
    | 'partnership_fifty'
    | 'partnership_hundred'
    | 'team_milestone';
  label: string;
  entityName: string;
  value: number;
  inningsNumber: number;
}

export interface InningsIntelligence {
  id: string;
  inningsNumber: number;
  battingTeamId: string;
  battingTeamName: string;
  battingTeamShortName: string;
  bowlingTeamId: string;
  bowlingTeamName: string;
  bowlingTeamShortName: string;
  status: string;
  phase: MatchPhase;
  totalRuns: number;
  totalWickets: number;
  wicketsRemaining: number;
  legalBalls: number;
  maxBalls: number | null;
  overs: string;
  ballsPerOver: number;
  runRate: number | null;
  target: number | null;
  runsRemaining: number | null;
  ballsRemaining: number | null;
  oversRemaining: string | null;
  requiredRunRate: number | null;
  extras: {
    wides: number;
    no_balls: number;
    byes: number;
    leg_byes: number;
    penalty_runs: number;
    total: number;
  };
  batters: BatterIntelligence[];
  topScorers: BatterIntelligence[];
  bowlers: BowlerIntelligence[];
  topWicketTakers: BowlerIntelligence[];
  currentPartnership: PartnershipIntelligence | null;
  partnerships: PartnershipIntelligence[];
  fallOfWickets: FallOfWicketIntelligence[];
  overSummaries: OverIntelligence[];
  lastCompletedOver: OverIntelligence | null;
  recentOver: OverIntelligence | null;
  recentDeliveries: IntelligenceDeliveryFact[];
  allDeliveries?: IntelligenceDeliveryFact[];
  milestones?: MilestoneSignal[];
  recentWickets: FallOfWicketIntelligence[];
  currentBatters: BatterIntelligence[];
  currentBowler: BowlerIntelligence | null;
  nextOverCandidates: BowlerIntelligence[];
  momentumSignals: MomentumSignal[];
  recentScoringLast12Balls: {
    runs: number;
    legalBalls: number;
    wickets: number;
    fours: number;
    sixes: number;
    dots: number;
    runRate: number | null;
  };
}

export interface TeamComparisonSummary {
  teams: Array<{
    teamId: string;
    name: string;
    shortName: string;
    inningsNumber: number | null;
    runs: number | null;
    wicketsLost: number | null;
    wicketsRemaining: number | null;
    overs: string | null;
    runRate: number | null;
    boundariesFours: number;
    boundariesSixes: number;
    extrasConcededOrGained: number;
    recentRunRate: number | null;
    bestBatter: { name: string; runs: number; balls: number } | null;
    bestBowler: { name: string; wickets: number; runsConceded: number; overs: string } | null;
  }>;
  situation: string;
  leadingTeamShortName: string | null;
  comparisonBasis: 'two_innings' | 'single_innings_in_progress' | 'pre_match';
}

export interface PlayerComparisonResult {
  kind: 'batting' | 'bowling' | 'mixed';
  playerA: {
    playerId: string;
    name: string;
    inningsNumber: number;
    batting: BatterIntelligence | null;
    bowling: BowlerIntelligence | null;
  };
  playerB: {
    playerId: string;
    name: string;
    inningsNumber: number;
    batting: BatterIntelligence | null;
    bowling: BowlerIntelligence | null;
  };
  headToHead: BatterVsBowlerStats | null;
  sampleSizeWarning: string | null;
  summary: string;
}

export interface MatchIntelligenceSnapshot {
  match: {
    id: string; // publicId (e.g. 'demo')
    uuid: string;
    name: string;
    format: string;
    source: 'simulator' | 'provider';
    status: CanonicalMatchStatus;
    cycleId: string | null;
    cycleNumber: number | null;
    lastSeq: number;
    venue: { name: string; city: string | null; country: string | null; pitchType: string | null } | null;
    toss: { winnerTeamName: string; decision: string } | null;
    result: {
      resultType: string;
      winnerTeamId: string | null;
      winnerTeamName: string | null;
      winningMargin: number | null;
      resultDescription: string;
    } | null;
    startedAt: string | null;
    completedAt: string | null;
    updatedAt: string;
  };
  teams: IntelligenceTeam[];
  squads: IntelligencePlayer[];
  innings: InningsIntelligence[];
  currentInnings: InningsIntelligence | null;
  teamComparison: TeamComparisonSummary;
  latestCommentary: Array<{
    headline: string;
    text: string;
    category: string;
    createdAt: string;
  }>;
  stateHash: string;
  capturedAt: string;
  contextVersion?: string;
  freshness?: {
    ageMs: number;
    staleAfterMs: number;
    isStale: boolean;
    source: 'db' | 'cache';
  };
}

export interface HistoricalMatchSummary {
  matchId: string;
  matchName: string;
  format: string;
  status: string;
  completedAt: string | null;
  resultDescription: string | null;
  teams: Array<{ name: string; shortName: string; runs: number | null; wickets: number | null; overs: string | null }>;
  topScorers: Array<{ name: string; teamShortName: string; runs: number; balls: number; fours: number; sixes: number }>;
  topBowlers: Array<{ name: string; teamShortName: string; wickets: number; runsConceded: number; overs: string }>;
}

export interface EntityResolutionResult<T> {
  status: 'resolved' | 'ambiguous' | 'not_found';
  match: T | null;
  candidates: T[];
}
