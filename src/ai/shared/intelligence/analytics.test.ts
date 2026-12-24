import { describe, expect, it } from 'vitest';
import {
  buildInningsIntelligence,
  computeBatterVsBowler,
  computeMatchPhase,
  computePlayerComparison,
  computeRequiredRunRate,
  computeRunRate,
  computeStateHash,
  computeTeamComparison,
  computeTopScorers,
} from './analytics';
import { extractPlayersFromText, extractTeamsFromText, resolvePlayerByName } from './resolver';
import type { IntelligenceDeliveryFact, MatchIntelligenceSnapshot } from './types';

const IND = { id: 'team-ind', name: 'India XI', shortName: 'IND', position: 1 };
const AUS = { id: 'team-aus', name: 'Australia XI', shortName: 'AUS', position: 2 };

const playerNames = new Map<string, string>([
  ['p-virat', 'Virat Kohli'],
  ['p-rohit', 'Rohit Sharma'],
  ['p-gill', 'Shubman Gill'],
  ['p-starc', 'Mitchell Starc'],
  ['p-cummins', 'Pat Cummins'],
  ['p-marsh', 'Mitchell Marsh'],
]);
const playerTeams = new Map<string, string | null>([
  ['p-virat', 'team-ind'],
  ['p-rohit', 'team-ind'],
  ['p-gill', 'team-ind'],
  ['p-starc', 'team-aus'],
  ['p-cummins', 'team-aus'],
  ['p-marsh', 'team-aus'],
]);

function makeDelivery(overrides: Partial<IntelligenceDeliveryFact> & { deliveryOrder: number }): IntelligenceDeliveryFact {
  return {
    id: `d-${overrides.deliveryOrder}`,
    overNumber: Math.floor((overrides.deliveryOrder - 1) / 6) + 1,
    deliveryNumber: ((overrides.deliveryOrder - 1) % 6) + 1,
    legalBallInOver: ((overrides.deliveryOrder - 1) % 6) + 1,
    batterId: 'p-virat',
    batterName: 'Virat Kohli',
    nonStrikerId: 'p-rohit',
    nonStrikerName: 'Rohit Sharma',
    bowlerId: 'p-starc',
    bowlerName: 'Mitchell Starc',
    runsBatter: 1,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penaltyRuns: 0,
    totalRuns: 1,
    bowlerConcededRuns: 1,
    isLegal: true,
    isFreeHit: false,
    wicket: null,
    ...overrides,
  };
}

describe('Shared Cricket Intelligence — Analytics', () => {
  it('computes exact run rate and returns null for 0 legal balls (EVAL-AI-01, EVAL-AI-03)', () => {
    expect(computeRunRate(24, 17)).toBe(8.47);
    expect(computeRunRate(0, 0)).toBeNull();
    expect(computeRequiredRunRate(46, 30)).toBe(9.2);
    expect(computeRequiredRunRate(10, 0)).toBeNull();
    expect(computeRequiredRunRate(null, 30)).toBeNull();
  });

  it('classifies T20 phases accurately', () => {
    expect(computeMatchPhase('in_progress', 18, 120, 't20')).toBe('powerplay');
    expect(computeMatchPhase('in_progress', 60, 120, 't20')).toBe('middle');
    expect(computeMatchPhase('in_progress', 102, 120, 't20')).toBe('death');
    expect(computeMatchPhase('completed', 120, 120, 't20')).toBe('completed');
    expect(computeMatchPhase('not_started', 0, 120, 't20')).toBe('not_started');
  });

  it('respects canonical extras (wide run-out, no-ball + byes) — EVAL-AI-05, EVAL-AI-06', () => {
    const deliveries: IntelligenceDeliveryFact[] = [
      // Example 9: wide + run-out (bowler NOT credited)
      makeDelivery({
        deliveryOrder: 1,
        overNumber: 1,
        deliveryNumber: 1,
        legalBallInOver: 0,
        runsBatter: 0,
        wides: 2,
        totalRuns: 2,
        bowlerConcededRuns: 2,
        isLegal: false,
        wicket: {
          dismissedPlayerId: 'p-rohit',
          dismissedPlayerName: 'Rohit Sharma',
          dismissalType: 'run_out',
          fielderId: null,
          bowlerCredited: false,
        },
      }),
      // Example 10: no-ball + 2 byes => 3 team runs, 1 bowler conceded run
      makeDelivery({
        deliveryOrder: 2,
        overNumber: 1,
        deliveryNumber: 2,
        legalBallInOver: 0,
        batterId: 'p-virat',
        nonStrikerId: 'p-gill',
        runsBatter: 0,
        noBalls: 1,
        byes: 2,
        totalRuns: 3,
        bowlerConcededRuns: 1,
        isLegal: false,
        isFreeHit: false,
      }),
      // Legal 4
      makeDelivery({
        deliveryOrder: 3,
        overNumber: 1,
        deliveryNumber: 3,
        legalBallInOver: 1,
        batterId: 'p-virat',
        nonStrikerId: 'p-gill',
        runsBatter: 4,
        totalRuns: 4,
        bowlerConcededRuns: 4,
        isLegal: true,
        isFreeHit: true,
      }),
    ];

    const inn = buildInningsIntelligence({
      id: 'inn-1',
      inningsNumber: 1,
      status: 'in_progress',
      format: 't20',
      battingTeam: IND,
      bowlingTeam: AUS,
      target: null,
      deliveries,
      playerTeamMap: playerTeams,
      playerNameMap: playerNames,
    });

    expect(inn.totalRuns).toBe(9);
    expect(inn.totalWickets).toBe(1);
    expect(inn.legalBalls).toBe(1);
    expect(inn.overs).toBe('0.1');
    const starc = inn.bowlers.find(b => b.playerId === 'p-starc')!;
    expect(starc.wickets).toBe(0); // run-out on wide NOT credited to bowler
    expect(starc.runsConceded).toBe(7); // 2 (wide) + 1 (nb only) + 4 = 7
    expect(starc.wides).toBe(2);
    expect(starc.noBalls).toBe(1);
  });

  it('identifies tied top scorers properly (EVAL-AI-02)', () => {
    const deliveries: IntelligenceDeliveryFact[] = [
      makeDelivery({ deliveryOrder: 1, batterId: 'p-virat', batterName: 'Virat Kohli', runsBatter: 4, totalRuns: 4, bowlerConcededRuns: 4 }),
      makeDelivery({ deliveryOrder: 2, batterId: 'p-rohit', batterName: 'Rohit Sharma', runsBatter: 4, totalRuns: 4, bowlerConcededRuns: 4 }),
    ];
    const inn = buildInningsIntelligence({
      id: 'inn-1', inningsNumber: 1, status: 'in_progress', format: 't20',
      battingTeam: IND, bowlingTeam: AUS, target: null, deliveries,
      playerTeamMap: playerTeams, playerNameMap: playerNames,
    });
    const top = computeTopScorers(inn.batters);
    expect(top).toHaveLength(2);
    expect(top.map(b => b.name).sort()).toEqual(['Rohit Sharma', 'Virat Kohli']);
  });

  it('detects boundary bursts and dot-ball pressure accurately', () => {
    const burst = [1, 2, 3, 4, 5, 6].map(n =>
      makeDelivery({
        deliveryOrder: n,
        runsBatter: n <= 3 ? 4 : 1,
        totalRuns: n <= 3 ? 4 : 1,
        bowlerConcededRuns: n <= 3 ? 4 : 1,
      })
    );
    const inn = buildInningsIntelligence({
      id: 'inn-1', inningsNumber: 1, status: 'in_progress', format: 't20',
      battingTeam: IND, bowlingTeam: AUS, target: 180, deliveries: burst,
      playerTeamMap: playerTeams, playerNameMap: playerNames,
    });
    expect(inn.momentumSignals.some(s => s.type === 'boundary_burst')).toBe(true);
    expect(inn.momentumSignals.some(s => s.type === 'big_over')).toBe(true);
    expect(inn.lastCompletedOver?.overNumber).toBe(1);

    const h2h = computeBatterVsBowler(burst, 'p-virat', 'p-starc');
    expect(h2h?.runs).toBe(15);
    expect(h2h?.balls).toBe(6);
    expect(h2h?.sampleSizeNote).toBe('small_sample');
  });

  it('resolves exact, alias, fuzzy, and ambiguous player names cleanly', () => {
    const inn = buildInningsIntelligence({
      id: 'inn-1', inningsNumber: 1, status: 'in_progress', format: 't20',
      battingTeam: IND, bowlingTeam: AUS, target: 160,
      deliveries: [makeDelivery({ deliveryOrder: 1 })],
      playerTeamMap: playerTeams, playerNameMap: playerNames,
    });
    const snapshot: MatchIntelligenceSnapshot = {
      match: {
        id: 'demo', uuid: 'u-demo', name: 'IND vs AUS', format: 't20', source: 'simulator',
        status: 'live', cycleId: 'c-1', cycleNumber: 1, lastSeq: 1, venue: null, toss: null,
        result: null, startedAt: null, completedAt: null, updatedAt: new Date().toISOString(),
      },
      teams: [IND, AUS],
      squads: [
        { id: 'p-virat', fullName: 'Virat Kohli', teamId: 'team-ind', playingRole: 'batter', battingOrder: 3, isCaptain: false, isWicketkeeper: false },
        { id: 'p-starc', fullName: 'Mitchell Starc', teamId: 'team-aus', playingRole: 'bowler', battingOrder: 9, isCaptain: false, isWicketkeeper: false },
        { id: 'p-marsh', fullName: 'Mitchell Marsh', teamId: 'team-aus', playingRole: 'all_rounder', battingOrder: 3, isCaptain: false, isWicketkeeper: false },
      ],
      innings: [inn],
      currentInnings: inn,
      teamComparison: computeTeamComparison([IND, AUS], [inn], null),
      latestCommentary: [],
      stateHash: computeStateHash({ matchUuid: 'u-demo', cycleId: 'c-1', status: 'live', lastSeq: 1, innings: [inn] }),
      capturedAt: new Date().toISOString(),
    };

    expect(resolvePlayerByName(snapshot, 'virat').status).toBe('resolved');
    expect(resolvePlayerByName(snapshot, 'विराट').match?.name).toBe('Virat Kohli');
    expect(resolvePlayerByName(snapshot, 'Mitchell').status).toBe('ambiguous');
    expect(resolvePlayerByName(snapshot, 'Mitchell').candidates).toHaveLength(2);
    expect(extractPlayersFromText(snapshot, 'Virat ne kitne run banaye?').resolved[0].name).toBe('Virat Kohli');
    expect(extractTeamsFromText(snapshot, 'India vs Australia').length).toBe(2);

    const cmp = computePlayerComparison(snapshot, 'p-virat', 'p-starc');
    expect(cmp?.sampleSizeWarning).toContain('Small sample size');
  });
});
