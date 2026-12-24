/**
 * Deterministic, rule-based chat moderation.
 * STRICTLY NON-AI — zero LLM/external AI API calls.
 */

export interface ModerationEvaluation {
  decision: 'allowed' | 'rejected';
  reason: string | null;
  sanitizedText: string;
}

const BLOCKED_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(kill yourself|kys|die bitch|fuck you)\b/i, reason: 'abusive_language' },
  { pattern: /\b(idiot|moron|bastard|asshole|slut|whore)\b/i, reason: 'harassment' },
  { pattern: /\b(free crypto|guaranteed profit|telegram\.me\/|whatsapp\.me\/|buy followers)\b/i, reason: 'spam_link' },
  { pattern: /(.)\1{9,}/, reason: 'repeated_characters_spam' },
];

const URL_REGEX = /https?:\/\/\S+/gi;

export function sanitizeChatText(raw: string): string {
  // Strip ASCII control characters except standard spaces
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

export function evaluateRuleBasedModeration(
  rawText: string,
  recentUserTexts: string[] = []
): ModerationEvaluation {
  const sanitizedText = sanitizeChatText(rawText);

  if (sanitizedText.length === 0) {
    return { decision: 'rejected', reason: 'empty_message', sanitizedText };
  }
  if (sanitizedText.length > 500) {
    return { decision: 'rejected', reason: 'message_too_long', sanitizedText };
  }

  for (const rule of BLOCKED_PATTERNS) {
    if (rule.pattern.test(sanitizedText)) {
      return { decision: 'rejected', reason: rule.reason, sanitizedText };
    }
  }

  // Block excessive URL spam (> 2 links in one chat message)
  const urls = sanitizedText.match(URL_REGEX);
  if (urls && urls.length > 2) {
    return { decision: 'rejected', reason: 'excessive_links', sanitizedText };
  }

  // Block duplicate repeated submission by same user
  const lower = sanitizedText.toLowerCase();
  if (recentUserTexts.some(prev => prev.trim().toLowerCase() === lower)) {
    return { decision: 'rejected', reason: 'duplicate_spam', sanitizedText };
  }

  return { decision: 'allowed', reason: null, sanitizedText };
}
