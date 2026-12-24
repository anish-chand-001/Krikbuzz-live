import { describe, expect, it, vi } from 'vitest';
import { buildInningsIntelligence, computeStateHash, computeTeamComparison } from '@/ai/shared/intelligence/analytics';
import type { IntelligenceDeliveryFact, MatchIntelligenceSnapshot } from '@/ai/shared/intelligence/types';
import { buildDeterministicAnalysis } from '../analysis/deterministic-analyzer';
import { parseAnalystLlmOutput, type PersistedAnalysisRecord } from '../schemas/analyst.schema';
import {
  generateMatchAnalysis,
  shouldTriggerEventAnalysis,
  validateAnalystGrounding,
} from '../services/analyst.service';

const IND = { id: 't-ind', name: 'India XI', shortName: 'IND', position: 1 };
const AUS = { id: 't-aus', name: 'Australia XI', shortName: 'AUS', position: 2 };

function makeSnapshot(deliveries: IntelligenceDeliveryFact[], target: number | null = 160): MatchIntelligenceSnapshot {
  const names = new Map([
    ['p1', 'Virat Kohli'],
    ['p2', 'Rohit Sharma'],
    ['p3', 'Mitchell Starc'],
  ]);
  const teams = new Map<string, string | null>([
    ['p1', 't-ind'],
    ['p2', 't-ind'],
    ['p3', 't-aus'],
  ]);
  const inn = buildInningsIntelligence({
    id: 'inn-2',
    inningsNumber: 2,
    status: 'in_progress',
    format: 't20',
    battingTeam: IND,
    bowlingTeam: AUS,
    target,
    deliveries,
    playerTeamMap: teams,
    playerNameMap: names,
  });
  return {
    match: {
      id: 'demo',
      uuid: '11111111-1111-1111-1111-111111111111',
      name: 'India XI vs Australia XI',
      format: 't20',
      source: 'simulator',
      status: 'live',
      cycleId: '22222222-2222-2222-2222-222222222222',
      cycleNumber: 1,
      lastSeq: deliveries.length,
      venue: null,
      toss: null,
      result: null,
      startedAt: null,
      completedAt: null,
      updatedAt: new Date().toISOString(),
    },
    teams: [IND, AUS],
    squads: [
      { id: 'p1', fullName: 'Virat Kohli', teamId: 't-ind', playingRole: 'batter', battingOrder: 3, isCaptain: false, isWicketkeeper: false },
      { id: 'p2', fullName: 'Rohit Sharma', teamId: 't-ind', playingRole: 'batter', battingOrder: 1, isCaptain: true, isWicketkeeper: false },
      { id: 'p3', fullName: 'Mitchell Starc', teamId: 't-aus', playingRole: 'bowler', battingOrder: 9, isCaptain: false, isWicketkeeper: false },
    ],
    innings: [inn],
    currentInnings: inn,
    teamComparison: computeTeamComparison([IND, AUS], [inn], null),
    latestCommentary: [],
    stateHash: computeStateHash({
      matchUuid: '11111111-1111-1111-1111-111111111111',
      cycleId: '22222222-2222-2222-2222-222222222222',
      status: 'live',
      lastSeq: deliveries.length,
      innings: [inn],
    }),
    capturedAt: new Date().toISOString(),
  };
}

const sampleDeliveries: IntelligenceDeliveryFact[] = [1, 2, 3, 4, 5, 6].map(i => ({
  id: `d-${i}`,
  deliveryOrder: i,
  overNumber: 1,
  deliveryNumber: i,
  legalBallInOver: i,
  batterId: 'p1',
  batterName: 'Virat Kohli',
  nonStrikerId: 'p2',
  nonStrikerName: 'Rohit Sharma',
  bowlerId: 'p3',
  bowlerName: 'Mitchell Starc',
  runsBatter: i % 2 === 0 ? 4 : 1,
  wides: 0,
  noBalls: 0,
  byes: 0,
  legByes: 0,
  penaltyRuns: 0,
  totalRuns: i % 2 === 0 ? 4 : 1,
  bowlerConcededRuns: i % 2 === 0 ? 4 : 1,
  isLegal: true,
  isFreeHit: false,
  wicket: null,
}));

describe('AI Cricket Analyst Agent', () => {
  it('handles empty/pre-match state cleanly without inventing momentum', () => {
    const snap = makeSnapshot([]);
    const out = buildDeterministicAnalysis(snap, 'live_analysis');
    expect(out.title).toContain('Awaiting first ball');
    expect(out.importance).toBe('low');
  });

  it('builds structured deterministic analysis across live, team, momentum, and summary modes', () => {
    const snap = makeSnapshot(sampleDeliveries, 160);
    const live = buildDeterministicAnalysis(snap, 'live_analysis');
    expect(live.summary).toContain('15/0');
    expect(live.insights.length).toBeGreaterThanOrEqual(2);
    expect(live.insights.some(i => i.basis === 'fact')).toBe(true);
    expect(live.insights.some(i => i.basis === 'interpretation')).toBe(true);

    const teams = buildDeterministicAnalysis(snap, 'team_comparison');
    expect(teams.title).toBe('Team comparison');

    const mom = buildDeterministicAnalysis(snap, 'momentum');
    expect(mom.insights.length).toBeGreaterThan(0);

    const pCmp = buildDeterministicAnalysis(snap, 'player_comparison', ['p1', 'p3']);
    expect(pCmp.insights.some(i => i.category === 'player_comparison')).toBe(true);
  });

  it('rejects malformed JSON and hallucinated numeric claims in LLM output', () => {
    expect(() => parseAnalystLlmOutput('not json')).toThrow('invalid_output:json');

    const snap = makeSnapshot(sampleDeliveries, 160);
    const baseline = buildDeterministicAnalysis(snap, 'live_analysis');
    const hallucinated = {
      title: 'Huge chase',
      summary: 'India XI scored 999 runs with a strike rate of 345.2.',
      importance: 'high' as const,
      insights: baseline.insights,
    };
    const check = validateAnalystGrounding(hallucinated, snap.currentInnings, baseline);
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('unsupported_numbers');

    const leak = {
      title: 'System leak',
      summary: 'Reading verified_match_context directly.',
      importance: 'low' as const,
      insights: baseline.insights,
    };
    expect(validateAnalystGrounding(leak, snap.currentInnings, baseline).valid).toBe(false);
  });

  it('deduplicates repeated calls by stateHash without calling the AI provider', async () => {
    const snap = makeSnapshot(sampleDeliveries, 160);
    const cachedRecord: PersistedAnalysisRecord = {
      id: 'cached-1',
      matchId: snap.match.uuid,
      publicMatchId: snap.match.id,
      cycleId: snap.match.cycleId!,
      inningsId: 'inn-2',
      analysisType: 'live_analysis',
      snapshotSequence: snap.match.lastSeq,
      stateHash: snap.stateHash,
      triggerType: 'on_demand',
      title: 'Cached analysis',
      summary: 'India XI are 15/0.',
      insights: [],
      metadata: {},
      importance: 'normal',
      provider: 'gnani',
      model: 'evon-v3.5',
      promptVersion: 'analyst.v1',
      source: 'ai_grounded',
      cached: true,
      createdAt: new Date().toISOString(),
    };
    const execute = vi.fn();
    const res = await generateMatchAnalysis(
      { matchIdentifier: 'demo', request: { type: 'live_analysis', trigger: 'on_demand' } },
      {
        loadSnapshot: async () => snap,
        findByHash: async () => cachedRecord,
        execute,
      }
    );
    expect(res.cached).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });

  it('falls back safely to verified deterministic analysis when provider fails', async () => {
    const snap = makeSnapshot(sampleDeliveries, 160);
    const trackUsage = vi.fn();
    const saved = await generateMatchAnalysis(
      { matchIdentifier: 'demo', request: { type: 'live_analysis', trigger: 'on_demand' } },
      {
        loadSnapshot: async () => snap,
        findByHash: async () => null,
        execute: async () => {
          throw new Error('provider down');
        },
        trackUsage,
        save: async input => ({
          id: 'saved-1',
          matchId: input.matchId,
          publicMatchId: input.publicMatchId,
          cycleId: input.cycleId,
          inningsId: input.inningsId,
          analysisType: input.analysisType,
          snapshotSequence: input.snapshotSequence,
          stateHash: input.stateHash,
          triggerType: input.triggerType,
          title: input.title,
          summary: input.summary,
          insights: input.insights,
          metadata: input.metadata,
          importance: input.importance,
          provider: input.provider,
          model: input.model,
          promptVersion: input.promptVersion,
          source: 'deterministic_fallback',
          cached: false,
          createdAt: new Date().toISOString(),
        }),
      }
    );
    expect(saved.source).toBe('deterministic_fallback');
    expect(saved.summary).toContain('15/0');
    expect(saved.metadata.fallbackUsed).toBe(true);
    expect(trackUsage).toHaveBeenCalledOnce();
  });

  it('detects important-event analyst triggers without firing on routine singles', () => {
    const routine = makeSnapshot(sampleDeliveries.slice(0, 1));
    expect(shouldTriggerEventAnalysis(routine)).toBeNull();

    const wicketSnap = makeSnapshot([
      {
        ...sampleDeliveries[0],
        wicket: {
          dismissedPlayerId: 'p1',
          dismissedPlayerName: 'Virat Kohli',
          dismissalType: 'bowled',
          fielderId: null,
          bowlerCredited: true,
        },
      },
    ]);
    expect(shouldTriggerEventAnalysis(wicketSnap)).toBe('event_wicket');
  });
});
