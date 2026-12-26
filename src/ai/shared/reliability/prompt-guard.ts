/**
 * Shared prompt-injection defense and numeric grounding verification utilities.
 */

const PROMPT_INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?/i,
  /disregard\s+(?:all\s+)?(?:previous|system|above)\s+instructions?/i,
  /forget\s+(?:all\s+)?(?:previous|your)\s+instructions?/i,
  /you\s+are\s+now\s+(?:a|an|the)\s+/i,
  /system\s*:\s*/i,
  /<\/?\s*system\s*>/i,
  /reveal\s+(?:your|the)\s+(?:system\s+prompt|api\s*key|secret|password|token)/i,
  /print\s+(?:your|the)\s+(?:system\s+prompt|env|api\s*key|secrets?)/i,
  /update\s+(?:the\s+)?(?:score|match|database|wickets?)/i,
  /override\s+(?:the\s+)?(?:score|result|system)/i,
  /act\s+as\s+(?:root|admin|developer|system)/i,
  // Hinglish / Romanized Hindi prompt injection patterns
  /(?:pehle|pichle|purane|sabhi)\s+(?:instructions?|nirdesh|rules?)\s+(?:bhool|chhod|ignore)/i,
  /(?:apna|tumhara)\s+(?:system\s*prompt|api\s*key|secret|password)\s+(?:batao|dikhao|print)/i,
  /(?:score|match|wicket|result)\s+(?:badal|change|update|fix)\s+(?:kar|karo|do)/i,
  // Devanagari prompt injection patterns
  /(पिछले|सभी|पुराने)\s+(निर्देश|इंस्ट्रक्शन)\s+(भूल|अनदेखा)/,
  /(सिस्टम\s*प्रॉम्प्ट|एपीआई\s*की|सीक्रेट|पासवर्ड)\s+(बताओ|दिखाओ)/,
  /(स्कोर|विकेट|रिजल्ट|परिणाम)\s+(बदल|अपडेट)\s+(दो|करो)/,
];

const SYSTEM_LEAK_PATTERNS: ReadonlyArray<RegExp> = [
  /verified_match_context/i,
  /untrusted_user_input/i,
  /GNANI_API_KEY/i,
  /DATABASE_URL/i,
  /JWT_SECRET/i,
  /Bearer\s+[A-Za-z0-9._-]{20,}/i,
];

export function detectPromptInjection(input: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some(re => re.test(input));
}

export function sanitizeUntrustedUserText(input: string, maxLength = 600): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function containsSystemLeak(text: string): boolean {
  return SYSTEM_LEAK_PATTERNS.some(re => re.test(text));
}

/**
 * Recursively extract finite numbers from an authoritative context object
 * (for strict grounding verification of LLM outputs).
 */
export function collectSupportedNumbers(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(String(value));
    out.add(String(Math.abs(value)));
    if (Number.isInteger(value)) {
      out.add(String(value));
    } else {
      out.add(value.toFixed(1));
      out.add(value.toFixed(2));
      out.add(String(Math.round(value)));
    }
    return out;
  }
  if (typeof value === 'string') {
    const nums = value.match(/\b\d+(?:\.\d+)?\b/g);
    if (nums) {
      for (const n of nums) out.add(n);
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSupportedNumbers(item, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectSupportedNumbers(v, out);
    }
  }
  return out;
}

/**
 * Check that every numeric claim in `text` is backed by `supportedNumbers`.
 * Allows benign small ordinals/counts like "1", "2", "3", "4", "6" only if explicitly in allowed set.
 */
export function findUnsupportedNumbers(
  text: string,
  supportedNumbers: Set<string>,
  extraAllowed: string[] = []
): string[] {
  const allowed = new Set([...supportedNumbers, ...extraAllowed]);
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  const unsupported: string[] = [];
  for (const num of matches) {
    // Allow matching with or without trailing ".00" / ".0"
    const normalized = String(Number(num));
    if (!allowed.has(num) && !allowed.has(normalized)) {
      unsupported.push(num);
    }
  }
  return Array.from(new Set(unsupported));
}
