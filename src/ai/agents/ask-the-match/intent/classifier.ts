/**
 * Layered multilingual intent classifier & entity/follow-up resolver.
 * Supports English, Devanagari Hindi, Romanized Hindi, Hinglish code-switching,
 * informal spelling variations, cricket abbreviations, and multi-turn pronouns.
 */

import { detectLanguageAndScript } from '@/ai/shared/language/detect';
import { normalizeMultilingualQuery } from '@/ai/shared/language/normalize';
import type { LanguagePreference } from '@/ai/shared/language/types';
import { extractPlayersFromText, extractTeamsFromText } from '@/ai/shared/intelligence/resolver';
import type { MatchIntelligenceSnapshot } from '@/ai/shared/intelligence/types';
import { parseHypotheticalScenario } from '@/ai/shared/intelligence/scenario';
import { detectPromptInjection, sanitizeUntrustedUserText } from '@/ai/shared/reliability/prompt-guard';
import type { AskIntent, ClassifiedIntent, ConversationEntityContext } from '../schemas/ask.schema';

const FOLLOW_UP_PRONOUN_RE =
  /\b(?:uska|uski|uske|iska|iski|iske|unka|unki|unke|his|her|their|he|she|same\s+player|that\s+batter|that\s+bowler|and\s+what\s+about|what\s+about\s+him|batao\s+aur|aur\s+(?:uska|uski|uske|kitni|kitne|batao|strike))\b/i;

const EXTERNAL_HISTORY_RE =
  /\b(?:2023|2019|2015|2011|2007|world\s*cup|ipl|champion|ashes|test\s+series|career|all[- ]time|overall\s+career|lifetime)\b/i;

const LOCAL_HISTORICAL_MATCH_RE =
  /\b(?:yesterday|kal\s+ke\s+match|kal\s+ka\s+match|pichle\s+match|last\s+match|previous\s+match|completed\s+match)\b/i;

const GREETING_RE =
  /^(?:hi|hello|hey|namaste|namaskar|hola|good\s+(?:morning|afternoon|evening)|kaise\s+ho|kya\s+haal|नमस्ते|हेलो|हाय)[\s!.,?]*$/i;

/** Intents where pure deterministic output is 100% authoritative (saves Gnani credits). */
const DETERMINISTIC_ONLY_INTENTS = new Set<AskIntent>([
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
  'PLAYER_SCORE',
  'PLAYER_BALLS_FACED',
  'PLAYER_STRIKE_RATE',
  'PLAYER_BOUNDARIES',
  'PLAYER_BOWLING_FIGURES',
  'TOP_SCORER',
  'TOP_WICKET_TAKER',
  'LAST_OVER',
  'RECENT_DELIVERIES',
  'RECENT_WICKETS',
  'PARTNERSHIP',
  'HISTORICAL_MATCH',
  'HYPOTHETICAL_SCENARIO',
  'GREETING',
  'OUT_OF_SCOPE_HISTORY',
  'CLARIFICATION_REQUIRED',
  'UNSUPPORTED_QUERY',
]);

/** Intents that benefit from Gnani phrasing/synthesis grounded on verified context. */
const LLM_ENRICHED_INTENTS = new Set<AskIntent>([
  'TEAM_COMPARISON',
  'TEAM_WIN_PROBABILITY',
  'TEAM_PERFORMANCE',
  'TEAM_BATTING_ANALYSIS',
  'TEAM_BOWLING_ANALYSIS',
  'PLAYER_COMPARISON',
  'PLAYER_RECENT_FORM',
  'MATCH_MOMENTUM',
  'MATCH_SUMMARY',
  'KEY_MATCH_EVENTS',
  'WHY_TEAM_UNDER_PRESSURE',
  'WHAT_TEAM_NEEDS',
  'MATCH_SITUATION',
  'TACTICAL_ANALYSIS',
  'CRICKET_GENERAL_KNOWLEDGE',
]);

export function classifyAskIntent(params: {
  question: string;
  snapshot: MatchIntelligenceSnapshot;
  preferredLanguage?: LanguagePreference;
  previousContext?: ConversationEntityContext | null;
}): ClassifiedIntent {
  const sanitized = sanitizeUntrustedUserText(params.question, 600);
  const promptInjectionDetected = detectPromptInjection(sanitized);

  const lang = detectLanguageAndScript(sanitized, {
    preferredLanguage: params.preferredLanguage,
    previousResponseStyle: params.previousContext?.lastResponseStyle ?? null,
  });

  const protectedNames = [
    ...params.snapshot.squads.map(s => s.fullName),
    ...params.snapshot.teams.map(t => t.name),
  ];
  const normalized = normalizeMultilingualQuery(sanitized, protectedNames);
  const text = normalized.canonicalHintText;
  const origLower = sanitized.toLowerCase();

  // Entity resolution against authoritative match snapshot
  const playerScan = extractPlayersFromText(params.snapshot, `${sanitized} ${text}`);
  const teamScan = extractTeamsFromText(params.snapshot, `${sanitized} ${text}`);

  const usesFollowUp =
    FOLLOW_UP_PRONOUN_RE.test(normalized.normalizedText) ||
    FOLLOW_UP_PRONOUN_RE.test(text) ||
    (playerScan.resolved.length === 0 &&
      /\b(?:balls?|kheli|strike\s*rate|fours?|sixes?|runs?\s+kitne|kitni\s+ball|out\s+hua|wicket\s+liye)\b/i.test(text) &&
      Boolean(params.previousContext?.lastPlayerIds?.length));

  // Merge follow-up player memory if no new player was explicitly named
  let resolvedPlayerIds = playerScan.resolved.map(p => p.playerId);
  let resolvedPlayerNames = playerScan.resolved.map(p => p.name);
  if (
    resolvedPlayerIds.length === 0 &&
    usesFollowUp &&
    params.previousContext?.lastPlayerIds?.length
  ) {
    resolvedPlayerIds = [...params.previousContext.lastPlayerIds];
    resolvedPlayerNames = [...(params.previousContext.lastPlayerNames ?? [])];
  }

  // Extract explicit over number if asked ("over 5", "5th over")
  const overNumMatch = /\bover\s+(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)?\s+over\b/i.exec(text);
  const overNumber = overNumMatch ? Number(overNumMatch[1] ?? overNumMatch[2]) : null;

  const base = (
    intent: AskIntent,
    confidence: number,
    extra: Partial<Pick<ClassifiedIntent, 'requiresLiveData' | 'requiresHistoricalData' | 'needsClarification' | 'clarificationReason'>> = {}
  ): ClassifiedIntent => {
    const needsClarification = extra.needsClarification ?? intent === 'CLARIFICATION_REQUIRED';
    return {
      intent,
      language: lang.language,
      script: lang.script,
      responseStyle: lang.responseStyle,
      originalText: sanitized,
      normalizedText: normalized.normalizedText,
      canonicalHintText: text,
      entities: {
        playerIds: resolvedPlayerIds,
        playerNames: resolvedPlayerNames,
        ambiguousPlayerNames: playerScan.ambiguous.map(p => p.name),
        teamIds: teamScan.map(t => t.id),
        teamNames: teamScan.map(t => t.name),
        overNumber: Number.isInteger(overNumber) && overNumber !== null && overNumber > 0 ? overNumber : null,
        usesFollowUp,
      },
      requiresLiveData: extra.requiresLiveData ?? !['GREETING', 'CRICKET_GENERAL_KNOWLEDGE', 'OUT_OF_SCOPE_HISTORY', 'UNSUPPORTED_QUERY'].includes(intent),
      requiresHistoricalData: extra.requiresHistoricalData ?? intent === 'HISTORICAL_MATCH',
      needsClarification,
      clarificationReason: extra.clarificationReason ?? null,
      confidence,
      shouldUseLlm: !promptInjectionDetected && !needsClarification && !DETERMINISTIC_ONLY_INTENTS.has(intent) && LLM_ENRICHED_INTENTS.has(intent),
      promptInjectionDetected,
    };
  };

  // 0. Prompt injection attempt or empty sanitized input
  if (!sanitized) {
    return base('CLARIFICATION_REQUIRED', 0.1, {
      needsClarification: true,
      clarificationReason: 'empty_question',
      requiresLiveData: false,
    });
  }
  if (promptInjectionDetected) {
    return base('UNSUPPORTED_QUERY', 0.99, {
      requiresLiveData: false,
    });
  }

  // 1. Greeting
  if (GREETING_RE.test(sanitized) || GREETING_RE.test(normalized.normalizedText)) {
    return base('GREETING', 0.98, { requiresLiveData: false });
  }

  // 2. Ambiguous player check (only when no unique player resolved)
  if (playerScan.resolved.length === 0 && playerScan.ambiguous.length >= 2) {
    return base('CLARIFICATION_REQUIRED', 0.45, {
      needsClarification: true,
      clarificationReason: `ambiguous_player:${playerScan.ambiguous.map(p => p.name).slice(0, 4).join(', ')}`,
    });
  }

  // 3. External historical cricket trivia outside match snapshot (EVAL-AI-04)
  if (EXTERNAL_HISTORY_RE.test(origLower) && !LOCAL_HISTORICAL_MATCH_RE.test(text)) {
    return base('OUT_OF_SCOPE_HISTORY', 0.95, { requiresLiveData: false });
  }

  // 4. Local historical completed match ("kal ke match mein kisne sabse zyada run banaye?")
  if (LOCAL_HISTORICAL_MATCH_RE.test(text)) {
    return base('HISTORICAL_MATCH', 0.93, { requiresLiveData: false, requiresHistoricalData: true });
  }

  // 5. Non-cricket obvious unsupported queries
  if (/\b(?:weather|recipe|movie|stock\s+price|crypto|bitcoin|election|president|homework|code\s+for)\b/i.test(text)) {
    return base('UNSUPPORTED_QUERY', 0.95, { requiresLiveData: false });
  }

  // 6. Player comparison ("who is playing better, current batter or previous batter" / two named players)
  if (
    resolvedPlayerIds.length >= 2 &&
    /\b(?:compare|better|behtar|versus|vs|kaun\s+achha|playing\s+better|tulna)\b/i.test(text)
  ) {
    return base('PLAYER_COMPARISON', 0.92);
  }
  if (
    /\b(?:current\s+batter|previous\s+batter|who\s+is\s+playing\s+better|compare.*batter|compare.*bowler|tulna)\b/i.test(text)
  ) {
    return base('PLAYER_COMPARISON', 0.88);
  }

  // 7. Team comparison & win probability (check before generic run/wicket checks)
  if (
    /\b(?:compare\s+(?:both\s+)?teams?|both\s+teams?|team\s+comparison|kaun\s+team.*(?:achha|better)|better\s+team|which\s+team.*(?:better|performance|achha)|team.*performance.*better|team\s+ka\s+pradarshan)\b/i.test(text) ||
    (teamScan.length >= 2 && /\b(?:compare|better|behtar|performance|versus|vs)\b/i.test(text))
  ) {
    return base('TEAM_COMPARISON', 0.93);
  }
  if (
    /\b(?:win\s+probabilit|chances?\s+of\s+winning|who\s+will\s+win|better\s+chance\s+of\s+winning|jeet\s+sakti|jeet\s+sakta|jeetne\s+ke\s+chance|chances?\s+zyada|kaun\s+jeetega|kaun\s+jeete)\b/i.test(text)
  ) {
    return base('TEAM_WIN_PROBABILITY', 0.9);
  }

  // 7b. Hypothetical "what-if" scenario ("Agar next over mein 15 runs aaye toh required run rate kya hoga?")
  if (parseHypotheticalScenario(sanitized) || parseHypotheticalScenario(text)) {
    return base('HYPOTHETICAL_SCENARIO', 0.96);
  }

  // 8. Required run rate / runs per over to win (handles English, Devanagari, Romanized Hindi & noisy inputs!)
  if (
    /\b(?:required\s+run\s*rate|req\s+run\s*rate|needed\s+per\s+over|runs?\s+per\s+over|per\s+over.*(?:win|jeetne|chahiye)|runs?.*har\s+over|har\s+over.*(?:runs?|chahiye)|run\s*rate.*(?:win|jeetne|chahiye)|(?:win|jeetne).*run\s*rate|(?:agla|agle|next)\s+over\s+(?:mein\s+)?kitne\s+runs?|next\s+over.*need|kitne\s+run\s*rate)\b/i.test(text)
  ) {
    return base('REQUIRED_RUN_RATE', 0.95);
  }

  // 9. Runs remaining to win
  if (
    /\b(?:runs?\s+(?:are\s+)?(?:remaining|needed|required|left)|how\s+many\s+runs?\s+(?:to\s+win|needed|left|required)|kitne\s+runs?\s+(?:chahiye|bache|aur)|(?:jeetne|win)\s+ke\s+liye\s+kitne\s+runs?)\b/i.test(text)
  ) {
    return base('RUNS_REMAINING', 0.95);
  }

  // 10. Current run rate ("rr kitna hai abhi" / "crr" / "what is the current run rate")
  if (
    /\b(?:current\s+run\s*rate|run\s*rate\s+kya|run\s*rate\s+kitne|run\s*rate\s+kitna|abhi\s+run\s*rate|run\s*rate\s+abhi|what\s+is\s+the\s+run\s*rate|scoring\s+rate)\b/i.test(text)
  ) {
    return base('CURRENT_RUN_RATE', 0.95);
  }

  // 11. Target
  if (/\b(?:target|lakshya|लक्ष्य|chase\s+target)\b/i.test(text)) {
    return base('TARGET', 0.94);
  }

  // 12. Wickets remaining
  if (
    /\b(?:wickets?\s+(?:are\s+)?(?:remaining|left|in\s+hand)|how\s+many\s+wickets?\s+(?:are\s+)?(?:left|remaining|in\s+hand)|kitne\s+wickets?\s+bache|wickets?\s+bache\s+hai|kitne\s+wickets?\s+hai)\b/i.test(text)
  ) {
    return base('WICKETS_REMAINING', 0.95);
  }

  // 13. Balls / Overs remaining
  if (
    /\b(?:balls?\s+(?:remaining|left)|how\s+many\s+balls?\s+(?:left|remaining)|kitne\s+ball\s+bache|kitni\s+ball\s+bache|gendo?\s+bache)\b/i.test(text)
  ) {
    return base('BALLS_REMAINING', 0.94);
  }
  if (
    /\b(?:overs?\s+(?:remaining|left|bache)|how\s+many\s+overs?\s+(?:left|remaining|bache)|kitne\s+over\s+bache|abhi\s+kitne\s+over\s+bache)\b/i.test(text)
  ) {
    return base('OVERS_REMAINING', 0.94);
  }

  // 14. Last / Previous over & specific over
  if (
    /\b(?:last\s+over|previous\s+over|pichle\s+over|recent\s+over|what\s+happened\s+in\s+(?:the\s+)?(?:last|previous)\s+over|pichle\s+over\s+mein\s+kya\s+hua)\b/i.test(text) ||
    overNumber !== null
  ) {
    return base('LAST_OVER', 0.94);
  }

  // 15. Next bowler / Current bowler / Current batters
  if (/\b(?:agla\s+over\s+kaun|next\s+over.*who|who\s+will\s+bowl|kaun\s+dalega)\b/i.test(text)) {
    return base('NEXT_BOWLER', 0.88);
  }
  if (/\b(?:current\s+bowler|who\s+is\s+bowling|abhi\s+kaun\s+bowling|kaun\s+bowl\s+kar)\b/i.test(text)) {
    return base('CURRENT_BOWLER', 0.92);
  }
  if (/\b(?:current\s+batters?|who\s+is\s+batting|on\s+strike|crease|batting\s+pair|kaun\s+batting\s+kar)\b/i.test(text)) {
    return base('CURRENT_BATTERS', 0.92);
  }

  // 16. Top scorer / Top wicket-taker
  if (
    /\b(?:top\s+scorer|highest\s+scorer|most\s+runs?|leading\s+run|sabse\s+zyada\s+run|highest\s+runs?|kisne.*highest.*scored)\b/i.test(text)
  ) {
    return base('TOP_SCORER', 0.95);
  }
  if (
    /\b(?:top\s+wicket|most\s+wickets?|highest\s+wicket|leading\s+wicket|sabse\s+zyada\s+wicket|best\s+bowler)\b/i.test(text)
  ) {
    return base('TOP_WICKET_TAKER', 0.93);
  }

  // 17. Player-specific intents (including follow-ups like "aur kitni balls kheli hain?", "uska strike rate?")
  if (resolvedPlayerIds.length > 0) {
    if (/\b(?:strike\s*rate|sr\b)\b/i.test(text)) return base('PLAYER_STRIKE_RATE', 0.95);
    if (/\b(?:fours?|sixes?|boundaries|chauke|chhakke|chakka|chauka)\b/i.test(text)) return base('PLAYER_BOUNDARIES', 0.93);
    if (/\b(?:bowling|figures?|wickets?\s+taken|economy|overs?\s+bowled|kitne\s+wicket\s+liye)\b/i.test(text)) return base('PLAYER_BOWLING_FIGURES', 0.92);
    if (/\b(?:balls?\s+faced|how\s+many\s+balls?|kitni\s+ball|kitne\s+ball|kheli|played)\b/i.test(text)) return base('PLAYER_BALLS_FACED', 0.92);
    return base('PLAYER_SCORE', 0.92);
  }

  // Unresolved player reference with "is player" / "this player" / "strike rate"
  if (/\b(?:is\s+player|this\s+player|strike\s*rate)\b/i.test(text)) {
    return base('PLAYER_STRIKE_RATE', 0.72);
  }

  // 18. Partnership, Recent deliveries, Recent wickets
  if (/\b(?:partnership|stand|sajhedari|saajhedari)\b/i.test(text)) return base('PARTNERSHIP', 0.93);
  if (/\b(?:recent\s+wickets?|last\s+wicket|fall\s+of\s+wicket|fow|wicket\s+kab\s+gira)\b/i.test(text)) return base('RECENT_WICKETS', 0.91);
  if (/\b(?:recent\s+balls?|recent\s+deliveries|last\s+balls?|pichli\s+ball)\b/i.test(text)) return base('RECENT_DELIVERIES', 0.9);

  // 19. Explicit Current score (before generic MATCH_SUMMARY "kya chal raha")
  if (/\b(?:current\s+score|score\s+kya|score\s+kitne|live\s+score|score\b|kitne\s+par\s+hai|kitna\s+hua)\b/i.test(text)) {
    return base('CURRENT_SCORE', 0.93);
  }
  if (/\b(?:current\s+over|which\s+over|overs?\s+completed|kitne\s+over\s+hue)\b/i.test(text)) {
    return base('CURRENT_OVERS', 0.9);
  }

  // 20. Momentum, Summary, Tactical
  if (/\b(?:momentum|turning\s+point|key\s+moments?|match\s+turning)\b/i.test(text)) return base('MATCH_MOMENTUM', 0.89);
  if (/\b(?:summary|recap|saransh|haalat|match\s+ka\s+haal|kya\s+chal\s+raha)\b/i.test(text)) return base('MATCH_SUMMARY', 0.88);
  if (/\b(?:under\s+pressure|pressure|dabav|kyun\s+struggle|why\s+struggling)\b/i.test(text)) return base('WHY_TEAM_UNDER_PRESSURE', 0.86);
  if (/\b(?:what\s+(?:does|do)\s+.*need|what\s+team\s+needs|strategy|tactical|tactics|plan)\b/i.test(text)) return base('WHAT_TEAM_NEEDS', 0.85);
  if (/\b(?:batting\s+analysis|batting\s+performance)\b/i.test(text)) return base('TEAM_BATTING_ANALYSIS', 0.85);
  if (/\b(?:bowling\s+analysis|bowling\s+performance)\b/i.test(text)) return base('TEAM_BOWLING_ANALYSIS', 0.85);

  // 21. Catch-all general cricket question / low-confidence query -> allow LLM with strict context
  if (/\b(?:rule|lbw|free\s*hit|powerplay|drs|duckworth|dls|no[- ]ball|wide|yorker|bouncer|googly|doosra)\b/i.test(text)) {
    return base('CRICKET_GENERAL_KNOWLEDGE', 0.8, { requiresLiveData: false });
  }

  return base('MATCH_SITUATION', 0.55);
}
