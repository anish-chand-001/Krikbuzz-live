/**
 * Grounding & language-script validation for Ask the Match LLM outputs.
 * Rejects hallucinated numbers, system prompt leaks, and wrong script responses.
 */

import { isResponseScriptCompatible } from '@/ai/shared/language/detect';
import type { ResponseStyle } from '@/ai/shared/language/types';
import {
  collectSupportedNumbers,
  containsSystemLeak,
  findUnsupportedNumbers,
} from '@/ai/shared/reliability/prompt-guard';
import type { AskLlmOutput } from '../schemas/ask.schema';

export interface AskGroundingValidation {
  valid: boolean;
  reason?: string;
}

export function validateAskOutput(params: {
  output: AskLlmOutput;
  responseStyle: ResponseStyle;
  deterministicFacts: unknown;
  compactContext: unknown;
  allowGeneralCricketNumbers?: boolean;
}): AskGroundingValidation {
  const text = params.output.answer;

  if (containsSystemLeak(text)) {
    return { valid: false, reason: 'system_leak' };
  }

  if (!isResponseScriptCompatible(text, params.responseStyle)) {
    return { valid: false, reason: `script_mismatch:${params.responseStyle}` };
  }

  if (!params.allowGeneralCricketNumbers) {
    const supported = collectSupportedNumbers({
      facts: params.deterministicFacts,
      context: params.compactContext,
    });
    const unsupported = findUnsupportedNumbers(text, supported, ['1', '2', '3', '4', '6', '10', '20', '50']);
    if (unsupported.length > 0) {
      return { valid: false, reason: `unsupported_numbers:${unsupported.slice(0, 5).join(',')}` };
    }
  }

  return { valid: true };
}
