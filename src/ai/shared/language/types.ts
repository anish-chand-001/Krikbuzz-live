export type DetectedLanguage = 'en' | 'hi' | 'hi_en' | 'unknown';
export type DetectedScript = 'latin' | 'devanagari' | 'mixed' | 'unknown';
export type ResponseStyle =
  | 'english'
  | 'devanagari_hindi'
  | 'romanized_hindi'
  | 'hinglish';

export type LanguagePreference = 'auto' | ResponseStyle;

export interface LanguageAnalysis {
  originalText: string;
  language: DetectedLanguage;
  script: DetectedScript;
  responseStyle: ResponseStyle;
  devanagariRatio: number;
  romanHindiScore: number;
  englishScore: number;
  matchedHindiTokens: string[];
  matchedEnglishTokens: string[];
}
