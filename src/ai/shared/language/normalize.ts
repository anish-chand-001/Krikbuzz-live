/**
 * Noise-tolerant multilingual & Romanized Hindi query normalizer.
 * ALWAYS preserves `originalText` untouched; produces `normalizedText` for intent classification.
 * Avoids modifying player or team names.
 */

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;

/** Spelling/transliteration variants -> canonical Romanized Hindi token. */
const ROMAN_HINDI_SPELLING_MAP: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:chaiye|chahiya|chaahiye|chahie|chaheye|chahye|chiye)\b/gi, 'chahiye'],
  [/\b(?:gitna|gitne|jitna|jitne|jeetna|jeeten)\b/gi, 'jeetne'],
  [/\b(?:baki|baaki|baqi|bacha|bachi|bachey)\b/gi, 'bache'],
  [/\b(?:pichla|pichhla|pichhle|pichli|pichle)\b/gi, 'pichle'],
  [/\b(?:agle|agli|agla|aglai)\b/gi, 'agla'],
  [/\b(?:banay|banai|banaya|banane|banaye|bnae|bnaye|banenge)\b/gi, 'banaye'],
  [/\b(?:kheli|khela|khele|khelen|khel)\b/gi, 'kheli'],
  [/\b(?:jyada|jada|zyada|zyaada)\b/gi, 'zyada'],
  [/\b(?:accha|acha|achhi|acchi|badiya|badhiya)\b/gi, 'achha'],
  [/\b(?:kaunsi|kaunsa|konsi|konsa|kon)\b/gi, 'kaun'],
  [/\b(?:kitna|kitni|kitne|ktna|ktne)\b/gi, 'kitne'],
  [/\b(?:dalega|daalega|daala|daali|dale|dalenge)\b/gi, 'dalega'],
  [/\b(?:abhi|abi|abb)\b/gi, 'abhi'],
  [/\b(?:mai|me|mein)\b/gi, 'mein'],
  [/\b(?:nhi|nai|nahin|nahi)\b/gi, 'nahi'],
  [/\b(?:liya|liye|lye)\b/gi, 'liye'],
  [/\b(?:uski|uske|uska|unka|unki|unke)\b/gi, 'uska'],
  [/\b(?:iska|iski|iske)\b/gi, 'iska'],
  [/\b(?:bataiye|bataye|batao|bata)\b/gi, 'batao'],
  [/\bh\b/gi, 'hai'],
];

/** Cricket abbreviation expansions (only in isolated word boundaries). */
const CRICKET_ABBREV_MAP: ReadonlyArray<[RegExp, string]> = [
  [/\brrr\b/gi, 'required run rate'],
  [/\bcrr\b/gi, 'current run rate'],
  [/\brr\b/gi, 'run rate'],
  [/\bs\/?r\b/gi, 'strike rate'],
  [/\becon\b/gi, 'economy'],
  [/\bwkts?\b/gi, 'wicket'],
  [/\bovs?\b/gi, 'over'],
  [/\bb\/w\b/gi, 'between'],
  [/\bv\/s\b/gi, 'versus'],
  [/\b4s\b/gi, 'fours'],
  [/\b6s\b/gi, 'sixes'],
];

/** Devanagari cricket terms -> canonical tokens for internal intent classification only. */
const DEVANAGARI_TERM_MAP: ReadonlyArray<[RegExp, string]> = [
  [/मैच/g, 'match'],
  [/जीतने/g, 'jeetne'],
  [/जीत/g, 'win'],
  [/कितने|कितना|कितनी/g, 'kitne'],
  [/रन\s*रेट/g, 'run rate'],
  [/जरूरी|आवश्यक/g, 'required'],
  [/रन/g, 'runs'],
  [/विकेटों?|विकेट/g, 'wicket'],
  [/ओवरों?|ओवर/g, 'over'],
  [/गेंदों?|गेंद|बॉल/g, 'ball'],
  [/बचे|बाकी|शेष/g, 'bache'],
  [/चाहिए/g, 'chahiye'],
  [/अभी|वर्तमान|मौजूदा/g, 'abhi'],
  [/स्कोर/g, 'score'],
  [/टारगेट|लक्ष्य/g, 'target'],
  [/पिछले|पिछला/g, 'pichle'],
  [/अगला|अगले/g, 'agla'],
  [/किसने/g, 'who'],
  [/किसका|किसकी/g, 'whose'],
  [/किस\s+टीम|कौन\s*सी\s*टीम|कौन\s*टीम/g, 'which team'],
  [/कौन/g, 'who'],
  [/क्या\s+हुआ/g, 'what happened'],
  [/क्या/g, 'what'],
  [/सबसे\s+ज़्यादा|सबसे\s+ज्यादा|सर्वाधिक|ज़्यादा|ज्यादा/g, 'highest'],
  [/बनाए|बनाया|बनाई|बनाने/g, 'scored'],
  [/खेली|खेला/g, 'played'],
  [/बेहतर|अच्छा|अच्छी/g, 'better'],
  [/प्रदर्शन/g, 'performance'],
  [/तुलना/g, 'compare'],
  [/दोनों/g, 'both'],
  [/टीमों?|टीम/g, 'team'],
  [/स्ट्राइक\s*रेट/g, 'strike rate'],
  [/इकोनॉमी|इकॉनमी/g, 'economy'],
  [/बल्लेबाज|बल्लेबाज़/g, 'batter'],
  [/गेंदबाज|गेंदबाज़|बॉलर/g, 'bowler'],
  [/साझेदारी|पार्टनरशिप/g, 'partnership'],
  [/चौके|चौका/g, 'fours'],
  [/छक्के|छक्का/g, 'sixes'],
  [/सारांश|समरी/g, 'summary'],
  [/दबाव|प्रेशर/g, 'pressure'],
  [/मोमेंटम/g, 'momentum'],
  [/कल\s+के/g, 'yesterday'],
  [/उसका|उसकी|उसके/g, 'uska'],
  [/और/g, 'aur'],
  [/प्रति/g, 'per'],
  [/है|हैं/g, 'hai'],
  [/के\s+लिए/g, 'ke liye'],
  [/में/g, 'mein'],
  [/ने/g, 'ne'],
  [/का|की|के/g, 'ka'],
];

export interface NormalizedQuery {
  originalText: string;
  normalizedText: string;
  canonicalHintText: string;
}

export function normalizeMultilingualQuery(
  input: string,
  protectedNames: string[] = []
): NormalizedQuery {
  const originalText = input.replace(ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim();

  // Temporarily mask multi-word player/team names to avoid mutating entity identity
  const masks: Array<{ placeholder: string; value: string }> = [];
  let working = originalText;
  for (const name of protectedNames) {
    const clean = name.trim();
    if (clean.length < 3) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    if (re.test(working)) {
      const placeholder = `__ent_${masks.length}__`;
      masks.push({ placeholder, value: clean.toLowerCase() });
      working = working.replace(re, placeholder);
    }
  }

  let normalized = working.toLowerCase().replace(/[?!.,;:"'()[\]{}]+/g, ' ').replace(/\s+/g, ' ').trim();

  // Apply spelling normalization on Latin script variations
  for (const [pattern, replacement] of ROMAN_HINDI_SPELLING_MAP) {
    normalized = normalized.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of CRICKET_ABBREV_MAP) {
    normalized = normalized.replace(pattern, replacement);
  }

  // Canonical intent hint text also translates Devanagari cricket keywords
  let canonicalHintText = normalized;
  for (const [pattern, replacement] of DEVANAGARI_TERM_MAP) {
    canonicalHintText = canonicalHintText.replace(pattern, ` ${replacement} `);
  }
  canonicalHintText = canonicalHintText.replace(/\s+/g, ' ').trim();

  // Restore protected names
  for (const m of masks) {
    normalized = normalized.replaceAll(m.placeholder, m.value);
    canonicalHintText = canonicalHintText.replaceAll(m.placeholder, m.value);
  }

  return {
    originalText,
    normalizedText: normalized.replace(/\s+/g, ' ').trim(),
    canonicalHintText,
  };
}
