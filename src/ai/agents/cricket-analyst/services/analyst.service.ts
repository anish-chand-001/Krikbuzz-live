import { createHash } from 'node:crypto';
import { AiExecutor } from '@/ai/core/ai.executor';
import { AiExecutionError } from '@/ai/core/ai.errors';
import type { AiGenerationRequest, AiGenerationResult } from '@/ai/core/ai.types';
import { GnaniProvider } from '@/ai/providers/gnani-provider';
import { computePlayerComparison } from '@/ai/shared/intelligence/analytics';
import { getMatchIntelligenceSnapshot } from '@/ai/shared/intelligence/cricket-intelligence.service';
import type { MatchIntelligenceSnapshot } from '@/ai/shared/intelligence/types';
import {
  collectSupportedNumbers,
  containsSystemLeak,
  findUnsupportedNumbers,
} from '@/ai/shared/reliability/prompt-guard';
import { recordAiUsage } from '@/ai/shared/reliability/usage-tracker';
import { logger } from '@/lib/logger';
import { buildDeterministicAnalysis } from '../analysis/deterministic-analyzer';
import { ANALYST_PROMPT_VERSION, ANALYST_SYSTEM_PROMPT, buildAnalystUserPrompt } from '../prompts/analyst.prompts';
import {
  findAnalysisByStateHash,
  listMatchAnalyses,
  saveAnalysis,
} from '../repositories/analyst.repo';
import {
  parseAnalystLlmOutput,
  type AnalystLlmOutput,
  type AnalystRequest,
  type AnalystTrigger,
  type AnalystType,
  type PersistedAnalysisRecord,
} from '../schemas/analyst.schema';

const defaultProvider = new GnaniProvider();
const defaultExecutor = new AiExecutor({ provider: defaultProvider, timeoutMs: 7_000, maxConcurrent: 2 });

export type AnalystExecutorFn = (req: AiGenerationRequest) => Promise<AiGenerationResult>;

export interface AnalystServiceDeps {
  loadSnapshot?: typeof getMatchIntelligenceSnapshot;
  execute?: AnalystExecutorFn;
  findByHash?: typeof findAnalysisByStateHash;
  save?: typeof saveAnalysis;
  trackUsage?: typeof recordAiUsage;
  skipAiProvider?: boolean;
}

function buildCompactAnalystContext(
  snapshot: MatchIntelligenceSnapshot,
  options: { playerIds?: string[]; inningsNumber?: number } = {}
) {
  const inn =
    (options.inningsNumber
      ? snapshot.innings.find(i => i.inningsNumber === options.inningsNumber)
      : undefined) ?? snapshot.currentInnings;
  const playerComparison =
    options.playerIds && options.playerIds.length === 2
      ? computePlayerComparison(snapshot, options.playerIds[0], options.playerIds[1])
      : null;
  const selectedIds = new Set(options.playerIds ?? []);
  return {
    match: {
      id: snapshot.match.id,
      name: snapshot.match.name,
      format: snapshot.match.format,
      status: snapshot.match.status,
      toss: snapshot.match.toss,
      venue: snapshot.match.venue?.name ?? null,
      result: snapshot.match.result?.resultDescription ?? null,
    },
    teams: snapshot.teams.map(t => ({ name: t.name, shortName: t.shortName })),
    inningsOverview: snapshot.innings.map(i => ({
      inningsNumber: i.inningsNumber,
      battingTeam: i.battingTeamShortName,
      runs: i.totalRuns,
      wickets: i.totalWickets,
      overs: i.overs,
      runRate: i.runRate,
      target: i.target,
    })),
    currentInnings: inn
      ? {
          inningsNumber: inn.inningsNumber,
          battingTeam: inn.battingTeamName,
          bowlingTeam: inn.bowlingTeamName,
          phase: inn.phase,
          score: `${inn.totalRuns}/${inn.totalWickets}`,
          runs: inn.totalRuns,
          wickets: inn.totalWickets,
          wicketsRemaining: inn.wicketsRemaining,
          overs: inn.overs,
          legalBalls: inn.legalBalls,
          runRate: inn.runRate,
          target: inn.target,
          runsRemaining: inn.runsRemaining,
          ballsRemaining: inn.ballsRemaining,
          requiredRunRate: inn.requiredRunRate,
          extras: inn.extras,
          topBatters: [...inn.batters]
            .sort((a, b) => (selectedIds.has(b.playerId) ? 1 : 0) - (selectedIds.has(a.playerId) ? 1 : 0) || b.runs - a.runs)
            .slice(0, 6)
            .map(b => ({
              name: b.name,
              runs: b.runs,
              balls: b.balls,
              fours: b.fours,
              sixes: b.sixes,
              strikeRate: b.strikeRate,
              isOut: b.isOut,
            })),
          topBowlers: [...inn.bowlers]
            .sort((a, b) => (selectedIds.has(b.playerId) ? 1 : 0) - (selectedIds.has(a.playerId) ? 1 : 0) || b.wickets - a.wickets)
            .slice(0, 6)
            .map(bw => ({
              name: bw.name,
              overs: bw.overs,
              runsConceded: bw.runsConceded,
              wickets: bw.wickets,
              economy: bw.economy,
              dotBallPct: bw.dotBallPct,
            })),
          partnership: inn.currentPartnership
            ? {
                batters: [inn.currentPartnership.batter1Name, inn.currentPartnership.batter2Name],
                runs: inn.currentPartnership.runs,
                balls: inn.currentPartnership.balls,
              }
            : null,
          milestones: (inn.milestones ?? []).map(m => m.label),
          momentumSignals: inn.momentumSignals.map(s => ({
            title: s.title,
            description: s.description,
            supportingStats: s.supportingStats,
          })),
          recentScoringLast12Balls: inn.recentScoringLast12Balls,
        }
      : null,
    playerComparison,
    teamComparison: snapshot.teamComparison,
  };
}

export function validateAnalystGrounding(
  output: AnalystLlmOutput,
  compactContext: unknown,
  baseline: AnalystLlmOutput
): { valid: boolean; reason?: string } {
  const combined = `${output.title} ${output.summary} ${output.insights.map(i => `${i.title} ${i.explanation}`).join(' ')}`;
  if (containsSystemLeak(combined)) {
    return { valid: false, reason: 'system_leak' };
  }
  const supported = collectSupportedNumbers({ compactContext, baseline });
  // Allow structural list ordinals 1-6 inside prose safely only if grounded; strict check catches fabricated stats
  const unsupported = findUnsupportedNumbers(combined, supported, ['1', '2', '3', '4', '6', '10', '12', '20']);
  if (unsupported.length > 0) {
    return { valid: false, reason: `unsupported_numbers:${unsupported.slice(0, 5).join(',')}` };
  }
  return { valid: true };
}

/**
 * Determine whether an analyst refresh is warranted by an important event.
 * Avoids calling Gnani on every delivery.
 */
export function shouldTriggerEventAnalysis(
  snapshot: MatchIntelligenceSnapshot
): AnalystTrigger | null {
  const inn = snapshot.currentInnings;
  if (!inn) return null;
  if (snapshot.match.status === 'completed') return 'match_complete';
  if (inn.status === 'completed') return 'innings_complete';
  const lastBall = inn.recentDeliveries.at(-1);
  if (!lastBall) return null;
  if (lastBall.wicket) return 'event_wicket';
  if (inn.momentumSignals.some(s => s.type === 'required_rate_spike' || s.type === 'required_rate_ease')) {
    return 'event_rate_shift';
  }
  const batter = inn.batters.find(b => b.playerId === lastBall.batterId);
  if (
    batter &&
    ((batter.runs >= 100 && batter.runs - lastBall.runsBatter < 100) ||
      (batter.runs >= 50 && batter.runs - lastBall.runsBatter < 50))
  ) {
    return 'event_milestone';
  }
  if (inn.momentumSignals.some(s => s.type === 'consecutive_wickets' || s.type === 'boundary_burst')) {
    return 'event_milestone';
  }
  if (lastBall.isLegal && inn.legalBalls > 0 && inn.legalBalls % (inn.ballsPerOver * 2) === 0) {
    return 'periodic';
  }
  return null;
}

export async function generateMatchAnalysis(
  params: {
    matchIdentifier: string;
    userId?: string;
    request: AnalystRequest;
  },
  deps: AnalystServiceDeps = {}
): Promise<PersistedAnalysisRecord> {
  const loadSnapshot = deps.loadSnapshot ?? getMatchIntelligenceSnapshot;
  const execute = deps.execute ?? defaultExecutor.execute.bind(defaultExecutor);
  const findByHash = deps.findByHash ?? findAnalysisByStateHash;
  const save = deps.save ?? saveAnalysis;
  const trackUsage = deps.trackUsage ?? recordAiUsage;

  const snapshot = await loadSnapshot(params.matchIdentifier);
  if (!snapshot.match.cycleId) {
    throw new AiExecutionError('provider_error', 'Match has no active cycle to analyze.', false);
  }

  const extraParts: string[] = [];
  if (params.request.playerIds?.length) extraParts.push(params.request.playerIds.slice().sort().join(':'));
  if (params.request.inningsNumber) extraParts.push(`inn${params.request.inningsNumber}`);
  const extraKey = extraParts.join('|');
  const stateHash = extraKey
    ? createHash('sha256').update(`${snapshot.stateHash}:${extraKey}`).digest('hex')
    : snapshot.stateHash;

  // Deduplication: return cached analysis for the exact same match state (zero Gnani credits!)
  if (!params.request.force) {
    const cached = await findByHash({
      matchId: snapshot.match.uuid,
      cycleId: snapshot.match.cycleId,
      analysisType: params.request.type,
      stateHash,
      publicMatchId: snapshot.match.id,
    });
    if (cached) return cached;
  }

  const baseline = buildDeterministicAnalysis(
    snapshot,
    params.request.type,
    params.request.playerIds,
    params.request.inningsNumber
  );
  const inn =
    (params.request.inningsNumber
      ? snapshot.innings.find(i => i.inningsNumber === params.request.inningsNumber)
      : undefined) ?? snapshot.currentInnings;
  const hasPlayableData = Boolean(inn && (inn.legalBalls > 0 || inn.totalRuns > 0 || inn.totalWickets > 0));

  // Protect credits: never call Gnani when there is no recorded play yet
  if (!hasPlayableData || deps.skipAiProvider) {
    return save({
      matchId: snapshot.match.uuid,
      publicMatchId: snapshot.match.id,
      cycleId: snapshot.match.cycleId,
      inningsId: inn?.id ?? null,
      analysisType: params.request.type,
      snapshotSequence: snapshot.match.lastSeq,
      stateHash,
      triggerType: params.request.trigger,
      title: baseline.title,
      summary: baseline.summary,
      insights: baseline.insights,
      metadata: {
        matchStatus: snapshot.match.status,
        inningsNumber: inn?.inningsNumber ?? null,
        overs: inn?.overs ?? null,
        source: 'deterministic_only',
        capturedAt: snapshot.capturedAt,
      },
      importance: baseline.importance,
      provider: 'deterministic',
      model: 'cricket-engine-v1',
      promptVersion: ANALYST_PROMPT_VERSION,
      accountLabel: 'none',
      contextVersion: snapshot.contextVersion ?? '2.0',
      sequenceStart: Math.max(0, snapshot.match.lastSeq - (inn?.recentDeliveries.length ?? 0)),
      sequenceEnd: snapshot.match.lastSeq,
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      forceOverwrite: Boolean(params.request.force),
    });
  }

  const compactContext = buildCompactAnalystContext(snapshot, {
    playerIds: params.request.playerIds,
    inningsNumber: params.request.inningsNumber,
  });
  const requestId = `analyst:${snapshot.match.id}:${params.request.type}:${snapshot.match.lastSeq}`;
  const start = Date.now();

  let finalOutput: AnalystLlmOutput = baseline;
  let provider = 'deterministic';
  let model = 'cricket-engine-v1';
  let accountLabel = 'none';
  let latencyMs: number | null = Date.now() - start;
  let inputTokens: number | null = 0;
  let outputTokens: number | null = 0;
  let fallbackUsed = false;
  let fallbackReason: string | null = null;

  try {
    const generation = await execute({
      systemPrompt: ANALYST_SYSTEM_PROMPT,
      prompt: buildAnalystUserPrompt({
        analysisType: params.request.type,
        compactContext,
        baseline,
      }),
      requestId,
      maxTokens: 1400,
      temperature: 0.25,
      reasoningEffort: 'none',
      responseFormat: 'json_object',
    });

    const parsed = parseAnalystLlmOutput(generation.text);
    const grounding = validateAnalystGrounding(parsed, compactContext, baseline);
    if (!grounding.valid) {
      throw new AiExecutionError('invalid_output', `Analyst output failed grounding (${grounding.reason}).`, false);
    }

    finalOutput = parsed;
    provider = generation.provider;
    model = generation.model;
    accountLabel = generation.accountLabel;
    latencyMs = generation.latencyMs;
    inputTokens = generation.usage?.promptTokens ?? 0;
    outputTokens = generation.usage?.completionTokens ?? 0;

    await trackUsage({
      userId: params.userId ?? null,
      matchId: snapshot.match.uuid,
      featureType: 'cricket_analyst',
      provider,
      model,
      inputTokens,
      outputTokens,
      requestStatus: 'completed',
      latencyMs,
    });
  } catch (err) {
    fallbackUsed = true;
    fallbackReason = err instanceof AiExecutionError ? err.category : 'provider_error';
    logger.warn(
      {
        matchId: snapshot.match.id,
        analysisType: params.request.type,
        reason: fallbackReason,
      },
      'AI Cricket Analyst falling back to deterministic verified analysis'
    );
    await trackUsage({
      userId: params.userId ?? null,
      matchId: snapshot.match.uuid,
      featureType: 'cricket_analyst',
      provider: 'gnani',
      model: 'evon-v3.5',
      inputTokens: 0,
      outputTokens: 0,
      requestStatus: `fallback:${fallbackReason}`.slice(0, 40),
      latencyMs: Date.now() - start,
    });
    // Graceful verified fallback — never fabricate AI stats or misattribute provider
    finalOutput = baseline;
    provider = 'deterministic';
    model = 'cricket-engine-v1';
    latencyMs = Date.now() - start;
  }

  return save({
    matchId: snapshot.match.uuid,
    publicMatchId: snapshot.match.id,
    cycleId: snapshot.match.cycleId,
    inningsId: inn?.id ?? null,
    analysisType: params.request.type,
    snapshotSequence: snapshot.match.lastSeq,
    stateHash,
    triggerType: params.request.trigger,
    title: finalOutput.title,
    summary: finalOutput.summary,
    insights: finalOutput.insights,
    metadata: {
      matchStatus: snapshot.match.status,
      inningsNumber: inn?.inningsNumber ?? null,
      overs: inn?.overs ?? null,
      fallbackUsed,
      fallbackReason,
      ...(fallbackUsed ? { intendedProvider: 'gnani' } : {}),
      capturedAt: snapshot.capturedAt,
    },
    importance: finalOutput.importance,
    provider,
    model,
    promptVersion: ANALYST_PROMPT_VERSION,
    accountLabel,
    contextVersion: snapshot.contextVersion ?? '2.0',
    sequenceStart: Math.max(0, snapshot.match.lastSeq - (inn?.recentDeliveries.length ?? 0)),
    sequenceEnd: snapshot.match.lastSeq,
    latencyMs,
    inputTokens,
    outputTokens,
    forceOverwrite: Boolean(params.request.force),
  });
}

export async function getMatchAnalysisHistory(
  matchIdentifier: string,
  options: { type?: AnalystType; limit?: number; inningsNumber?: number } = {}
) {
  const snapshot = await getMatchIntelligenceSnapshot(matchIdentifier, undefined, {
    includeCommentary: false,
  });
  const history = await listMatchAnalyses({
    matchId: snapshot.match.uuid,
    publicMatchId: snapshot.match.id,
    cycleId: snapshot.match.cycleId,
    analysisType: options.type,
    limit: options.limit ?? 15,
  });
  const latest = history[0] ?? null;

  // Provide fresh deterministic preview if no persisted analysis exists yet (zero AI cost on GET!)
  const preview = latest
    ? null
    : {
        ...buildDeterministicAnalysis(
          snapshot,
          options.type ?? 'live_analysis',
          undefined,
          options.inningsNumber
        ),
        snapshotSequence: snapshot.match.lastSeq,
        matchStatus: snapshot.match.status,
        source: 'deterministic_preview' as const,
      };

  const latestIsOutdated = Boolean(latest && latest.snapshotSequence < snapshot.match.lastSeq);

  return {
    matchId: snapshot.match.id,
    matchStatus: snapshot.match.status,
    snapshotSequence: snapshot.match.lastSeq,
    contextVersion: snapshot.contextVersion ?? '2.0',
    freshness: snapshot.freshness,
    latestIsOutdated,
    latest,
    history,
    preview,
    inningsOverview: snapshot.innings.map(inn => ({
      inningsNumber: inn.inningsNumber,
      battingTeam: inn.battingTeamName,
      battingTeamShortName: inn.battingTeamShortName,
      bowlingTeamShortName: inn.bowlingTeamShortName,
      totalRuns: inn.totalRuns,
      totalWickets: inn.totalWickets,
      overs: inn.overs,
      runRate: inn.runRate,
      target: inn.target,
      phase: inn.phase,
      topScorer: inn.topScorers[0]
        ? { name: inn.topScorers[0].name, runs: inn.topScorers[0].runs, balls: inn.topScorers[0].balls }
        : null,
      topBowler: inn.topWicketTakers[0]
        ? {
            name: inn.topWicketTakers[0].name,
            wickets: inn.topWicketTakers[0].wickets,
            runsConceded: inn.topWicketTakers[0].runsConceded,
            overs: inn.topWicketTakers[0].overs,
          }
        : null,
      milestones: inn.milestones ?? [],
    })),
    teamComparison: snapshot.teamComparison,
    momentumSignals: snapshot.currentInnings?.momentumSignals ?? [],
    battingHighlights: snapshot.currentInnings?.batters.slice(0, 6) ?? [],
    bowlingHighlights: snapshot.currentInnings?.bowlers.slice(0, 6) ?? [],
    players: snapshot.squads.map(s => ({ id: s.id, name: s.fullName, teamId: s.teamId, role: s.playingRole })),
  };
}
