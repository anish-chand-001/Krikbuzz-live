import type { CommentaryMatchContext } from '@/ai/context/match-context.service';
import { AiExecutionError } from '@/ai/core/ai.errors';
import type { AiGenerationResult } from '@/ai/core/ai.types';
import { validateCommentaryGrounding } from '@/ai/guardrails/commentary';
import { buildCommentaryPrompt, COMMENTARY_SYSTEM_PROMPT } from './prompts';
import { parseCommentaryOutput, type CommentaryOutput } from './schema';

export type CommentaryGenerate = (request: {
  systemPrompt: string; prompt: string; requestId: string; maxTokens: number; temperature: number;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high'; responseFormat?: 'text' | 'json_object';
}) => Promise<AiGenerationResult>;

function categoryFromCommittedEvent(context: CommentaryMatchContext, suggested: CommentaryOutput['category']): CommentaryOutput['category'] {
  switch (context.batch.trigger) {
    case 'match_complete': return 'result';
    case 'innings_complete':
    case 'super_over_transition': return 'innings';
    case 'hat_trick':
    case 'wicket': return 'wicket';
    case 'hat_trick_opportunity': return 'pressure';
    case 'six_streak': return 'six';
    case 'boundary_streak': return 'boundary';
    case 'batter_milestone':
    case 'bowler_milestone': return 'milestone';
    case 'final_over_pressure':
    case 'required_rate_shift': return 'pressure';
    default: break;
  }
  if (context.event.wicket) return 'wicket';
  if (context.event.batterRuns === 6) return 'six';
  if (context.event.batterRuns === 4) return 'boundary';
  const extras = Object.values(context.event.extras).reduce((sum, value) => sum + value, 0);
  if (extras > 0 && context.event.batterRuns === 0) return 'extra';
  if (context.event.totalRuns === 0) return context.event.legalBallInOver === 6 ? 'over' : 'dot';
  if (context.event.legalBallInOver === 6) return 'over';
  return suggested === 'general' ? 'runs' : suggested;
}

export async function generateGroundedCommentary(
  context: CommentaryMatchContext,
  requestId: string,
  execute: CommentaryGenerate
): Promise<{ output: CommentaryOutput; generation: AiGenerationResult }> {
  const generation = await execute({ systemPrompt: COMMENTARY_SYSTEM_PROMPT,
    prompt: buildCommentaryPrompt(context), requestId, maxTokens: 512, temperature: 0.35,
    reasoningEffort: 'none', responseFormat: 'json_object' });
  let output: CommentaryOutput;
  try { output = parseCommentaryOutput(generation.text); }
  catch (error) {
    const safeDetails = error instanceof Error && /^invalid_output:[a-zA-Z0-9_.,]+$/.test(error.message)
      ? error.message
      : 'invalid_output:unknown';
    throw new AiExecutionError('invalid_output', `Commentary output failed schema validation (${safeDetails}).`, true);
  }
  output = { ...output, category: categoryFromCommittedEvent(context, output.category) };
  if (output.skip) return { output, generation };
  if (!validateCommentaryGrounding(output, context)) {
    throw new AiExecutionError('invalid_output', 'Commentary output contradicted verified match context.', true);
  }
  return { output, generation };
}
