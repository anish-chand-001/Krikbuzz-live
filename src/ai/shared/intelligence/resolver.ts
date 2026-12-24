/**
 * Pure fuzzy + exact player and team entity resolver.
 * Never silently guesses when two entities match ambiguously.
 */

import type {
  EntityResolutionResult,
  IntelligenceTeam,
  MatchIntelligenceSnapshot,
} from './types';

export interface PlayerCandidate {
  playerId: string;
  name: string;
  teamId: string | null;
}

const COMMON_PLAYER_ALIASES: Record<string, string[]> = {
  vk: ['virat kohli'],
  kohli: ['virat kohli'],
  virat: ['virat kohli'],
  विराट: ['virat kohli'],
  कोहली: ['virat kohli'],
  rohit: ['rohit sharma'],
  hitman: ['rohit sharma'],
  रोहित: ['rohit sharma'],
  शर्मा: ['rohit sharma'],
  boom: ['jasprit bumrah'],
  bumrah: ['jasprit bumrah'],
  बुमराह: ['jasprit bumrah'],
  sky: ['suryakumar yadav'],
  surya: ['suryakumar yadav'],
  gill: ['shubman gill'],
  hardik: ['hardik pandya'],
  jadeja: ['ravindra jadeja'],
  jaddu: ['ravindra jadeja'],
  starc: ['mitchell starc'],
  cummins: ['pat cummins'],
  warner: ['david warner'],
  head: ['travis head'],
  maxwell: ['glenn maxwell'],
  maxi: ['glenn maxwell'],
  smith: ['steve smith'],
  zampa: ['adam zampa'],
  hazlewood: ['josh hazlewood'],
};

function cleanToken(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectMatchPlayers(snapshot: MatchIntelligenceSnapshot): PlayerCandidate[] {
  const byId = new Map<string, PlayerCandidate>();
  for (const s of snapshot.squads) {
    byId.set(s.id, { playerId: s.id, name: s.fullName, teamId: s.teamId });
  }
  for (const inn of snapshot.innings) {
    for (const b of inn.batters) {
      if (!byId.has(b.playerId)) byId.set(b.playerId, { playerId: b.playerId, name: b.name, teamId: b.teamId });
    }
    for (const bw of inn.bowlers) {
      if (!byId.has(bw.playerId)) byId.set(bw.playerId, { playerId: bw.playerId, name: bw.name, teamId: bw.teamId });
    }
  }
  return Array.from(byId.values());
}

/** Light Levenshtein edit distance for short player name typo tolerance. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[b.length];
}

export function resolvePlayerByName(
  snapshot: MatchIntelligenceSnapshot,
  query: string
): EntityResolutionResult<PlayerCandidate> {
  const players = collectMatchPlayers(snapshot);
  const needle = cleanToken(query);
  if (!needle) return { status: 'not_found', match: null, candidates: [] };

  // 1. Exact full-name match
  const exact = players.filter(p => cleanToken(p.name) === needle);
  if (exact.length === 1) return { status: 'resolved', match: exact[0], candidates: exact };
  if (exact.length > 1) return { status: 'ambiguous', match: null, candidates: exact };

  // 2. Alias match (e.g., "virat" / "vk" / "विराट")
  const aliasTargets = COMMON_PLAYER_ALIASES[needle];
  if (aliasTargets) {
    const matched = players.filter(p => aliasTargets.includes(cleanToken(p.name)));
    if (matched.length === 1) return { status: 'resolved', match: matched[0], candidates: matched };
    if (matched.length > 1) return { status: 'ambiguous', match: null, candidates: matched };
  }

  // 3. Exact first-name or last-name token match
  const tokenMatches = players.filter(p => {
    const parts = cleanToken(p.name).split(' ');
    return parts.some(part => part === needle);
  });
  if (tokenMatches.length === 1) return { status: 'resolved', match: tokenMatches[0], candidates: tokenMatches };
  if (tokenMatches.length > 1) return { status: 'ambiguous', match: null, candidates: tokenMatches };

  // 4. Fuzzy match on name parts (distance <= 1 for short names, <= 2 for >= 6 chars)
  if (needle.length >= 4) {
    const maxDist = needle.length >= 6 ? 2 : 1;
    const fuzzy = players.filter(p => {
      const full = cleanToken(p.name);
      if (editDistance(full, needle) <= maxDist) return true;
      return full.split(' ').some(part => part.length >= 4 && editDistance(part, needle) <= maxDist);
    });
    if (fuzzy.length === 1) return { status: 'resolved', match: fuzzy[0], candidates: fuzzy };
    if (fuzzy.length > 1) return { status: 'ambiguous', match: null, candidates: fuzzy };
  }

  return { status: 'not_found', match: null, candidates: [] };
}

/**
 * Scan a full user question for mentioned players (supports English, Hinglish, and Devanagari aliases).
 * Returns unique resolved players and any ambiguous matches found.
 */
export function extractPlayersFromText(
  snapshot: MatchIntelligenceSnapshot,
  text: string
): {
  resolved: PlayerCandidate[];
  ambiguous: PlayerCandidate[];
} {
  const players = collectMatchPlayers(snapshot);
  const cleaned = cleanToken(text);
  const tokens = cleaned.split(' ').filter(Boolean);
  const resolved = new Map<string, PlayerCandidate>();
  const ambiguous = new Map<string, PlayerCandidate>();

  // 1. Full name substring match
  for (const p of players) {
    const full = cleanToken(p.name);
    if (full && cleaned.includes(full)) {
      resolved.set(p.playerId, p);
    }
  }

  // 2. Alias token match (including Devanagari tokens)
  for (const tok of tokens) {
    const aliasTargets = COMMON_PLAYER_ALIASES[tok];
    if (aliasTargets) {
      for (const p of players) {
        if (aliasTargets.includes(cleanToken(p.name))) {
          resolved.set(p.playerId, p);
        }
      }
    }
  }

  // 3. Unique first/last name token match (only for tokens >= 3 chars not already resolved via full name)
  const STOP_NAME_WORDS = new Set([
    'run', 'runs', 'ball', 'balls', 'over', 'overs', 'out', 'all', 'the', 'and', 'for', 'who', 'what',
    'how', 'are', 'was', 'has', 'had', 'kitna', 'kitne', 'kitni', 'abhi', 'kya', 'hai', 'hain', 'kaun',
    'team', 'match', 'score', 'rate', 'high', 'top', 'best', 'last', 'next', 'this', 'that', 'with',
    'more', 'most', 'won', 'win', 'will', 'can', 'did', 'not', 'but', 'aur', 'par', 'mein', 'mai',
    'liye', 'bache', 'baki', 'uska', 'uski', 'uske', 'iska', 'yeh', 'woh', 'pichle', 'agla', 'agle',
    'singh', 'sharma', 'yadav', 'smith', // keep surnames disambiguated by check below
  ]);
  for (const tok of tokens) {
    if (tok.length < 4 || STOP_NAME_WORDS.has(tok) && !['sharma', 'yadav', 'singh', 'smith'].includes(tok)) continue;
    const matches = players.filter(p => cleanToken(p.name).split(' ').includes(tok));
    if (matches.length === 1) {
      resolved.set(matches[0].playerId, matches[0]);
    } else if (matches.length > 1) {
      // Only mark ambiguous if none of those candidates are already specifically resolved by full/first name
      const alreadySpecific = matches.some(m => resolved.has(m.playerId));
      if (!alreadySpecific) {
        for (const m of matches) ambiguous.set(m.playerId, m);
      }
    }
  }

  return {
    resolved: Array.from(resolved.values()),
    ambiguous: Array.from(ambiguous.values()),
  };
}

export function extractTeamsFromText(
  snapshot: MatchIntelligenceSnapshot,
  text: string
): IntelligenceTeam[] {
  const cleaned = cleanToken(text);
  const tokens = new Set(cleaned.split(' ').filter(Boolean));
  const found: IntelligenceTeam[] = [];

  const hindiAliases: Record<string, string[]> = {
    IND: ['india', 'ind', 'bharat', 'इंडिया', 'भारत'],
    AUS: ['australia', 'aus', 'aussies', 'ऑस्ट्रेलिया'],
  };

  for (const team of snapshot.teams) {
    const tName = cleanToken(team.name);
    const tShort = cleanToken(team.shortName);
    const firstWord = tName.split(' ')[0] ?? '';
    const aliases = hindiAliases[team.shortName.toUpperCase()] ?? [];
    if (
      (tName && cleaned.includes(tName)) ||
      (tShort && tokens.has(tShort)) ||
      (firstWord.length >= 3 && tokens.has(firstWord)) ||
      aliases.some(a => tokens.has(a) || cleaned.includes(a))
    ) {
      found.push(team);
    }
  }
  return found;
}
