import { describe, expect, it } from 'vitest';
import {
  computeHypotheticalScenario,
  parseHypotheticalScenario,
} from './scenario';
import type { MatchIntelligenceSnapshot } from './types';

function makeChaseSnapshot(): MatchIntelligenceSnapshot {
  return {
    match: {
      id: 'demo',
      uuid: '00000000-0000-4000-8000-000000000001',
      name: 'IND vs AUS',
      format: 't20',
      source: 'simulator',
      status: 'live',
      cycleId: '00000000-0000-4000-8000-000000000002',
      cycleNumber: 1,
      lastSeq: 120,
      venue: null,
      toss: null,
      result: null,
      startedAt: null,
      completedAt: null,
      updatedAt: new Date().toISOString(),
    },
    teams: [],
    squads: [],
    innings: [],
    currentInnings: {
      id: 'inn-2',
      inningsNumber: 2,
      battingTeamId: 't1',
      battingTeamName: 'India',
      battingTeamShortName: 'IND',
      bowlingTeamId: 't2',
      bowlingTeamName: 'Australia',
      bowlingTeamShortName: 'AUS',
      status: 'in_progress',
      phase: 'death',
      totalRuns: 150,
      totalWickets: 4,
      wicketsRemaining: 6,
      legalBalls: 96, // 16.0 overs
      maxBalls: 120,
      overs: '16.0',
      ballsPerOver: 6,
      runRate: 9.38,
      target: 200,
      runsRemaining: 50,
      ballsRemaining: 24,
      oversRemaining: '4.0',
      requiredRunRate: 12.5,
      extras: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
      batters: [],
      topScorers: [],
      bowlers: [],
      topWicketTakers: [],
      currentPartnership: null,
      partnerships: [],
      fallOfWickets: [],
      overSummaries: [],
      lastCompletedOver: null,
      recentOver: null,
      recentDeliveries: [],
      recentWickets: [],
      currentBatters: [],
      currentBowler: null,
      nextOverCandidates: [],
      momentumSignals: [],
      recentScoringLast12Balls: { runs: 20, legalBalls: 12, wickets: 0, fours: 2, sixes: 1, dots: 2, runRate: 10 },
    },
    teamComparison: { teams: [], situation: '', leadingTeamShortName: null, comparisonBasis: 'two_innings' },
    latestCommentary: [],
    stateHash: 'abc',
    capturedAt: new Date().toISOString(),
  };
}

describe('hypothetical scenario parser & calculator', () => {
  it('parses Hinglish next-over scenario accurately', () => {
    const parsed = parseHypotheticalScenario(
      'Agar next over mein 15 runs aaye toh required run rate kya hoga?'
    );
    expect(parsed).toEqual({ runsAdded: 15, legalBallsElapsed: 6, wicketsLost: 0 });
  });

  it('parses Devanagari scenario with Devanagari digits', () => {
    const parsed = parseHypotheticalScenario('अगर अगले ओवर में १२ रन आए तो RRR क्या होगा?');
    expect(parsed).toEqual({ runsAdded: 12, legalBallsElapsed: 6, wicketsLost: 0 });
  });

  it('parses English multi-over scenario with wickets', () => {
    const parsed = parseHypotheticalScenario('What if they score 24 runs in 2 overs and lose 1 wicket?');
    expect(parsed).toEqual({ runsAdded: 24, legalBallsElapsed: 12, wicketsLost: 1 });
  });

  it('returns null for normal non-hypothetical questions', () => {
    expect(parseHypotheticalScenario('What is the required run rate?')).toBeNull();
    expect(parseHypotheticalScenario('Kitne runs chahiye jeetne ke liye?')).toBeNull();
  });

  it('computes exact projected RRR without mutating source snapshot', () => {
    const snap = makeChaseSnapshot();
    const sim = computeHypotheticalScenario(snap, { runsAdded: 14, legalBallsElapsed: 6 });
    expect(sim.available).toBe(true);
    expect(sim.after.runs).toBe(164);
    expect(sim.after.runsRemaining).toBe(36);
    expect(sim.after.ballsRemaining).toBe(18);
    expect(sim.after.requiredRunRate).toBe(12);
    expect(sim.after.requiredRunRateDelta).toBe(-0.5);
    expect(snap.currentInnings?.totalRuns).toBe(150);
  });

  it('flags targetReached when hypothetical runs surpass target', () => {
    const snap = makeChaseSnapshot();
    const sim = computeHypotheticalScenario(snap, { runsAdded: 55, legalBallsElapsed: 12 });
    expect(sim.after.targetReached).toBe(true);
    expect(sim.after.runsRemaining).toBe(0);
    expect(sim.after.requiredRunRate).toBe(0);
  });
});
