/**
 * Fast, deterministic language & script detector for:
 *  - English
 *  - Devanagari Hindi
 *  - Romanized Hindi (Hinglish typed in Latin script)
 *  - Code-switched Hindi-English sentences
 */

import type {
  DetectedLanguage,
  DetectedScript,
  LanguageAnalysis,
  LanguagePreference,
  ResponseStyle,
} from './types';

const DEVANAGARI_CHAR_RE = /[\u0900-\u097F]/g;
const LATIN_CHAR_RE = /[a-zA-Z]/g;

/** Strong Romanized Hindi lexical markers (weighted 2 points). */
const STRONG_ROMAN_HINDI_TOKENS = new Set([
  'kitne', 'kitna', 'kitni', 'kya', 'kaun', 'kaunsi', 'kaunsa', 'kon', 'konsi', 'konsa',
  'kaisa', 'kaisi', 'kaise', 'kahan', 'kaha', 'kyun', 'kyon', 'kyo', 'kab',
  'chahiye', 'chaiye', 'chahiya', 'chaahiye', 'chahie', 'chaheye',
  'jeetne', 'jeetna', 'jitne', 'jitna', 'gitne', 'gitna', 'jeet', 'jeeti', 'jeeta', 'jeete',
  'bache', 'bacha', 'bachi', 'baki', 'baaki', 'baqi',
  'pichle', 'pichhla', 'pichhle', 'pichli', 'pichla',
  'agla', 'agle', 'agli',
  'abhi', 'abb', 'abi',
  'uska', 'uski', 'uske', 'unka', 'unki', 'unke', 'iska', 'iski', 'iske', 'unhone', 'inhone',
  'banaye', 'banay', 'bana', 'banai', 'banane', 'banaya', 'banani', 'banenge', 'banayega',
  'kheli', 'khela', 'khele', 'khel', 'khelna', 'khelne',
  'dalega', 'dale', 'daal', 'daala', 'daali', 'daalega', 'dalenge', 'dalne',
  'mein', 'mai', 'main', 'ma',
  'hain', 'hai', 'hoga', 'honge', 'hogi', 'hua', 'hui', 'hue',
  'raha', 'rahi', 'rahe', 'sakta', 'sakti', 'sakte',
  'zyada', 'jyada', 'jada', 'sabse', 'kam',
  'achha', 'accha', 'acha', 'achhi', 'acchi', 'behtar', 'badiya', 'badhiya',
  'batao', 'bata', 'bataiye', 'bataye', 'bataen',
  'chal', 'chala', 'chali', 'gaya', 'gayi', 'gaye',
  'liye', 'liya', 'liye', 'karenge', 'karna', 'karo', 'kare', 'kardi', 'kar',
  'kal', 'aaj', 'parson', 'yeh', 'ye', 'woh', 'wo', 'aur', 'nahi', 'nahin', 'nhi', 'nai',
  'kiske', 'kisne', 'kisko', 'kisi', 'kisme',
  'namaste', 'namaskar', 'shukriya', 'dhanyawad', 'bhai', 'yaar', 'dost',
]);

/** Secondary Romanized Hindi short particles / postpositions (weighted 1 point). */
const WEAK_ROMAN_HINDI_TOKENS = new Set([
  'ka', 'ki', 'ke', 'ko', 'se', 'ne', 'pe', 'par', 'me', 'har', 'ek', 'do', 'teen',
  'h', 'hi', 'bhi', 'to', 'toh', 'na', 'tha', 'thi', 'the', 'si', 'sa', 'waqt',
  'ya', 'jo', 'jab', 'tab', 'tak', 'baad', 'pehle', 'pahle',
]);

/** English functional/grammar words (never cricket nouns shared across languages). */
const ENGLISH_FUNCTION_TOKENS = new Set([
  'what', 'is', 'the', 'are', 'how', 'many', 'who', 'which', 'where', 'when', 'why',
  'will', 'would', 'could', 'should', 'can', 'has', 'have', 'had', 'did', 'does', 'do',
  'was', 'were', 'been', 'being', 'this', 'that', 'these', 'those', 'their', 'his', 'her',
  'they', 'them', 'from', 'with', 'about', 'into', 'after', 'before', 'between', 'during',
  'both', 'compare', 'current', 'remaining', 'required', 'needed', 'previous', 'last',
  'next', 'better', 'playing', 'doing', 'happened', 'scored', 'highest', 'most', 'best',
  'tell', 'give', 'show', 'explain', 'analyze', 'analyse', 'summary', 'win', 'chance',
  'chances', 'hello', 'hey', 'hi', 'thanks', 'thank', 'please', 'you', 'your', 'in', 'of',
  'for', 'on', 'at', 'by', 'to', 'and', 'or', 'not', 'only', 'much', 'per', 'left',
]);

/** Multi-word Hinglish/Roman-Hindi patterns (extra confidence boost). */
const ROMAN_HINDI_BIGRAMS = [
  /\bkitne\s+run/,
  /\bkitne\s+wicket/,
  /\bkitne\s+over/,
  /\bkitni\s+ball/,
  /\bkitna\s+hai/,
  /\bkitna\s+run/,
  /\bkitna\s+target/,
  /\bkya\s+hai/,
  /\bkya\s+hua/,
  /\bkya\s+chal/,
  /\bhar\s+over/,
  /\bke\s+liye/,
  /\bke\s+liya/,
  /\bjeetne\s+ke/,
  /\bgitna\s+ke/,
  /\bbache\s+hain/,
  /\bbaki\s+h/,
  /\bbanaye\s+hain/,
  /\bkaun\s+si/,
  /\bkaunsi\s+team/,
  /\bagla\s+over/,
  /\bpichle\s+over/,
  /\buska\s+strike/,
  /\bka\s+score/,
  /\bka\s+strike/,
  /\bpe\s+hai/,
];

function tokenizeLatin(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function detectLanguageAndScript(
  input: string,
  options: {
    preferredLanguage?: LanguagePreference;
    previousResponseStyle?: ResponseStyle | null;
  } = {}
): LanguageAnalysis {
  const originalText = input.trim();
  const devaMatches = originalText.match(DEVANAGARI_CHAR_RE) ?? [];
  const latinMatches = originalText.match(LATIN_CHAR_RE) ?? [];
  const letterTotal = devaMatches.length + latinMatches.length;

  const devanagariRatio = letterTotal > 0 ? devaMatches.length / letterTotal : 0;

  let script: DetectedScript = 'unknown';
  if (letterTotal === 0) script = 'unknown';
  else if (devanagariRatio >= 0.7) script = 'devanagari';
  else if (devanagariRatio >= 0.15) script = 'mixed';
  else script = 'latin';

  const tokens = tokenizeLatin(originalText);
  const lower = originalText.toLowerCase();

  let romanHindiScore = 0;
  let englishScore = 0;
  const matchedHindiTokens: string[] = [];
  const matchedEnglishTokens: string[] = [];

  for (const tok of tokens) {
    if (STRONG_ROMAN_HINDI_TOKENS.has(tok)) {
      romanHindiScore += 2;
      matchedHindiTokens.push(tok);
    } else if (WEAK_ROMAN_HINDI_TOKENS.has(tok)) {
      // Avoid penalizing English "in"/"hi"/"me" alone
      if (tok === 'me' || tok === 'hi') {
        romanHindiScore += 0.5;
      } else if (tok === 'h') {
        romanHindiScore += 1;
        matchedHindiTokens.push(tok);
      } else {
        romanHindiScore += 1;
        matchedHindiTokens.push(tok);
      }
    }
    if (ENGLISH_FUNCTION_TOKENS.has(tok)) {
      if (tok === 'hi' || tok === 'in') {
        englishScore += 0.5;
      } else {
        englishScore += 1.5;
        matchedEnglishTokens.push(tok);
      }
    }
  }

  for (const pattern of ROMAN_HINDI_BIGRAMS) {
    if (pattern.test(lower)) romanHindiScore += 2.5;
  }

  let language: DetectedLanguage = 'unknown';
  let responseStyle: ResponseStyle = 'english';

  if (script === 'devanagari') {
    language = 'hi';
    responseStyle = 'devanagari_hindi';
  } else if (script === 'mixed') {
    language = 'hi_en';
    responseStyle = devanagariRatio >= 0.45 ? 'devanagari_hindi' : 'romanized_hindi';
  } else if (script === 'latin') {
    if (romanHindiScore >= 2 && englishScore >= 1.5) {
      language = 'hi_en';
      responseStyle = 'hinglish';
    } else if (romanHindiScore >= 2) {
      language = 'hi';
      responseStyle = 'romanized_hindi';
    } else if (englishScore >= 1.5) {
      language = 'en';
      responseStyle = 'english';
    } else if (romanHindiScore > 0 && romanHindiScore > englishScore) {
      language = 'hi';
      responseStyle = 'romanized_hindi';
    } else if (options.previousResponseStyle) {
      // Very short follow-up (e.g. "Virat?", "strike rate?", "aur?")
      language =
        options.previousResponseStyle === 'english'
          ? 'en'
          : options.previousResponseStyle === 'hinglish'
            ? 'hi_en'
            : 'hi';
      responseStyle = options.previousResponseStyle;
    } else {
      language = 'en';
      responseStyle = 'english';
    }
  } else if (options.previousResponseStyle) {
    responseStyle = options.previousResponseStyle;
  }

  // Explicit user preference overrides automatic response style when set
  if (options.preferredLanguage && options.preferredLanguage !== 'auto') {
    responseStyle = options.preferredLanguage;
  }

  return {
    originalText,
    language,
    script,
    responseStyle,
    devanagariRatio: Math.round(devanagariRatio * 1000) / 1000,
    romanHindiScore: Math.round(romanHindiScore * 100) / 100,
    englishScore: Math.round(englishScore * 100) / 100,
    matchedHindiTokens: Array.from(new Set(matchedHindiTokens)),
    matchedEnglishTokens: Array.from(new Set(matchedEnglishTokens)),
  };
}

/**
 * Validate whether an LLM response matches the expected script for the requested style.
 * - `devanagari_hindi` must contain meaningful Devanagari script.
 * - `romanized_hindi` / `hinglish` / `english` must NOT force Devanagari script.
 */
export function isResponseScriptCompatible(
  responseText: string,
  expectedStyle: ResponseStyle
): boolean {
  const clean = responseText.trim();
  if (!clean) return false;
  const devaCount = (clean.match(DEVANAGARI_CHAR_RE) ?? []).length;
  const latinCount = (clean.match(LATIN_CHAR_RE) ?? []).length;
  const total = devaCount + latinCount;
  if (total === 0) return true;
  const ratio = devaCount / total;

  if (expectedStyle === 'devanagari_hindi') {
    return ratio >= 0.35;
  }
  // English, Romanized Hindi, and Hinglish must stay in Latin script
  return ratio < 0.15;
}
