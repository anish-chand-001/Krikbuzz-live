/**
 * Client-safe API contract types mirroring existing Next.js Route Handlers:
 * - GET  /api/matches
 * - GET  /api/matches/:id/balls
 * - POST /api/auth/login
 * - POST /api/auth/signup
 */

export type MatchFormat = 't10' | 't20' | 'odi' | 't50' | 'test';

export type MatchStatus =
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

export interface MatchTeamSummary {
  id: string;
  name: string;
  shortName: string;
  logoUrl: string | null;
}

export interface MatchScoreSummary {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
}

export interface MatchSummary {
  id: string;
  matchUuid: string;
  matchName: string;
  cycleId: string | null;
  cycleNumber: number | null;
  lastSeq: number;
  format: MatchFormat;
  source: 'simulator' | 'provider';
  status: MatchStatus;
  currentInnings: number | null;
  teams: MatchTeamSummary[];
  battingTeamId: string | null;
  bowlingTeamId: string | null;
  target: number | null;
  score: MatchScoreSummary | null;
  scheduledStartAt: string | null;
  updatedAt: string;
}

export interface MatchesPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ListMatchesResponse {
  matches: MatchSummary[];
  pagination: MatchesPagination;
}

export interface BallEventPayload {
  id?: string;
  matchId?: string;
  publicMatchId?: string;
  seq?: number;
  overNumber?: number;
  deliveryNumber?: number;
  legalBallInOver?: number;
  runsBatter?: number;
  totalRuns?: number;
  isLegal?: boolean;
  isFreeHit?: boolean;
  extras?: {
    wides?: number;
    no_balls?: number;
    byes?: number;
    leg_byes?: number;
    penalty_runs?: number;
    total?: number;
  };
  wicket?: {
    dismissedPlayerId?: string;
    dismissalType?: string;
    fielderId?: string | null;
    bowlerCredited?: boolean;
  } | null;
  occurredAt?: string;
}

export interface MatchBallsResponse {
  balls: BallEventPayload[];
  lastSeq: number;
  nextCursor: number;
  hasMore: boolean;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: 'fan' | 'admin';
  createdAt: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Array<{ field?: string; reason?: string }>;
  };
}
