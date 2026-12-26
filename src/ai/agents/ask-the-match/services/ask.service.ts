import { AiExecutor } from '@/ai/core/ai.executor';
import { AiExecutionError } from '@/ai/core/ai.errors';
import type { AiGenerationRequest, AiGenerationResult } from '@/ai/core/ai.types';
import { GnaniProvider } from '@/ai/providers/gnani-provider';
import { getLatestAnalysis } from '@/ai/agents/cricket-analyst/repositories/analyst.repo';
import {
  getLatestCompletedMatchSummary,
  getMatchIntelligenceSnapshot,
} from '@/ai/shared/intelligence/cricket-intelligence.service';
import type { MatchIntelligenceSnapshot } from '@/ai/shared/intelligence/types';
import { recordAiUsage } from '@/ai/shared/reliability/usage-tracker';
import { logger } from '@/lib/logger';
import { validateAskOutput } from '../guardrails/ask-grounding';
import { classifyAskIntent } from '../intent/classifier';
import { ASK_PROMPT_VERSION, ASK_SYSTEM_PROMPT, buildAskUserPrompt } from '../prompts/ask.prompts';
import {
  createConversation,
  getOwnedConversation,
  listConversationMessages,
  listRecentConversationHistory,
  listUserConversations,
  persistAskTurn,
  softDeleteOwnedConversation,
  updateOwnedConversation,
} from '../repositories/ask.repo';
import {
  parseAskLlmOutput,
  type AskMatchResponse,
  type AskRequest,
  type ConversationEntityContext,
} from '../schemas/ask.schema';
import { composeDeterministicAnswer } from './answer-composer';

const defaultProvider = new GnaniProvider();
const defaultExecutor = new AiExecutor({ provider: defaultProvider, timeoutMs: 6_500, maxConcurrent: 4 });

export class AskConversationError extends Error {
  constructor(
    public readonly code: 'CONVERSATION_NOT_FOUND' | 'CONVERSATION_EXPIRED',
    public readonly status: 404 | 410,
    message: string
  ) {
    super(message);
    this.name = 'AskConversationError';
  }
}

export type AskExecutorFn = (req: AiGenerationRequest) => Promise<AiGenerationResult>;

export interface AskServiceDeps {
  loadSnapshot?: typeof getMatchIntelligenceSnapshot;
  loadHistorical?: typeof getLatestCompletedMatchSummary;
  loadLatestAnalyst?: typeof getLatestAnalysis;
  execute?: AskExecutorFn;
  trackUsage?: typeof recordAiUsage;
  skipAiProvider?: boolean;
}

function buildCompactAskContext(snapshot: MatchIntelligenceSnapshot) {
  const inn = snapshot.currentInnings;
  return {
    match: {
      id: snapshot.match.id,
      name: snapshot.match.name,
      format: snapshot.match.format,
      status: snapshot.match.status,
      result: snapshot.match.result?.resultDescription ?? null,
    },
    teams: snapshot.teams.map(t => ({ name: t.name, shortName: t.shortName })),
    currentInnings: inn
      ? {
          inningsNumber: inn.inningsNumber,
          battingTeam: inn.battingTeamName,
          bowlingTeam: inn.bowlingTeamName,
          phase: inn.phase,
          score: `${inn.totalRuns}/${inn.totalWickets}`,
          overs: inn.overs,
          runRate: inn.runRate,
          target: inn.target,
          runsRemaining: inn.runsRemaining,
          ballsRemaining: inn.ballsRemaining,
          requiredRunRate: inn.requiredRunRate,
          wicketsRemaining: inn.wicketsRemaining,
          currentBatters: inn.currentBatters.map(b => ({
            name: b.name,
            runs: b.runs,
            balls: b.balls,
            fours: b.fours,
            sixes: b.sixes,
            strikeRate: b.strikeRate,
          })),
          currentBowler: inn.currentBowler
            ? {
                name: inn.currentBowler.name,
                overs: inn.currentBowler.overs,
                wickets: inn.currentBowler.wickets,
                runsConceded: inn.currentBowler.runsConceded,
                economy: inn.currentBowler.economy,
              }
            : null,
          topScorers: inn.topScorers.map(b => ({ name: b.name, runs: b.runs, balls: b.balls })),
          topWicketTakers: inn.topWicketTakers.map(bw => ({
            name: bw.name,
            wickets: bw.wickets,
            runsConceded: bw.runsConceded,
          })),
          lastOver: inn.lastCompletedOver
            ? {
                overNumber: inn.lastCompletedOver.overNumber,
                bowler: inn.lastCompletedOver.bowlerName,
                runs: inn.lastCompletedOver.runs,
                wickets: inn.lastCompletedOver.wickets,
              }
            : null,
          momentum: inn.momentumSignals.slice(0, 3).map(m => ({ title: m.title, description: m.description })),
        }
      : null,
    teamComparison: snapshot.teamComparison,
  };
}

export async function askTheMatch(
  params: {
    matchIdentifier: string;
    userId: string;
    request: AskRequest;
  },
  deps: AskServiceDeps = {}
): Promise<AskMatchResponse> {
  const loadSnapshot = deps.loadSnapshot ?? getMatchIntelligenceSnapshot;
  const loadHistorical = deps.loadHistorical ?? getLatestCompletedMatchSummary;
  const loadLatestAnalyst = deps.loadLatestAnalyst ?? getLatestAnalysis;
  const execute = deps.execute ?? defaultExecutor.execute.bind(defaultExecutor);
  const trackUsage = deps.trackUsage ?? recordAiUsage;

  const snapshot = await loadSnapshot(params.matchIdentifier);
  if (!snapshot.match.cycleId) {
    throw new AiExecutionError('provider_error', 'Match has no active cycle.', false);
  }

  // Strictly enforce conversation ownership (zero cross-user leakage!)
  let conversation = params.request.conversationId
    ? await getOwnedConversation({
        conversationId: params.request.conversationId,
        userId: params.userId,
        matchId: snapshot.match.uuid,
      })
    : null;

  if (params.request.conversationId && !conversation) {
    throw new AskConversationError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
  }

  if (conversation && conversation.expiresAt.getTime() <= Date.now()) {
    throw new AskConversationError('CONVERSATION_EXPIRED', 410, 'Conversation has expired. Please start a new chat.');
  }

  // If the match reset to a new cycle, start a fresh conversation transparently so turns never mix cycles.
  if (conversation && conversation.cycleId !== snapshot.match.cycleId) {
    conversation = null;
  }

  if (!conversation) {
    conversation = await createConversation({
      userId: params.userId,
      matchId: snapshot.match.uuid,
      cycleId: snapshot.match.cycleId,
      title: params.request.question.slice(0, 80),
      preferredLanguage: params.request.preferredLanguage,
    });
  }

  const prevCtx = (conversation.lastEntityContext ?? {}) as ConversationEntityContext;
  const recentHistory = await listRecentConversationHistory({
    conversationId: conversation.id,
    userId: params.userId,
    matchId: snapshot.match.uuid,
    limit: 6,
  });

  const classified = classifyAskIntent({
    question: params.request.question,
    snapshot,
    preferredLanguage: params.request.preferredLanguage,
    previousContext: prevCtx,
  });

  const historicalMatch = classified.requiresHistoricalData
    ? await loadHistorical(snapshot.match.uuid)
    : null;

  // Deterministic grounded baseline — ALWAYS accurate and zero-credit
  const composed = composeDeterministicAnswer({
    classified,
    snapshot,
    historicalMatch,
  });

  let finalAnswer = composed.answer;
  let source: AskMatchResponse['source'] = 'deterministic_grounded';
  let provider = 'deterministic';
  let model = 'cricket-engine-v1';
  let latencyMs = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let fallbackReason: string | null = null;

  // Use Gnani ONLY for analytical/tactical/comparison/open-ended queries (credit protection!)
  if (classified.shouldUseLlm && !deps.skipAiProvider) {
    const start = Date.now();
    try {
      const latestAnalyst =
        ['MATCH_MOMENTUM', 'MATCH_SUMMARY', 'TACTICAL_ANALYSIS', 'WHY_TEAM_UNDER_PRESSURE', 'TEAM_COMPARISON'].includes(classified.intent)
          ? await loadLatestAnalyst({ matchId: snapshot.match.uuid, publicMatchId: snapshot.match.id }).catch(() => null)
          : null;

      const compactContext = buildCompactAskContext(snapshot);
      const generation = await execute({
        systemPrompt: ASK_SYSTEM_PROMPT,
        prompt: buildAskUserPrompt({
          responseStyle: classified.responseStyle,
          intent: classified.intent,
          originalQuestion: classified.originalText,
          normalizedQuestion: classified.normalizedText,
          deterministicFacts: composed.facts,
          compactContext,
          recentHistory,
          analystInsight: latestAnalyst
            ? { title: latestAnalyst.title, summary: latestAnalyst.summary }
            : null,
        }),
        requestId: `ask:${snapshot.match.id}:${conversation.id.slice(0, 8)}:${Date.now()}`,
        maxTokens: 450,
        temperature: 0.25,
        reasoningEffort: 'none',
        responseFormat: 'json_object',
      });

      const parsed = parseAskLlmOutput(generation.text);
      const validation = validateAskOutput({
        output: parsed,
        responseStyle: classified.responseStyle,
        deterministicFacts: composed.facts,
        compactContext,
        allowGeneralCricketNumbers: classified.intent === 'CRICKET_GENERAL_KNOWLEDGE',
      });

      if (!validation.valid) {
        throw new AiExecutionError('invalid_output', `Ask output rejected (${validation.reason}).`, false);
      }

      finalAnswer = parsed.answer;
      source = 'ai_grounded';
      provider = generation.provider;
      model = generation.model;
      latencyMs = generation.latencyMs;
      inputTokens = generation.usage?.promptTokens ?? 0;
      outputTokens = generation.usage?.completionTokens ?? 0;

      await trackUsage({
        userId: params.userId,
        matchId: snapshot.match.uuid,
        featureType: 'ask_match',
        provider,
        model,
        inputTokens,
        outputTokens,
        requestStatus: 'completed',
        latencyMs,
      });
    } catch (err) {
      source = 'deterministic_fallback';
      fallbackReason = err instanceof AiExecutionError ? err.category : 'provider_error';
      latencyMs = Date.now() - start;
      provider = 'deterministic';
      model = 'cricket-engine-v1';
      logger.warn(
        { matchId: snapshot.match.id, intent: classified.intent, reason: fallbackReason },
        'Ask the Match falling back to grounded deterministic answer'
      );
      await trackUsage({
        userId: params.userId,
        matchId: snapshot.match.uuid,
        featureType: 'ask_match',
        provider: 'gnani',
        model: 'evon-v3.5',
        inputTokens: 0,
        outputTokens: 0,
        requestStatus: `fallback:${fallbackReason}`.slice(0, 40),
        latencyMs,
      });
    }
  }

  const updatedEntityContext: ConversationEntityContext = {
    lastPlayerIds: composed.updatedEntityContext?.playerIds ?? (classified.entities.playerIds.length ? classified.entities.playerIds : prevCtx.lastPlayerIds),
    lastPlayerNames: composed.updatedEntityContext?.playerNames ?? (classified.entities.playerNames.length ? classified.entities.playerNames : prevCtx.lastPlayerNames),
    lastTeamIds: classified.entities.teamIds.length ? classified.entities.teamIds : prevCtx.lastTeamIds,
    lastTeamNames: classified.entities.teamNames.length ? classified.entities.teamNames : prevCtx.lastTeamNames,
    lastIntent: classified.intent,
    lastResponseStyle: classified.responseStyle,
    lastLanguage: classified.language,
    lastScript: classified.script,
  };

  const { assistantMessage } = await persistAskTurn({
    conversationId: conversation.id,
    userId: params.userId,
    matchId: snapshot.match.uuid,
    cycleId: snapshot.match.cycleId,
    snapshotSequence: snapshot.match.lastSeq,
    originalQuestion: classified.originalText,
    normalizedQuestion: classified.normalizedText,
    detectedLanguage: classified.language,
    detectedScript: classified.script,
    responseStyle: classified.responseStyle,
    intent: classified.intent,
    confidence: classified.confidence,
    entitiesJson: classified.entities as unknown as Record<string, unknown>,
    answer: finalAnswer,
    groundingJson: {
      source,
      promptVersion: ASK_PROMPT_VERSION,
      citedEntities: composed.citedEntities,
      fallbackReason,
      suggestedFollowUps: composed.suggestedFollowUps,
    },
    provider,
    model,
    latencyMs,
    inputTokens,
    outputTokens,
    updatedEntityContext,
  });

  return {
    answer: finalAnswer,
    conversationId: conversation.id,
    messageId: assistantMessage.id,
    snapshotSeq: snapshot.match.lastSeq,
    cycleId: snapshot.match.cycleId,
    language: classified.language,
    script: classified.script,
    responseStyle: classified.responseStyle,
    intent: classified.intent,
    confidence: classified.confidence,
    source,
    isHypothetical: classified.intent === 'HYPOTHETICAL_SCENARIO',
    needsClarification: classified.needsClarification,
    suggestedFollowUps: composed.suggestedFollowUps,
    createdAt: assistantMessage.createdAt.toISOString(),
  };
}

export async function createUserAskConversation(params: {
  matchIdentifier: string;
  userId: string;
  title?: string;
  preferredLanguage?: string;
}) {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, {
    includeCommentary: false,
  });
  if (!snapshot.match.cycleId) {
    throw new AiExecutionError('provider_error', 'Match has no active cycle.', false);
  }
  const created = await createConversation({
    userId: params.userId,
    matchId: snapshot.match.uuid,
    cycleId: snapshot.match.cycleId,
    title: params.title?.trim() || 'Match Q&A',
    preferredLanguage: params.preferredLanguage ?? 'auto',
  });
  return {
    id: created.id,
    title: created.title,
    preferredLanguage: created.preferredLanguage,
    messageCount: created.messageCount,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString(),
  };
}

export async function updateUserAskConversation(params: {
  matchIdentifier: string;
  userId: string;
  conversationId: string;
  title?: string;
  preferredLanguage?: string;
}) {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, {
    includeCommentary: false,
  });
  const updated = await updateOwnedConversation({
    conversationId: params.conversationId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
    title: params.title,
    preferredLanguage: params.preferredLanguage,
  });
  if (!updated) {
    throw new AskConversationError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
  }
  return {
    id: updated.id,
    title: updated.title,
    preferredLanguage: updated.preferredLanguage,
    messageCount: updated.messageCount,
    updatedAt: updated.updatedAt.toISOString(),
  };
}

export async function deleteUserAskConversation(params: {
  matchIdentifier: string;
  userId: string;
  conversationId: string;
}) {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, {
    includeCommentary: false,
  });
  const deleted = await softDeleteOwnedConversation({
    conversationId: params.conversationId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (!deleted) {
    throw new AskConversationError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
  }
  return { deleted: true, conversationId: params.conversationId };
}

export async function getUserAskConversations(params: {
  matchIdentifier: string;
  userId: string;
}) {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, {
    includeCommentary: false,
  });
  const rows = await listUserConversations({
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  return {
    matchId: snapshot.match.id,
    conversations: rows.map(c => ({
      id: c.id,
      title: c.title,
      preferredLanguage: c.preferredLanguage,
      messageCount: c.messageCount,
      updatedAt: c.updatedAt.toISOString(),
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

export async function getUserAskConversationDetail(params: {
  matchIdentifier: string;
  userId: string;
  conversationId: string;
  limit?: number;
  before?: string;
}) {
  const snapshot = await getMatchIntelligenceSnapshot(params.matchIdentifier, undefined, {
    includeCommentary: false,
  });
  const conversation = await getOwnedConversation({
    conversationId: params.conversationId,
    userId: params.userId,
    matchId: snapshot.match.uuid,
  });
  if (!conversation) {
    throw new AskConversationError('CONVERSATION_NOT_FOUND', 404, 'Conversation not found.');
  }
  if (conversation.expiresAt.getTime() <= Date.now()) {
    throw new AskConversationError('CONVERSATION_EXPIRED', 410, 'Conversation has expired.');
  }
  const page = await listConversationMessages({
    conversationId: conversation.id,
    userId: params.userId,
    matchId: snapshot.match.uuid,
    limit: params.limit,
    before: params.before,
  });
  return {
    conversation: {
      id: conversation.id,
      title: conversation.title,
      preferredLanguage: conversation.preferredLanguage,
      messageCount: conversation.messageCount,
      updatedAt: conversation.updatedAt.toISOString(),
    },
    hasMore: page.hasMore,
    nextBefore: page.nextBefore,
    messages: page.messages.map(m => ({
      id: m.id,
      role: m.role as 'user' | 'assistant',
      text: m.originalText,
      language: m.detectedLanguage,
      script: m.detectedScript,
      responseStyle: m.responseStyle,
      intent: m.intent,
      confidence: m.confidence !== null ? Number(m.confidence) : null,
      snapshotSeq: m.snapshotSequence,
      source: String((m.groundingJson ?? {}).source ?? 'deterministic_grounded'),
      suggestedFollowUps: Array.isArray((m.groundingJson ?? {}).suggestedFollowUps)
        ? ((m.groundingJson ?? {}).suggestedFollowUps as string[])
        : [],
      createdAt: m.createdAt.toISOString(),
    })),
  };
}
