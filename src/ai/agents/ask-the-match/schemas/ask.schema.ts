import { z } from 'zod';

export const askIntentSchema = z.enum([
  // Score & Match State
  'CURRENT_SCORE',
  'CURRENT_OVERS',
  'CURRENT_RUN_RATE',
  'REQUIRED_RUN_RATE',
  'TARGET',
  'RUNS_REMAINING',
  'BALLS_REMAINING',
  'OVERS_REMAINING',
  'WICKETS_REMAINING',
  'CURRENT_BATTERS',
  'CURRENT_BOWLER',
  'NEXT_BOWLER',
  // Player Information
  'PLAYER_SCORE',
  'PLAYER_BALLS_FACED',
  'PLAYER_STRIKE_RATE',
  'PLAYER_BOUNDARIES',
  'PLAYER_BOWLING_FIGURES',
  'PLAYER_COMPARISON',
  'PLAYER_RECENT_FORM',
  'TOP_SCORER',
  'TOP_WICKET_TAKER',
  // Team Analysis
  'TEAM_COMPARISON',
  'TEAM_PERFORMANCE',
  'TEAM_WIN_PROBABILITY',
  'TEAM_REQUIRED_RUN_RATE',
  'TEAM_BATTING_ANALYSIS',
  'TEAM_BOWLING_ANALYSIS',
  // Match Events
  'LAST_OVER',
  'RECENT_DELIVERIES',
  'RECENT_WICKETS',
  'PARTNERSHIP',
  'MATCH_MOMENTUM',
  'MATCH_SUMMARY',
  'KEY_MATCH_EVENTS',
  'HISTORICAL_MATCH',
  // Tactical Questions
  'WHY_TEAM_UNDER_PRESSURE',
  'WHAT_TEAM_NEEDS',
  'MATCH_SITUATION',
  'TACTICAL_ANALYSIS',
  'HYPOTHETICAL_SCENARIO',
  // General / Safety
  'GREETING',
  'CRICKET_GENERAL_KNOWLEDGE',
  'OUT_OF_SCOPE_HISTORY',
  'CLARIFICATION_REQUIRED',
  'UNSUPPORTED_QUERY',
]);

export type AskIntent = z.infer<typeof askIntentSchema>;

export const languagePreferenceSchema = z.enum([
  'auto',
  'english',
  'devanagari_hindi',
  'romanized_hindi',
  'hinglish',
]);

export const askRequestSchema = z
  .object({
    question: z
      .string()
      .trim()
      .min(1, 'Please enter a cricket question.')
      .max(600, 'Question must be 600 characters or fewer.'),
    conversationId: z.string().uuid().optional(),
    preferredLanguage: languagePreferenceSchema.default('auto'),
  })
  .strict();

export type AskRequest = z.infer<typeof askRequestSchema>;

export interface ConversationEntityContext {
  lastPlayerIds?: string[];
  lastPlayerNames?: string[];
  lastTeamIds?: string[];
  lastTeamNames?: string[];
  lastIntent?: AskIntent;
  lastResponseStyle?: 'english' | 'devanagari_hindi' | 'romanized_hindi' | 'hinglish';
  lastLanguage?: 'en' | 'hi' | 'hi_en' | 'unknown';
  lastScript?: 'latin' | 'devanagari' | 'mixed' | 'unknown';
}

export interface ClassifiedIntent {
  intent: AskIntent;
  language: 'en' | 'hi' | 'hi_en' | 'unknown';
  script: 'latin' | 'devanagari' | 'mixed' | 'unknown';
  responseStyle: 'english' | 'devanagari_hindi' | 'romanized_hindi' | 'hinglish';
  originalText: string;
  normalizedText: string;
  canonicalHintText: string;
  entities: {
    playerIds: string[];
    playerNames: string[];
    ambiguousPlayerNames: string[];
    teamIds: string[];
    teamNames: string[];
    overNumber: number | null;
    usesFollowUp: boolean;
  };
  requiresLiveData: boolean;
  requiresHistoricalData: boolean;
  needsClarification: boolean;
  clarificationReason: string | null;
  confidence: number;
  shouldUseLlm: boolean;
  promptInjectionDetected: boolean;
}

export const askLlmOutputSchema = z.object({
  answer: z.string().trim().min(2).max(1200),
  citedEntities: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  insufficientData: z.boolean().default(false),
});

export type AskLlmOutput = z.infer<typeof askLlmOutputSchema>;

export function parseAskLlmOutput(raw: string): AskLlmOutput {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('invalid_output:json');
  }
  const parsed = askLlmOutputSchema.safeParse(json);
  if (!parsed.success) {
    const paths = parsed.error.issues.map(i => i.path.join('.') || 'root').slice(0, 8);
    throw new Error(`invalid_output:${paths.join(',')}`);
  }
  return parsed.data;
}

export interface AskMatchResponse {
  answer: string;
  conversationId: string;
  messageId: string;
  snapshotSeq: number;
  cycleId: string | null;
  language: 'en' | 'hi' | 'hi_en' | 'unknown';
  script: 'latin' | 'devanagari' | 'mixed' | 'unknown';
  responseStyle: 'english' | 'devanagari_hindi' | 'romanized_hindi' | 'hinglish';
  intent: AskIntent;
  confidence: number;
  source: 'deterministic_grounded' | 'ai_grounded' | 'deterministic_fallback';
  isHypothetical?: boolean;
  needsClarification: boolean;
  suggestedFollowUps: string[];
  createdAt: string;
}
