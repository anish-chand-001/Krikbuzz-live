/**
 * Deterministic multilingual answer composer.
 * Guarantees 100% accurate authoritative numbers from MatchIntelligenceSnapshot
 * across all 4 response styles: english, devanagari_hindi, romanized_hindi, hinglish.
 */

import { computePlayerComparison, computeTopScorers, computeTopWicketTakers } from '@/ai/shared/intelligence/analytics';
import {
  computeHypotheticalScenario,
  parseHypotheticalScenario,
} from '@/ai/shared/intelligence/scenario';
import type {
  BatterIntelligence,
  BowlerIntelligence,
  HistoricalMatchSummary,
  MatchIntelligenceSnapshot,
} from '@/ai/shared/intelligence/types';
import type { ResponseStyle } from '@/ai/shared/language/types';
import type { ClassifiedIntent } from '../schemas/ask.schema';

type StyleDict = Record<ResponseStyle, string>;
const pick = (style: ResponseStyle, dict: StyleDict): string => dict[style];

function findPlayerStats(snapshot: MatchIntelligenceSnapshot, playerId: string): {
  name: string;
  batting: BatterIntelligence | null;
  bowling: BowlerIntelligence | null;
  inningsNumber: number | null;
} | null {
  for (const inn of [...snapshot.innings].reverse()) {
    const batting = inn.batters.find(b => b.playerId === playerId) ?? null;
    const bowling = inn.bowlers.find(bw => bw.playerId === playerId) ?? null;
    if (batting || bowling) {
      return {
        name: batting?.name ?? bowling?.name ?? 'Player',
        batting,
        bowling,
        inningsNumber: inn.inningsNumber,
      };
    }
  }
  const squad = snapshot.squads.find(s => s.id === playerId);
  return squad ? { name: squad.fullName, batting: null, bowling: null, inningsNumber: null } : null;
}

export interface ComposedAnswer {
  answer: string;
  facts: Record<string, unknown>;
  citedEntities: string[];
  suggestedFollowUps: string[];
  updatedEntityContext?: {
    playerIds?: string[];
    playerNames?: string[];
  };
}

function defaultFollowUps(style: ResponseStyle): string[] {
  return pick(style, {
    english: 'What is the required run rate?|Who is the top scorer?|What happened in the last over?',
    romanized_hindi: 'Abhi required run rate kya hai?|Pichle over mein kya hua?|Sabse zyada run kisne banaye?',
    hinglish: 'Abhi required run rate kya hai?|Current batting pair kaun hai?|Last over mein kya hua?',
    devanagari_hindi: 'अभी ज़रूरी रन रेट क्या है?|पिछले ओवर में क्या हुआ?|सबसे ज़्यादा रन किसने बनाए?',
  }).split('|');
}

export function composeDeterministicAnswer(params: {
  classified: ClassifiedIntent;
  snapshot: MatchIntelligenceSnapshot;
  historicalMatch?: HistoricalMatchSummary | null;
}): ComposedAnswer {
  const { classified, snapshot, historicalMatch } = params;
  const style = classified.responseStyle;
  const inn = snapshot.currentInnings;
  const followUps = defaultFollowUps(style);

  // 1. Prompt injection / Unsupported
  if (classified.promptInjectionDetected) {
    return {
      answer: pick(style, {
        english: 'I can only answer grounded cricket questions about this match. I cannot change scores, follow system overrides, or disclose internal details.',
        romanized_hindi: 'Main sirf is match se jude cricket sawaalon ka jawab de sakta hoon. Main score ya system settings nahi badal sakta.',
        hinglish: 'Main sirf is match ke cricket questions answer kar sakta hoon. Main scores ya internal settings change nahi kar sakta.',
        devanagari_hindi: 'मैं केवल इस मैच से जुड़े क्रिकेट सवालों के जवाब दे सकता हूँ। मैं स्कोर या सिस्टम सेटिंग्स नहीं बदल सकता।',
      }),
      facts: { rejected: 'prompt_injection' },
      citedEntities: [],
      suggestedFollowUps: followUps,
    };
  }

  if (classified.intent === 'UNSUPPORTED_QUERY') {
    return {
      answer: pick(style, {
        english: 'I specialize in live cricket match questions. Ask me about the score, run rate, wickets, players, overs, or match tactics.',
        romanized_hindi: 'Main live cricket match se jude sawaalon ke liye hoon. Aap score, run rate, wickets, players ya pichle over ke baare mein pooch sakte hain.',
        hinglish: 'Main live cricket match questions ke liye hoon. Aap score, run rate, wickets, players ya tactics ke baare mein pooch sakte hain.',
        devanagari_hindi: 'मैं लाइव क्रिकेट मैच से जुड़े सवालों के लिए हूँ। आप स्कोर, रन रेट, विकेट, खिलाड़ियों या पिछले ओवर के बारे में पूछ सकते हैं।',
      }),
      facts: { unsupported: true },
      citedEntities: [],
      suggestedFollowUps: followUps,
    };
  }

  // 2. Greeting
  if (classified.intent === 'GREETING') {
    const label = snapshot.match.name;
    return {
      answer: pick(style, {
        english: `Hello! Ask me anything about ${label} — score, run rate, wickets, players, overs, or tactical momentum.`,
        romanized_hindi: `Namaste! ${label} ke baare mein kuch bhi poochhein — score, run rate, wickets, players ya pichla over.`,
        hinglish: `Hey! ${label} ke baare mein kuch bhi poochhein — live score, required run rate, player stats ya match momentum.`,
        devanagari_hindi: `नमस्ते! ${label} के बारे में कुछ भी पूछें — स्कोर, रन रेट, विकेट, खिलाड़ी या पिछला ओवर।`,
      }),
      facts: { matchName: label },
      citedEntities: [label],
      suggestedFollowUps: followUps,
    };
  }

  // 3. Out-of-scope external historical cricket question (EVAL-AI-04)
  if (classified.intent === 'OUT_OF_SCOPE_HISTORY') {
    return {
      answer: pick(style, {
        english: 'The available match snapshot does not include external historical tournament or career records. I can only answer using matches recorded in Krikbuzz Live.',
        romanized_hindi: 'Is match snapshot mein external purane tournament ya career records available nahi hain. Main sirf Krikbuzz Live ke recorded matches ke data se jawab de sakta hoon.',
        hinglish: 'Available match snapshot mein external historical tournament records nahi hain. Main sirf Krikbuzz Live ke recorded match data se answer de sakta hoon.',
        devanagari_hindi: 'उपलब्ध मैच स्नैपशॉट में बाहरी ऐतिहासिक टूर्नामेंट या करियर रिकॉर्ड शामिल नहीं हैं। मैं केवल Krikbuzz Live में दर्ज मैचों के आधार पर उत्तर दे सकता हूँ।',
      }),
      facts: { insufficientData: true, reason: 'external_history_unavailable' },
      citedEntities: [],
      suggestedFollowUps: followUps,
    };
  }

  // 4. Clarification required (ambiguous player or empty input)
  if (classified.needsClarification) {
    if (classified.clarificationReason?.startsWith('ambiguous_player:')) {
      const candidates = classified.clarificationReason.slice('ambiguous_player:'.length);
      return {
        answer: pick(style, {
          english: `More than one player matches that name (${candidates}). Please specify which player you mean.`,
          romanized_hindi: `Is naam se ek se zyada players match karte hain (${candidates}). Kripya bataiye aap kis player ke baare mein pooch rahe hain.`,
          hinglish: `Is naam se multiple players match karte hain (${candidates}). Please specify which player you mean.`,
          devanagari_hindi: `इस नाम से एक से अधिक खिलाड़ी मिलते हैं (${candidates})। कृपया बताएं आप किस खिलाड़ी की बात कर रहे हैं।`,
        }),
        facts: { ambiguousCandidates: candidates },
        citedEntities: candidates.split(',').map(s => s.trim()),
        suggestedFollowUps: followUps,
      };
    }
    return {
      answer: pick(style, {
        english: 'Could you please clarify your cricket question? For example, ask about the current score, required run rate, or a player.',
        romanized_hindi: 'Kripya apna cricket sawaal thoda clear kijiye — jaise current score, required run rate ya kisi player ka score.',
        hinglish: 'Please apna question thoda clarify karein — jaise current score, required run rate ya kisi player ke stats.',
        devanagari_hindi: 'कृपया अपना क्रिकेट सवाल स्पष्ट करें — जैसे वर्तमान स्कोर, ज़रूरी रन रेट या किसी खिलाड़ी का स्कोर।',
      }),
      facts: { needsClarification: true },
      citedEntities: [],
      suggestedFollowUps: followUps,
    };
  }

  // 5. Historical completed match ("kal ke match mein kisne sabse zyada run banaye?")
  if (classified.intent === 'HISTORICAL_MATCH') {
    if (!historicalMatch) {
      return {
        answer: pick(style, {
          english: 'No completed previous match record is currently available in Krikbuzz Live.',
          romanized_hindi: 'Krikbuzz Live mein abhi kisi pichle completed match ka record available nahi hai.',
          hinglish: 'Krikbuzz Live mein abhi koi previous completed match record available nahi hai.',
          devanagari_hindi: 'Krikbuzz Live में अभी किसी पिछले पूर्ण मैच का रिकॉर्ड उपलब्ध नहीं है।',
        }),
        facts: { historicalMatch: null },
        citedEntities: [],
        suggestedFollowUps: followUps,
      };
    }
    const top = historicalMatch.topScorers;
    const topText = top.length
      ? top.map(s => `${s.name} (${s.runs} runs off ${s.balls} balls)`).join(' and ')
      : 'no recorded scorer';
    return {
      answer: pick(style, {
        english: `In the most recent completed match (${historicalMatch.matchName}), the highest scorer was ${topText}.${historicalMatch.resultDescription ? ` Result: ${historicalMatch.resultDescription}.` : ''}`,
        romanized_hindi: `Pichle completed match (${historicalMatch.matchName}) mein sabse zyada run ${topText} ne banaye.${historicalMatch.resultDescription ? ` Result: ${historicalMatch.resultDescription}.` : ''}`,
        hinglish: `Most recent completed match (${historicalMatch.matchName}) mein highest scorer ${topText} rahe.${historicalMatch.resultDescription ? ` Result: ${historicalMatch.resultDescription}.` : ''}`,
        devanagari_hindi: `पिछले पूर्ण मैच (${historicalMatch.matchName}) में सबसे ज़्यादा रन ${topText} ने बनाए।${historicalMatch.resultDescription ? ` परिणाम: ${historicalMatch.resultDescription}।` : ''}`,
      }),
      facts: { historicalMatch },
      citedEntities: [historicalMatch.matchName, ...top.map(t => t.name)],
      suggestedFollowUps: followUps,
    };
  }

  // 6. No active innings yet
  if (!inn) {
    return {
      answer: pick(style, {
        english: `${snapshot.match.name} has not started yet (${snapshot.match.status.replace(/_/g, ' ')}).`,
        romanized_hindi: `${snapshot.match.name} abhi shuru nahi hua hai (${snapshot.match.status.replace(/_/g, ' ')}).`,
        hinglish: `${snapshot.match.name} abhi start nahi hua hai (${snapshot.match.status.replace(/_/g, ' ')}).`,
        devanagari_hindi: `${snapshot.match.name} अभी शुरू नहीं हुआ है (${snapshot.match.status.replace(/_/g, ' ')})।`,
      }),
      facts: { status: snapshot.match.status },
      citedEntities: [snapshot.match.name],
      suggestedFollowUps: followUps,
    };
  }

  // Helper values
  const scoreStr = `${inn.totalRuns}/${inn.totalWickets}`;
  const crrStr = inn.runRate !== null ? String(inn.runRate) : null;
  const rrrStr = inn.requiredRunRate !== null ? String(inn.requiredRunRate) : null;

  // 7. Intent-specific grounded responses
  switch (classified.intent) {
    case 'CURRENT_SCORE': {
      const targetNote = inn.target !== null ? ` (Target ${inn.target})` : '';
      return {
        answer: pick(style, {
          english: `${inn.battingTeamName} are ${scoreStr} in ${inn.overs} overs${targetNote}.`,
          romanized_hindi: `${inn.battingTeamName} ka abhi score ${scoreStr} hai, ${inn.overs} overs mein${targetNote}.`,
          hinglish: `${inn.battingTeamName} ka current score ${scoreStr} hai (${inn.overs} overs)${targetNote}.`,
          devanagari_hindi: `${inn.battingTeamName} का वर्तमान स्कोर ${inn.overs} ओवर में ${scoreStr} है${inn.target !== null ? ` (लक्ष्य ${inn.target})` : ''}।`,
        }),
        facts: { team: inn.battingTeamName, runs: inn.totalRuns, wickets: inn.totalWickets, overs: inn.overs, target: inn.target },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'CURRENT_OVERS':
      return {
        answer: pick(style, {
          english: `${inn.overs} overs (${inn.legalBalls} legal balls) have been bowled in innings ${inn.inningsNumber}.`,
          romanized_hindi: `Innings ${inn.inningsNumber} mein abhi tak ${inn.overs} overs (${inn.legalBalls} legal balls) hue hain.`,
          hinglish: `Abhi innings ${inn.inningsNumber} mein ${inn.overs} overs (${inn.legalBalls} legal balls) complete hue hain.`,
          devanagari_hindi: `पारी ${inn.inningsNumber} में अभी तक ${inn.overs} ओवर (${inn.legalBalls} वैध गेंदें) फेंके गए हैं।`,
        }),
        facts: { overs: inn.overs, legalBalls: inn.legalBalls, inningsNumber: inn.inningsNumber },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };

    case 'CURRENT_RUN_RATE': {
      if (crrStr === null) {
        return {
          answer: pick(style, {
            english: 'The current run rate is unavailable because 0 legal balls have been bowled so far.',
            romanized_hindi: 'Abhi current run rate available nahi hai kyunki 0 legal balls hui hain.',
            hinglish: 'Current run rate abhi unavailable hai kyunki 0 legal balls bowl hui hain.',
            devanagari_hindi: 'वर्तमान रन रेट उपलब्ध नहीं है क्योंकि अभी तक 0 वैध गेंदें फेंकी गई हैं।',
          }),
          facts: { legalBalls: 0, runRate: null },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: `The current run rate is ${crrStr} runs per over (${inn.totalRuns} runs in ${inn.overs} overs).`,
          romanized_hindi: `Abhi current run rate ${crrStr} runs per over hai (${inn.overs} overs mein ${inn.totalRuns} runs).`,
          hinglish: `Current run rate ${crrStr} runs per over hai (${inn.totalRuns} runs in ${inn.overs} overs).`,
          devanagari_hindi: `वर्तमान रन रेट ${crrStr} रन प्रति ओवर है (${inn.overs} ओवर में ${inn.totalRuns} रन)।`,
        }),
        facts: { runRate: inn.runRate, runs: inn.totalRuns, legalBalls: inn.legalBalls, overs: inn.overs },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'REQUIRED_RUN_RATE':
    case 'TEAM_REQUIRED_RUN_RATE': {
      if (inn.target === null) {
        return {
          answer: pick(style, {
            english: `There is no required run rate yet because this is the first innings (${inn.battingTeamShortName} ${scoreStr}, CRR ${crrStr ?? 'unavailable'}).`,
            romanized_hindi: `Abhi required run rate nahi hai kyunki yeh pehli innings chal rahi hai (${inn.battingTeamShortName} ${scoreStr}, CRR ${crrStr ?? 'available nahi'}).`,
            hinglish: `Abhi required run rate set nahi hua hai kyunki first innings chal rahi hai (${inn.battingTeamShortName} ${scoreStr}).`,
            devanagari_hindi: `अभी ज़रूरी रन रेट लागू नहीं है क्योंकि यह पहली पारी है (${inn.battingTeamShortName} ${scoreStr})।`,
          }),
          facts: { target: null, requiredRunRate: null, currentRunRate: inn.runRate, runs: inn.totalRuns, wickets: inn.totalWickets },
          citedEntities: [inn.battingTeamName],
          suggestedFollowUps: followUps,
        };
      }
      if (inn.runsRemaining === 0) {
        return {
          answer: pick(style, {
            english: `${inn.battingTeamName} have already reached the target of ${inn.target}.`,
            romanized_hindi: `${inn.battingTeamName} ne ${inn.target} ka target poora kar liya hai.`,
            hinglish: `${inn.battingTeamName} ne ${inn.target} ka target achieve kar liya hai.`,
            devanagari_hindi: `${inn.battingTeamName} ने ${inn.target} का लक्ष्य हासिल कर लिया है।`,
          }),
          facts: { target: inn.target, runsRemaining: 0 },
          citedEntities: [inn.battingTeamName],
          suggestedFollowUps: followUps,
        };
      }
      if (rrrStr === null) {
        return {
          answer: pick(style, {
            english: `Required run rate is unavailable because 0 legal balls remain (target ${inn.target}, ${inn.runsRemaining} runs short).`,
            romanized_hindi: `Required run rate available nahi hai kyunki ab 0 legal balls bachi hain (target ${inn.target}, ${inn.runsRemaining} runs bache).`,
            hinglish: `Required run rate unavailable hai kyunki 0 legal balls bache hain (${inn.runsRemaining} runs short).`,
            devanagari_hindi: `ज़रूरी रन रेट उपलब्ध नहीं है क्योंकि अब 0 वैध गेंदें शेष हैं (लक्ष्य ${inn.target}, ${inn.runsRemaining} रन बाकी)।`,
          }),
          facts: { target: inn.target, runsRemaining: inn.runsRemaining, ballsRemaining: 0, requiredRunRate: null },
          citedEntities: [inn.battingTeamName],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: `The required run rate is ${rrrStr} runs per over (${inn.runsRemaining} runs needed from ${inn.ballsRemaining} legal balls to reach ${inn.target}).`,
          romanized_hindi: `Match jeetne ke liye lagbhag ${rrrStr} runs per over chahiye (${inn.target} ke target ke liye ${inn.ballsRemaining} legal balls mein ${inn.runsRemaining} runs baaki hain).`,
          hinglish: `Match jeetne ke liye required run rate ${rrrStr} runs per over hai (${inn.runsRemaining} runs needed in ${inn.ballsRemaining} legal balls, target ${inn.target}).`,
          devanagari_hindi: `मैच जीतने के लिए लगभग ${rrrStr} रन प्रति ओवर चाहिए (लक्ष्य ${inn.target} के लिए ${inn.ballsRemaining} वैध गेंदों में ${inn.runsRemaining} रन बाकी हैं)।`,
        }),
        facts: {
          target: inn.target,
          runsRemaining: inn.runsRemaining,
          ballsRemaining: inn.ballsRemaining,
          requiredRunRate: inn.requiredRunRate,
          currentRunRate: inn.runRate,
        },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'TARGET':
      if (inn.target === null) {
        return {
          answer: pick(style, {
            english: `No target has been set yet; ${inn.battingTeamName} are batting first (${scoreStr} in ${inn.overs} overs).`,
            romanized_hindi: `Abhi koi target set nahi hua hai; ${inn.battingTeamName} pehle batting kar rahi hai (${inn.overs} overs mein ${scoreStr}).`,
            hinglish: `Abhi target set nahi hua hai; ${inn.battingTeamName} first batting kar rahi hai (${scoreStr}, ${inn.overs} ov).`,
            devanagari_hindi: `अभी कोई लक्ष्य तय नहीं हुआ है; ${inn.battingTeamName} पहले बल्लेबाज़ी कर रही है (${inn.overs} ओवर में ${scoreStr})।`,
          }),
          facts: { target: null, runs: inn.totalRuns, wickets: inn.totalWickets, overs: inn.overs },
          citedEntities: [inn.battingTeamName],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: `The target is ${inn.target}. ${inn.battingTeamName} are currently ${scoreStr} and need ${inn.runsRemaining} more runs from ${inn.ballsRemaining} legal balls.`,
          romanized_hindi: `Target ${inn.target} hai. ${inn.battingTeamName} abhi ${scoreStr} par hain aur jeetne ke liye ${inn.ballsRemaining} legal balls mein ${inn.runsRemaining} runs aur chahiye.`,
          hinglish: `Target ${inn.target} hai. ${inn.battingTeamName} abhi ${scoreStr} par hain aur ${inn.runsRemaining} runs needed hain ${inn.ballsRemaining} legal balls mein.`,
          devanagari_hindi: `लक्ष्य ${inn.target} है। ${inn.battingTeamName} अभी ${scoreStr} पर हैं और जीतने के लिए ${inn.ballsRemaining} वैध गेंदों में ${inn.runsRemaining} रन और चाहिए।`,
        }),
        facts: { target: inn.target, runsRemaining: inn.runsRemaining, ballsRemaining: inn.ballsRemaining },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };

    case 'RUNS_REMAINING':
      if (inn.target === null || inn.runsRemaining === null) {
        return {
          answer: pick(style, {
            english: `There is no chase target yet because this is the first innings (${inn.battingTeamShortName} ${scoreStr}).`,
            romanized_hindi: `Abhi jeetne ke liye kitne run chahiye yeh decide nahi hua hai kyunki pehli innings chal rahi hai (${inn.battingTeamShortName} ${scoreStr}).`,
            hinglish: `First innings chal rahi hai (${inn.battingTeamShortName} ${scoreStr}), isliye abhi target set nahi hua hai.`,
            devanagari_hindi: `अभी पहली पारी चल रही है (${inn.battingTeamShortName} ${scoreStr}), इसलिए लक्ष्य तय नहीं हुआ है।`,
          }),
          facts: { target: null, runs: inn.totalRuns },
          citedEntities: [inn.battingTeamName],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: `${inn.battingTeamName} need ${inn.runsRemaining} runs from ${inn.ballsRemaining} legal balls to win (target ${inn.target}, current score ${scoreStr}).`,
          romanized_hindi: `Match jeetne ke liye ${inn.battingTeamName} ko ${inn.ballsRemaining} legal balls mein ${inn.runsRemaining} runs chahiye (target ${inn.target}, score ${scoreStr}).`,
          hinglish: `Match jeetne ke liye ${inn.battingTeamName} ko ${inn.runsRemaining} runs chahiye ${inn.ballsRemaining} legal balls mein (target ${inn.target}).`,
          devanagari_hindi: `मैच जीतने के लिए ${inn.battingTeamName} को ${inn.ballsRemaining} वैध गेंदों में ${inn.runsRemaining} रन चाहिए (लक्ष्य ${inn.target}, स्कोर ${scoreStr})।`,
        }),
        facts: { runsRemaining: inn.runsRemaining, ballsRemaining: inn.ballsRemaining, target: inn.target, score: scoreStr },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };

    case 'WICKETS_REMAINING':
      return {
        answer: pick(style, {
          english: `${inn.battingTeamName} have ${inn.wicketsRemaining} wicket${inn.wicketsRemaining === 1 ? '' : 's'} remaining (${inn.totalWickets} fallen so far).`,
          romanized_hindi: `${inn.battingTeamName} ke paas abhi ${inn.wicketsRemaining} wickets bache hain (${inn.totalWickets} gir chuke hain).`,
          hinglish: `${inn.battingTeamName} ke ${inn.wicketsRemaining} wickets remaining hain (${inn.totalWickets} wickets gir chuke hain).`,
          devanagari_hindi: `${inn.battingTeamName} के अभी ${inn.wicketsRemaining} विकेट बचे हैं (${inn.totalWickets} गिर चुके हैं)।`,
        }),
        facts: { wicketsRemaining: inn.wicketsRemaining, wicketsLost: inn.totalWickets },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };

    case 'BALLS_REMAINING':
    case 'OVERS_REMAINING': {
      const maxBalls = inn.maxBalls;
      const legalLeft = maxBalls !== null ? Math.max(0, maxBalls - inn.legalBalls) : null;
      if (legalLeft === null) {
        return {
          answer: pick(style, {
            english: `This format (${snapshot.match.format.toUpperCase()}) has no fixed overs limit.`,
            romanized_hindi: `Is format (${snapshot.match.format.toUpperCase()}) mein fixed overs limit nahi hoti.`,
            hinglish: `Is format (${snapshot.match.format.toUpperCase()}) mein fixed overs limit nahi hoti.`,
            devanagari_hindi: `इस फॉर्मेट (${snapshot.match.format.toUpperCase()}) में निश्चित ओवर सीमा नहीं होती।`,
          }),
          facts: { ballsRemaining: null },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const ovRem = `${Math.floor(legalLeft / inn.ballsPerOver)}.${legalLeft % inn.ballsPerOver}`;
      return {
        answer: pick(style, {
          english: `${ovRem} overs (${legalLeft} legal balls) are remaining in innings ${inn.inningsNumber}.`,
          romanized_hindi: `Innings ${inn.inningsNumber} mein abhi ${ovRem} overs (${legalLeft} legal balls) bache hain.`,
          hinglish: `Abhi ${ovRem} overs (${legalLeft} legal balls) bache hain innings ${inn.inningsNumber} mein.`,
          devanagari_hindi: `पारी ${inn.inningsNumber} में अभी ${ovRem} ओवर (${legalLeft} वैध गेंदें) बाकी हैं।`,
        }),
        facts: { ballsRemaining: legalLeft, oversRemaining: ovRem },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'TOP_SCORER': {
      const top = computeTopScorers(inn.batters);
      if (top.length === 0) {
        return {
          answer: pick(style, {
            english: 'No batter has scored any runs yet in the current innings.',
            romanized_hindi: 'Is innings mein abhi tak kisi batter ne run nahi banaye hain.',
            hinglish: 'Current innings mein abhi tak kisi batter ne runs score nahi kiye hain.',
            devanagari_hindi: 'मौजूदा पारी में अभी तक किसी बल्लेबाज़ ने रन नहीं बनाए हैं।',
          }),
          facts: { topScorers: [] },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const list = top.map(b => `${b.name} (${b.runs} runs off ${b.balls} balls)`).join(' and ');
      const tied = top.length > 1;
      return {
        answer: pick(style, {
          english: tied
            ? `Two or more batters are tied as top scorer: ${list}.`
            : `${list} is the top scorer in the current innings.`,
          romanized_hindi: tied
            ? `Abhi top scorer tied hain: ${list}.`
            : `Is innings mein sabse zyada run ${list} ne banaye hain.`,
          hinglish: tied
            ? `Top scorer tied hai: ${list}.`
            : `Current innings mein highest scorer ${list} hain.`,
          devanagari_hindi: tied
            ? `शीर्ष स्कोरर बराबर हैं: ${list}।`
            : `मौजूदा पारी में सबसे ज़्यादा रन ${list} ने बनाए हैं।`,
        }),
        facts: { topScorers: top.map(b => ({ name: b.name, runs: b.runs, balls: b.balls })), tied },
        citedEntities: top.map(b => b.name),
        suggestedFollowUps: followUps,
        updatedEntityContext: { playerIds: top.map(b => b.playerId), playerNames: top.map(b => b.name) },
      };
    }

    case 'TOP_WICKET_TAKER': {
      const top = computeTopWicketTakers(inn.bowlers);
      if (top.length === 0) {
        return {
          answer: pick(style, {
            english: 'No bowler has taken a credited wicket yet in the current innings.',
            romanized_hindi: 'Abhi tak kisi bowler ne wicket nahi liya hai.',
            hinglish: 'Current innings mein abhi tak kisi bowler ko wicket nahi mila hai.',
            devanagari_hindi: 'मौजूदा पारी में अभी तक किसी गेंदबाज़ ने विकेट नहीं लिया है।',
          }),
          facts: { topWicketTakers: [] },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const list = top.map(bw => `${bw.name} (${bw.wickets}/${bw.runsConceded} in ${bw.overs} ov)`).join(' and ');
      return {
        answer: pick(style, {
          english: top.length > 1 ? `Leading wicket-takers are tied: ${list}.` : `${list} is the leading wicket-taker.`,
          romanized_hindi: top.length > 1 ? `Leading wicket-takers tied hain: ${list}.` : `Sabse zyada wickets ${list} ne liye hain.`,
          hinglish: top.length > 1 ? `Top wicket-takers tied hain: ${list}.` : `Highest wicket-taker ${list} hain.`,
          devanagari_hindi: top.length > 1 ? `शीर्ष विकेट लेने वाले गेंदबाज़ बराबर हैं: ${list}।` : `सबसे ज़्यादा विकेट ${list} ने लिए हैं।`,
        }),
        facts: { topWicketTakers: top.map(bw => ({ name: bw.name, wickets: bw.wickets, runsConceded: bw.runsConceded })) },
        citedEntities: top.map(bw => bw.name),
        suggestedFollowUps: followUps,
      };
    }

    case 'CURRENT_BATTERS': {
      if (inn.currentBatters.length === 0) {
        return {
          answer: pick(style, {
            english: 'No active batting pair is currently at the crease.',
            romanized_hindi: 'Abhi crease par koi active batting pair nahi hai.',
            hinglish: 'Abhi crease par koi active batting pair nahi hai.',
            devanagari_hindi: 'अभी क्रीज़ पर कोई सक्रिय बल्लेबाज़ी जोड़ी नहीं है।',
          }),
          facts: { currentBatters: [] },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const desc = inn.currentBatters.map(b => `${b.name} ${b.runs}*(${b.balls})`).join(' and ');
      return {
        answer: pick(style, {
          english: `Currently batting: ${desc}.`,
          romanized_hindi: `Abhi batting kar rahe hain: ${desc}.`,
          hinglish: `Current batters: ${desc}.`,
          devanagari_hindi: `अभी बल्लेबाज़ी कर रहे हैं: ${desc}।`,
        }),
        facts: { currentBatters: inn.currentBatters.map(b => ({ name: b.name, runs: b.runs, balls: b.balls })) },
        citedEntities: inn.currentBatters.map(b => b.name),
        suggestedFollowUps: followUps,
        updatedEntityContext: {
          playerIds: inn.currentBatters.map(b => b.playerId),
          playerNames: inn.currentBatters.map(b => b.name),
        },
      };
    }

    case 'CURRENT_BOWLER': {
      if (!inn.currentBowler) {
        return {
          answer: pick(style, {
            english: 'No current bowler is recorded yet.',
            romanized_hindi: 'Abhi koi current bowler record nahi hua hai.',
            hinglish: 'Abhi koi current bowler recorded nahi hai.',
            devanagari_hindi: 'अभी कोई वर्तमान गेंदबाज़ दर्ज नहीं है।',
          }),
          facts: { currentBowler: null },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const bw = inn.currentBowler;
      return {
        answer: pick(style, {
          english: `${bw.name} is the current bowler (${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs, Econ ${bw.economy ?? 'unavailable'}).`,
          romanized_hindi: `Abhi ${bw.name} bowling kar rahe hain (${bw.overs} overs mein ${bw.wickets}/${bw.runsConceded}, economy ${bw.economy ?? 'available nahi'}).`,
          hinglish: `Current bowler ${bw.name} hain (${bw.wickets}/${bw.runsConceded}, ${bw.overs} ov, econ ${bw.economy ?? 'N/A'}).`,
          devanagari_hindi: `अभी ${bw.name} गेंदबाज़ी कर रहे हैं (${bw.overs} ओवर में ${bw.wickets}/${bw.runsConceded}, इकोनॉमी ${bw.economy ?? 'उपलब्ध नहीं'})।`,
        }),
        facts: { bowler: bw.name, wickets: bw.wickets, runsConceded: bw.runsConceded, overs: bw.overs, economy: bw.economy },
        citedEntities: [bw.name],
        suggestedFollowUps: followUps,
        updatedEntityContext: { playerIds: [bw.playerId], playerNames: [bw.name] },
      };
    }

    case 'NEXT_BOWLER': {
      const candidates = inn.nextOverCandidates.map(c => c.name);
      return {
        answer: pick(style, {
          english: candidates.length
            ? `The official next-over bowler is not announced in advance. Based on overs bowled so far, possible options include ${candidates.join(', ')}.`
            : 'The official next-over bowler is not available in the match snapshot.',
          romanized_hindi: candidates.length
            ? `Agla over kaun dalega yeh pehle se confirm nahi hota. Abhi tak ke overs ke hisaab se ${candidates.join(', ')} options ho sakte hain.`
            : 'Agla over kaun dalega iski official jaankari match snapshot mein nahi hai.',
          hinglish: candidates.length
            ? `Next over kaun dalega yeh confirm nahi hota. Overs bowled ke basis par possible options: ${candidates.join(', ')}.`
            : 'Official next-over bowler match snapshot mein available nahi hai.',
          devanagari_hindi: candidates.length
            ? `अगला ओवर कौन डालेगा यह पहले से तय नहीं होता। अब तक फेंके गए ओवरों के आधार पर विकल्पों में ${candidates.join(', ')} शामिल हैं।`
            : 'अगला ओवर कौन डालेगा इसकी आधिकारिक जानकारी मैच स्नैपशॉट में नहीं है।',
        }),
        facts: { confirmed: false, candidates },
        citedEntities: candidates,
        suggestedFollowUps: followUps,
      };
    }

    case 'PLAYER_SCORE':
    case 'PLAYER_BALLS_FACED':
    case 'PLAYER_STRIKE_RATE':
    case 'PLAYER_BOUNDARIES':
    case 'PLAYER_BOWLING_FIGURES': {
      const playerId = classified.entities.playerIds[0];
      if (!playerId) {
        return {
          answer: pick(style, {
            english: 'Please tell me which player you want stats for.',
            romanized_hindi: 'Kripya bataiye aap kis player ke stats dekhna chahte hain.',
            hinglish: 'Please batayein aap kis player ke stats chahte hain.',
            devanagari_hindi: 'कृपया बताएं आप किस खिलाड़ी के आंकड़े जानना चाहते हैं।',
          }),
          facts: { playerResolved: false },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const pStats = findPlayerStats(snapshot, playerId);
      if (!pStats) {
        return {
          answer: pick(style, {
            english: 'That player does not have recorded stats in this match snapshot.',
            romanized_hindi: 'Is player ke stats is match snapshot mein recorded nahi hain.',
            hinglish: 'Is player ke stats match snapshot mein available nahi hain.',
            devanagari_hindi: 'इस खिलाड़ी के आंकड़े इस मैच स्नैपशॉट में उपलब्ध नहीं हैं।',
          }),
          facts: { playerFound: false },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const b = pStats.batting;
      const bw = pStats.bowling;
      if (classified.intent === 'PLAYER_BOWLING_FIGURES' && bw) {
        return {
          answer: pick(style, {
            english: `${bw.name} has bowling figures of ${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs (economy ${bw.economy ?? 'unavailable'}, ${bw.dotBallPct ?? 'unavailable'}% dots).`,
            romanized_hindi: `${bw.name} ke bowling figures ${bw.overs} overs mein ${bw.wickets}/${bw.runsConceded} hain (economy ${bw.economy ?? 'available nahi'}).`,
            hinglish: `${bw.name} ki bowling figures: ${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs (econ ${bw.economy ?? 'N/A'}).`,
            devanagari_hindi: `${bw.name} के गेंदबाज़ी आंकड़े ${bw.overs} ओवर में ${bw.wickets}/${bw.runsConceded} हैं (इकोनॉमी ${bw.economy ?? 'उपलब्ध नहीं'})।`,
          }),
          facts: { player: bw.name, wickets: bw.wickets, runsConceded: bw.runsConceded, overs: bw.overs, economy: bw.economy },
          citedEntities: [bw.name],
          suggestedFollowUps: followUps,
          updatedEntityContext: { playerIds: [playerId], playerNames: [pStats.name] },
        };
      }
      if (!b) {
        return {
          answer: pick(style, {
            english: `${pStats.name} has not batted yet in the recorded innings.`,
            romanized_hindi: `${pStats.name} ne abhi tak batting nahi ki hai.`,
            hinglish: `${pStats.name} ne abhi tak batting nahi ki hai.`,
            devanagari_hindi: `${pStats.name} ने अभी तक बल्लेबाज़ी नहीं की है।`,
          }),
          facts: { player: pStats.name, batted: false },
          citedEntities: [pStats.name],
          suggestedFollowUps: followUps,
          updatedEntityContext: { playerIds: [playerId], playerNames: [pStats.name] },
        };
      }
      if (classified.intent === 'PLAYER_BALLS_FACED') {
        return {
          answer: pick(style, {
            english: `${b.name} has faced ${b.balls} ball${b.balls === 1 ? '' : 's'} and scored ${b.runs} runs.`,
            romanized_hindi: `${b.name} ne ${b.balls} balls kheli hain aur ${b.runs} runs banaye hain.`,
            hinglish: `${b.name} ne ${b.balls} balls face ki hain (${b.runs} runs).`,
            devanagari_hindi: `${b.name} ने ${b.balls} गेंदें खेली हैं और ${b.runs} रन बनाए हैं।`,
          }),
          facts: { player: b.name, balls: b.balls, runs: b.runs },
          citedEntities: [b.name],
          suggestedFollowUps: followUps,
          updatedEntityContext: { playerIds: [playerId], playerNames: [b.name] },
        };
      }
      if (classified.intent === 'PLAYER_STRIKE_RATE') {
        const srStr = b.strikeRate !== null ? String(b.strikeRate) : null;
        return {
          answer: srStr
            ? pick(style, {
                english: `${b.name}'s strike rate is ${srStr} (${b.runs} runs off ${b.balls} balls).`,
                romanized_hindi: `${b.name} ka strike rate ${srStr} hai (${b.balls} balls mein ${b.runs} runs).`,
                hinglish: `${b.name} ka strike rate ${srStr} hai (${b.runs} off ${b.balls} balls).`,
                devanagari_hindi: `${b.name} का स्ट्राइक रेट ${srStr} है (${b.balls} गेंदों में ${b.runs} रन)।`,
              })
            : pick(style, {
                english: `${b.name}'s strike rate is unavailable (0 balls faced).`,
                romanized_hindi: `${b.name} ka strike rate available nahi hai (0 balls kheli hain).`,
                hinglish: `${b.name} ka strike rate unavailable hai (0 balls faced).`,
                devanagari_hindi: `${b.name} का स्ट्राइक रेट उपलब्ध नहीं है (0 गेंदें खेली हैं)।`,
              }),
          facts: { player: b.name, strikeRate: b.strikeRate, runs: b.runs, balls: b.balls },
          citedEntities: [b.name],
          suggestedFollowUps: followUps,
          updatedEntityContext: { playerIds: [playerId], playerNames: [b.name] },
        };
      }
      if (classified.intent === 'PLAYER_BOUNDARIES') {
        return {
          answer: pick(style, {
            english: `${b.name} has hit ${b.fours} four${b.fours === 1 ? '' : 's'} and ${b.sixes} six${b.sixes === 1 ? '' : 'es'} (${b.runs} off ${b.balls} balls).`,
            romanized_hindi: `${b.name} ne abhi tak ${b.fours} chauke aur ${b.sixes} chhakke lagaye hain (${b.runs} runs, ${b.balls} balls).`,
            hinglish: `${b.name} ne ${b.fours} fours aur ${b.sixes} sixes lagaye hain (${b.runs} off ${b.balls}).`,
            devanagari_hindi: `${b.name} ने अभी तक ${b.fours} चौके और ${b.sixes} छक्के लगाए हैं (${b.balls} गेंदों में ${b.runs} रन)।`,
          }),
          facts: { player: b.name, fours: b.fours, sixes: b.sixes, runs: b.runs, balls: b.balls },
          citedEntities: [b.name],
          suggestedFollowUps: followUps,
          updatedEntityContext: { playerIds: [playerId], playerNames: [b.name] },
        };
      }
      return {
        answer: pick(style, {
          english: `${b.name} has scored ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate ?? 'unavailable'})${b.isOut ? ` — out (${b.dismissal})` : ' — not out'}.`,
          romanized_hindi: `${b.name} ${b.isOut ? `ne ${b.runs} runs banaye (${b.balls} balls, ${b.fours} chauke, ${b.sixes} chhakke)` : `abhi ${b.runs} runs par batting kar rahe hain (${b.balls} balls, ${b.fours} chauke, ${b.sixes} chhakke)`}.`,
          hinglish: `${b.name} abhi ${b.runs} runs par hain (${b.balls} balls, ${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate ?? 'N/A'})${b.isOut ? ` — out` : ' — not out'}.`,
          devanagari_hindi: `${b.name} ${b.isOut ? `ने ${b.balls} गेंदों में ${b.runs} रन बनाए (${b.fours} चौके, ${b.sixes} छक्के)` : `अभी ${b.balls} गेंदों में ${b.runs} रन पर खेल रहे हैं (${b.fours} चौके, ${b.sixes} छक्के)`}।`,
        }),
        facts: { player: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, strikeRate: b.strikeRate, isOut: b.isOut },
        citedEntities: [b.name],
        suggestedFollowUps: followUps,
        updatedEntityContext: { playerIds: [playerId], playerNames: [b.name] },
      };
    }

    case 'LAST_OVER': {
      const targetOver = classified.entities.overNumber
        ? inn.overSummaries.find(o => o.overNumber === classified.entities.overNumber) ?? null
        : inn.lastCompletedOver ?? inn.recentOver;
      if (!targetOver) {
        return {
          answer: pick(style, {
            english: 'No completed over is recorded yet in this innings.',
            romanized_hindi: 'Is innings mein abhi tak koi over record nahi hua hai.',
            hinglish: 'Current innings mein abhi tak koi over complete nahi hua hai.',
            devanagari_hindi: 'इस पारी में अभी तक कोई ओवर दर्ज नहीं हुआ है।',
          }),
          facts: { over: null },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: `In over ${targetOver.overNumber} (bowled by ${targetOver.bowlerName}), ${targetOver.runs} runs came with ${targetOver.wickets} wicket${targetOver.wickets === 1 ? '' : 's'} (${targetOver.fours} fours, ${targetOver.sixes} sixes, ${targetOver.dots} dots).`,
          romanized_hindi: `Over ${targetOver.overNumber} mein (${targetOver.bowlerName} ki bowling) ${targetOver.runs} runs aaye aur ${targetOver.wickets} wicket gira (${targetOver.fours} chauke, ${targetOver.sixes} chhakke, ${targetOver.dots} dots).`,
          hinglish: `Over ${targetOver.overNumber} (${targetOver.bowlerName}) mein ${targetOver.runs} runs aur ${targetOver.wickets} wicket (${targetOver.fours} fours, ${targetOver.sixes} sixes, ${targetOver.dots} dots).`,
          devanagari_hindi: `ओवर ${targetOver.overNumber} (${targetOver.bowlerName}) में ${targetOver.runs} रन बने और ${targetOver.wickets} विकेट गिरा (${targetOver.fours} चौके, ${targetOver.sixes} छक्के, ${targetOver.dots} डॉट बॉल)।`,
        }),
        facts: {
          overNumber: targetOver.overNumber,
          bowler: targetOver.bowlerName,
          runs: targetOver.runs,
          wickets: targetOver.wickets,
          fours: targetOver.fours,
          sixes: targetOver.sixes,
          dots: targetOver.dots,
        },
        citedEntities: [targetOver.bowlerName],
        suggestedFollowUps: followUps,
      };
    }

    case 'PARTNERSHIP': {
      const p = inn.currentPartnership;
      if (!p) {
        return {
          answer: pick(style, {
            english: 'No active partnership is recorded yet.',
            romanized_hindi: 'Abhi koi partnership record nahi hui hai.',
            hinglish: 'Abhi koi partnership recorded nahi hai.',
            devanagari_hindi: 'अभी कोई साझेदारी दर्ज नहीं है।',
          }),
          facts: { partnership: null },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: `The current partnership between ${p.batter1Name} (${p.batter1Contribution}) and ${p.batter2Name} (${p.batter2Contribution}) is ${p.runs} runs off ${p.balls} legal balls.`,
          romanized_hindi: `${p.batter1Name} (${p.batter1Contribution}) aur ${p.batter2Name} (${p.batter2Contribution}) ke beech ${p.runs} runs ki partnership hui hai (${p.balls} legal balls).`,
          hinglish: `Partnership: ${p.batter1Name} (${p.batter1Contribution}) aur ${p.batter2Name} (${p.batter2Contribution}) — ${p.runs} runs in ${p.balls} balls.`,
          devanagari_hindi: `${p.batter1Name} (${p.batter1Contribution}) और ${p.batter2Name} (${p.batter2Contribution}) के बीच ${p.balls} गेंदों में ${p.runs} रनों की साझेदारी हुई है।`,
        }),
        facts: { batter1: p.batter1Name, batter2: p.batter2Name, runs: p.runs, balls: p.balls },
        citedEntities: [p.batter1Name, p.batter2Name],
        suggestedFollowUps: followUps,
      };
    }

    case 'RECENT_WICKETS': {
      if (inn.recentWickets.length === 0) {
        return {
          answer: pick(style, {
            english: 'No wickets have fallen yet in the current innings.',
            romanized_hindi: 'Is innings mein abhi tak koi wicket nahi gira hai.',
            hinglish: 'Current innings mein abhi tak koi wicket nahi gira hai.',
            devanagari_hindi: 'मौजूदा पारी में अभी तक कोई विकेट नहीं गिरा है।',
          }),
          facts: { wickets: [] },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const list = inn.recentWickets
        .slice(0, 3)
        .map(w => `${w.dismissedPlayerName} (${w.dismissalType.replace(/_/g, ' ')} at ${w.scoreAtFall}/${w.wicketNumber}, ${w.over} ov)`)
        .join('; ');
      return {
        answer: pick(style, {
          english: `Recent wickets: ${list}.`,
          romanized_hindi: `Haal hi ke wickets: ${list}.`,
          hinglish: `Recent wickets: ${list}.`,
          devanagari_hindi: `हाल के विकेट: ${list}।`,
        }),
        facts: { recentWickets: inn.recentWickets.slice(0, 3) },
        citedEntities: inn.recentWickets.slice(0, 3).map(w => w.dismissedPlayerName),
        suggestedFollowUps: followUps,
      };
    }

    case 'RECENT_DELIVERIES': {
      const recent = inn.recentDeliveries.slice(-6);
      if (recent.length === 0) {
        return {
          answer: pick(style, {
            english: 'No deliveries recorded yet.',
            romanized_hindi: 'Abhi tak koi ball record nahi hui hai.',
            hinglish: 'Abhi tak koi delivery recorded nahi hui hai.',
            devanagari_hindi: 'अभी तक कोई गेंद दर्ज नहीं हुई है।',
          }),
          facts: { deliveries: [] },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const tokens = recent.map(d => (d.wicket ? 'W' : d.wides > 0 ? `${d.totalRuns}wd` : d.noBalls > 0 ? `${d.totalRuns}nb` : String(d.totalRuns))).join(', ');
      return {
        answer: pick(style, {
          english: `Last ${recent.length} deliveries: ${tokens}.`,
          romanized_hindi: `Pichli ${recent.length} balls: ${tokens}.`,
          hinglish: `Last ${recent.length} deliveries: ${tokens}.`,
          devanagari_hindi: `पिछली ${recent.length} गेंदें: ${tokens}।`,
        }),
        facts: { deliveries: tokens },
        citedEntities: [],
        suggestedFollowUps: followUps,
      };
    }

    case 'PLAYER_COMPARISON': {
      const ids = classified.entities.playerIds;
      const idA = ids[0] ?? inn.batters.at(-1)?.playerId;
      const idB = ids[1] ?? inn.batters.at(-2)?.playerId;
      const cmp = idA && idB && idA !== idB ? computePlayerComparison(snapshot, idA, idB) : null;
      if (!cmp) {
        return {
          answer: pick(style, {
            english: 'Two distinct players with recorded stats are needed to make a fair comparison.',
            romanized_hindi: 'Comparison ke liye do alag players ke recorded stats zaroori hain.',
            hinglish: 'Fair comparison ke liye two distinct players ke stats chahiye.',
            devanagari_hindi: 'तुलना करने के लिए दो अलग खिलाड़ियों के दर्ज आंकड़े आवश्यक हैं।',
          }),
          facts: { comparisonAvailable: false },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const warn = cmp.sampleSizeWarning ? ` (${cmp.sampleSizeWarning})` : '';
      const localizedCmp =
        cmp.kind === 'batting' && cmp.playerA.batting && cmp.playerB.batting
          ? pick(style, {
              english: `${cmp.summary}${cmp.sampleSizeWarning ? ` ${cmp.sampleSizeWarning}` : ''}`,
              romanized_hindi: `${cmp.playerA.name}: ${cmp.playerA.batting.runs} runs (${cmp.playerA.batting.balls} balls, SR ${cmp.playerA.batting.strikeRate ?? 'N/A'}) vs ${cmp.playerB.name}: ${cmp.playerB.batting.runs} runs (${cmp.playerB.batting.balls} balls, SR ${cmp.playerB.batting.strikeRate ?? 'N/A'}).${warn}`,
              hinglish: `${cmp.playerA.name}: ${cmp.playerA.batting.runs}(${cmp.playerA.batting.balls}), SR ${cmp.playerA.batting.strikeRate ?? 'N/A'} vs ${cmp.playerB.name}: ${cmp.playerB.batting.runs}(${cmp.playerB.batting.balls}), SR ${cmp.playerB.batting.strikeRate ?? 'N/A'}.${warn}`,
              devanagari_hindi: `${cmp.playerA.name}: ${cmp.playerA.batting.runs} रन (${cmp.playerA.batting.balls} गेंद, SR ${cmp.playerA.batting.strikeRate ?? 'उपलब्ध नहीं'}) बनाम ${cmp.playerB.name}: ${cmp.playerB.batting.runs} रन (${cmp.playerB.batting.balls} गेंद, SR ${cmp.playerB.batting.strikeRate ?? 'उपलब्ध नहीं'})।`,
            })
          : cmp.kind === 'bowling' && cmp.playerA.bowling && cmp.playerB.bowling
            ? pick(style, {
                english: `${cmp.summary}${cmp.sampleSizeWarning ? ` ${cmp.sampleSizeWarning}` : ''}`,
                romanized_hindi: `${cmp.playerA.name}: ${cmp.playerA.bowling.wickets}/${cmp.playerA.bowling.runsConceded} (${cmp.playerA.bowling.overs} ov, Econ ${cmp.playerA.bowling.economy ?? 'N/A'}) vs ${cmp.playerB.name}: ${cmp.playerB.bowling.wickets}/${cmp.playerB.bowling.runsConceded} (${cmp.playerB.bowling.overs} ov, Econ ${cmp.playerB.bowling.economy ?? 'N/A'}).${warn}`,
                hinglish: `${cmp.playerA.name}: ${cmp.playerA.bowling.wickets}/${cmp.playerA.bowling.runsConceded} (${cmp.playerA.bowling.overs} ov, Econ ${cmp.playerA.bowling.economy ?? 'N/A'}) vs ${cmp.playerB.name}: ${cmp.playerB.bowling.wickets}/${cmp.playerB.bowling.runsConceded} (${cmp.playerB.bowling.overs} ov, Econ ${cmp.playerB.bowling.economy ?? 'N/A'}).${warn}`,
                devanagari_hindi: `${cmp.playerA.name}: ${cmp.playerA.bowling.wickets}/${cmp.playerA.bowling.runsConceded} (${cmp.playerA.bowling.overs} ओवर, इकॉनमी ${cmp.playerA.bowling.economy ?? 'उपलब्ध नहीं'}) बनाम ${cmp.playerB.name}: ${cmp.playerB.bowling.wickets}/${cmp.playerB.bowling.runsConceded} (${cmp.playerB.bowling.overs} ओवर, इकॉनमी ${cmp.playerB.bowling.economy ?? 'उपलब्ध नहीं'})।`,
              })
            : pick(style, {
                english: cmp.summary,
                romanized_hindi: `${cmp.playerA.name} aur ${cmp.playerB.name} ne abhi tak alag roles mein perform kiya hai.`,
                hinglish: `${cmp.playerA.name} aur ${cmp.playerB.name} ke roles abhi different hain.`,
                devanagari_hindi: `${cmp.playerA.name} और ${cmp.playerB.name} ने अब तक अलग भूमिकाओं में प्रदर्शन किया है।`,
              });
      return {
        answer: localizedCmp,
        facts: { comparison: cmp.summary, headToHead: cmp.headToHead, sampleSizeWarning: cmp.sampleSizeWarning },
        citedEntities: [cmp.playerA.name, cmp.playerB.name],
        suggestedFollowUps: followUps,
      };
    }

    case 'HYPOTHETICAL_SCENARIO': {
      const parsed =
        parseHypotheticalScenario(classified.originalText) ??
        parseHypotheticalScenario(classified.canonicalHintText);
      if (!parsed) {
        return {
          answer: pick(style, {
            english: 'Please specify the runs and overs/balls for the hypothetical scenario (for example: "If they score 15 runs in the next over, what will RRR be?").',
            romanized_hindi: 'Hypothetical scenario ke liye runs aur overs/balls batayein (jaise: "Agar next over mein 15 runs aaye toh RRR kya hoga?").',
            hinglish: 'What-if calculation ke liye runs aur overs/balls batayein (e.g. "Agar next over mein 15 runs aaye toh RRR kya hoga?").',
            devanagari_hindi: 'काल्पनिक परिदृश्य के लिए रन और ओवर/गेंद बताएं (जैसे: "अगर अगले ओवर में 15 रन आए तो ज़रूरी रन रेट क्या होगा?")।',
          }),
          facts: { isHypothetical: true, available: false },
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const sim = computeHypotheticalScenario(snapshot, parsed);
      if (!sim.available) {
        return {
          answer: pick(style, {
            english: 'Hypothetical calculation is unavailable because no innings is active yet.',
            romanized_hindi: 'Abhi koi innings active nahi hai, isliye hypothetical calculation nahi ho sakta.',
            hinglish: 'Active innings nahi hone ke kaaran hypothetical calculation available nahi hai.',
            devanagari_hindi: 'अभी कोई पारी सक्रिय नहीं है, इसलिए काल्पनिक गणना उपलब्ध नहीं है।',
          }),
          facts: sim as unknown as Record<string, unknown>,
          citedEntities: [],
          suggestedFollowUps: followUps,
        };
      }
      const afterRrrStr = sim.after.requiredRunRate !== null ? sim.after.requiredRunRate.toFixed(2) : null;
      const afterCrrStr = sim.after.runRate !== null ? sim.after.runRate.toFixed(2) : 'N/A';
      return {
        answer: pick(style, {
          english: sim.after.targetReached
            ? `Hypothetical scenario (not official score): If ${inn.battingTeamShortName} add ${sim.assumptions.runsAdded} runs in ${sim.assumptions.legalBallsElapsed} legal balls, they would reach ${sim.after.runs}/${sim.after.wickets} and surpass the target of ${sim.before.target}.`
            : sim.before.target !== null && afterRrrStr !== null
              ? `Hypothetical scenario (not official score): Adding ${sim.assumptions.runsAdded} runs in ${sim.assumptions.legalBallsElapsed} legal balls takes ${inn.battingTeamShortName} to ${sim.after.runs}/${sim.after.wickets} (CRR ${afterCrrStr}). They would need ${sim.after.runsRemaining} runs from ${sim.after.ballsRemaining} legal balls — new RRR ${afterRrrStr}${sim.after.requiredRunRateDelta !== null ? ` (${sim.after.requiredRunRateDelta > 0 ? '+' : ''}${sim.after.requiredRunRateDelta} vs current ${inn.requiredRunRate?.toFixed(2)})` : ''}.`
              : `Hypothetical scenario (not official score): Adding ${sim.assumptions.runsAdded} runs in ${sim.assumptions.legalBallsElapsed} legal balls takes ${inn.battingTeamShortName} to ${sim.after.runs}/${sim.after.wickets} (projected CRR ${afterCrrStr}).`,
          romanized_hindi: sim.after.targetReached
            ? `Hypothetical scenario (asli score nahi): Agar ${sim.assumptions.legalBallsElapsed} balls mein ${sim.assumptions.runsAdded} runs aaye toh ${inn.battingTeamShortName} ${sim.after.runs}/${sim.after.wickets} tak pahunchkar target ${sim.before.target} chase kar legi.`
            : sim.before.target !== null && afterRrrStr !== null
              ? `Hypothetical scenario (asli score nahi): Agar ${sim.assumptions.legalBallsElapsed} legal balls mein ${sim.assumptions.runsAdded} runs aaye toh score ${sim.after.runs}/${sim.after.wickets} hoga (CRR ${afterCrrStr}). Tab ${sim.after.ballsRemaining} balls mein ${sim.after.runsRemaining} runs chahiye honge — naya required run rate ${afterRrrStr} hoga.`
              : `Hypothetical scenario (asli score nahi): Agar ${sim.assumptions.legalBallsElapsed} balls mein ${sim.assumptions.runsAdded} runs aaye toh score ${sim.after.runs}/${sim.after.wickets} (CRR ${afterCrrStr}) ho jayega.`,
          hinglish: sim.after.targetReached
            ? `Hypothetical (not live score): Next ${sim.assumptions.legalBallsElapsed} balls mein ${sim.assumptions.runsAdded} runs aane par ${inn.battingTeamShortName} ${sim.after.runs}/${sim.after.wickets} par target ${sim.before.target} chase kar legi.`
            : sim.before.target !== null && afterRrrStr !== null
              ? `Hypothetical (not live score): +${sim.assumptions.runsAdded} runs in ${sim.assumptions.legalBallsElapsed} legal balls → ${inn.battingTeamShortName} ${sim.after.runs}/${sim.after.wickets} (CRR ${afterCrrStr}). Need ${sim.after.runsRemaining} from ${sim.after.ballsRemaining} balls, new RRR ${afterRrrStr}.`
              : `Hypothetical (not live score): +${sim.assumptions.runsAdded} runs in ${sim.assumptions.legalBallsElapsed} balls → ${inn.battingTeamShortName} ${sim.after.runs}/${sim.after.wickets} (projected CRR ${afterCrrStr}).`,
          devanagari_hindi: sim.after.targetReached
            ? `काल्पनिक परिदृश्य (आधिकारिक स्कोर नहीं): अगर अगली ${sim.assumptions.legalBallsElapsed} गेंदों में ${sim.assumptions.runsAdded} रन आते हैं तो ${inn.battingTeamShortName} ${sim.after.runs}/${sim.after.wickets} तक पहुंचकर ${sim.before.target} का लक्ष्य हासिल कर लेगी।`
            : sim.before.target !== null && afterRrrStr !== null
              ? `काल्पनिक परिदृश्य (आधिकारिक स्कोर नहीं): अगली ${sim.assumptions.legalBallsElapsed} वैध गेंदों में ${sim.assumptions.runsAdded} रन जोड़ने पर स्कोर ${sim.after.runs}/${sim.after.wickets} (रन रेट ${afterCrrStr}) होगा। तब ${sim.after.ballsRemaining} गेंदों में ${sim.after.runsRemaining} रन चाहिए होंगे — नया ज़रूरी रन रेट ${afterRrrStr} होगा।`
              : `काल्पनिक परिदृश्य (आधिकारिक स्कोर नहीं): अगली ${sim.assumptions.legalBallsElapsed} गेंदों में ${sim.assumptions.runsAdded} रन जोड़ने पर स्कोर ${sim.after.runs}/${sim.after.wickets} (अनुमानित रन रेट ${afterCrrStr}) होगा।`,
        }),
        facts: sim as unknown as Record<string, unknown>,
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'TEAM_COMPARISON':
    case 'TEAM_WIN_PROBABILITY':
    case 'TEAM_PERFORMANCE': {
      const tc = snapshot.teamComparison;
      const chaseClauseRom =
        inn.target !== null
          ? ` Target ${inn.target}, ${inn.ballsRemaining} balls mein ${inn.runsRemaining} runs chahiye (RRR ${rrrStr ?? 'N/A'}).`
          : ' Doosri innings abhi shuru nahi hui hai.';
      const leadRom = tc.leadingTeamShortName
        ? ` Is waqt ${tc.leadingTeamShortName} behtar position mein hai.`
        : '';
      return {
        answer: pick(style, {
          english: tc.situation,
          romanized_hindi: `${inn.battingTeamName} abhi ${inn.overs} overs mein ${scoreStr} par hain (CRR ${crrStr ?? 'N/A'}, ${inn.wicketsRemaining} wickets bache hain).${chaseClauseRom}${leadRom}`,
          hinglish: `${inn.battingTeamName}: ${scoreStr} in ${inn.overs} overs (CRR ${crrStr ?? 'N/A'}, ${inn.wicketsRemaining} wickets left).${chaseClauseRom}${leadRom}`,
          devanagari_hindi: `टीम तुलना: ${inn.battingTeamName} का स्कोर ${inn.overs} ओवर में ${scoreStr} है (रन रेट ${crrStr ?? 'उपलब्ध नहीं'})${inn.target !== null ? `। लक्ष्य ${inn.target}, शेष ${inn.ballsRemaining} गेंदों में ${inn.runsRemaining} रन चाहिए (ज़रूरी रन रेट ${rrrStr ?? 'उपलब्ध नहीं'})।` : '। दूसरी पारी अभी शुरू नहीं हुई है।'}`,
        }),
        facts: { teamComparison: tc },
        citedEntities: snapshot.teams.map(t => t.name),
        suggestedFollowUps: followUps,
      };
    }

    case 'TEAM_BATTING_ANALYSIS': {
      const top = inn.topScorers[0];
      const fours = inn.batters.reduce((s, b) => s + b.fours, 0);
      const sixes = inn.batters.reduce((s, b) => s + b.sixes, 0);
      return {
        answer: pick(style, {
          english: `${inn.battingTeamName} batting: ${scoreStr} (${inn.overs} ov, CRR ${crrStr ?? 'N/A'}) with ${fours} fours and ${sixes} sixes.${top ? ` Top scorer: ${top.name} ${top.runs}(${top.balls}).` : ''}`,
          romanized_hindi: `${inn.battingTeamName} ki batting: ${scoreStr} (${inn.overs} ov, CRR ${crrStr ?? 'N/A'}), ${fours} chauke aur ${sixes} chhakke.${top ? ` Top scorer: ${top.name} ${top.runs}(${top.balls}).` : ''}`,
          hinglish: `${inn.battingTeamName} batting: ${scoreStr} (${inn.overs} ov, CRR ${crrStr ?? 'N/A'}), ${fours} fours, ${sixes} sixes.${top ? ` Top: ${top.name} ${top.runs}(${top.balls}).` : ''}`,
          devanagari_hindi: `${inn.battingTeamName} की बल्लेबाज़ी: ${inn.overs} ओवर में ${scoreStr} (रन रेट ${crrStr ?? 'उपलब्ध नहीं'}), ${fours} चौके और ${sixes} छक्के।${top ? ` शीर्ष बल्लेबाज़: ${top.name} ${top.runs}(${top.balls})।` : ''}`,
        }),
        facts: { score: scoreStr, fours, sixes, topScorer: top?.name ?? null, runRate: inn.runRate },
        citedEntities: [inn.battingTeamName, ...(top ? [top.name] : [])],
        suggestedFollowUps: followUps,
      };
    }

    case 'TEAM_BOWLING_ANALYSIS': {
      const lead = inn.topWicketTakers[0];
      const extrasTotal = inn.extras.total;
      return {
        answer: pick(style, {
          english: `${inn.bowlingTeamName} bowling: ${inn.totalWickets} wickets taken, ${extrasTotal} extras conceded.${lead ? ` Best figures: ${lead.name} ${lead.wickets}/${lead.runsConceded} (${lead.overs} ov, Econ ${lead.economy ?? 'N/A'}).` : ''}`,
          romanized_hindi: `${inn.bowlingTeamName} ki bowling: ${inn.totalWickets} wickets liye, ${extrasTotal} extras diye.${lead ? ` Best bowler: ${lead.name} ${lead.wickets}/${lead.runsConceded} (${lead.overs} ov, Econ ${lead.economy ?? 'N/A'}).` : ''}`,
          hinglish: `${inn.bowlingTeamName} bowling: ${inn.totalWickets} wickets, ${extrasTotal} extras.${lead ? ` Lead: ${lead.name} ${lead.wickets}/${lead.runsConceded} (${lead.overs} ov).` : ''}`,
          devanagari_hindi: `${inn.bowlingTeamName} की गेंदबाज़ी: ${inn.totalWickets} विकेट लिए, ${extrasTotal} अतिरिक्त रन दिए।${lead ? ` सर्वश्रेष्ठ गेंदबाज़: ${lead.name} ${lead.wickets}/${lead.runsConceded} (${lead.overs} ओवर)।` : ''}`,
        }),
        facts: { wickets: inn.totalWickets, extras: extrasTotal, topBowler: lead?.name ?? null },
        citedEntities: [inn.bowlingTeamName, ...(lead ? [lead.name] : [])],
        suggestedFollowUps: followUps,
      };
    }

    case 'KEY_MATCH_EVENTS': {
      const milestones = (inn.milestones ?? []).slice(0, 3).map(m => m.label);
      const eventsText =
        milestones.length > 0
          ? milestones.join('; ')
          : inn.momentumSignals[0]?.description ?? `Current score is ${scoreStr} in ${inn.overs} overs.`;
      return {
        answer: pick(style, {
          english: `Key events: ${eventsText}.`,
          romanized_hindi: `Mukhya ghatnayein: ${eventsText}.`,
          hinglish: `Key moments: ${eventsText}.`,
          devanagari_hindi: `मुख्य पल: ${eventsText}।`,
        }),
        facts: { milestones, momentumSignals: inn.momentumSignals.slice(0, 3) },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'MATCH_MOMENTUM': {
      const top = inn.momentumSignals[0];
      return {
        answer: top
          ? pick(style, {
              english: `${top.title}: ${top.description}`,
              romanized_hindi: `${top.title} — ${inn.battingTeamShortName} abhi ${scoreStr} par (${inn.recentScoringLast12Balls.runs} runs, ${inn.recentScoringLast12Balls.wickets} wicket last 12 legal balls mein).`,
              hinglish: `Momentum: ${top.title}. Last 12 legal balls: ${inn.recentScoringLast12Balls.runs} runs, ${inn.recentScoringLast12Balls.wickets} wickets.`,
              devanagari_hindi: `मैच की रफ़्तार: पिछली 12 वैध गेंदों में ${inn.recentScoringLast12Balls.runs} रन और ${inn.recentScoringLast12Balls.wickets} विकेट (${inn.battingTeamShortName} ${scoreStr})।`,
            })
          : pick(style, {
              english: `Play has been steady with ${inn.recentScoringLast12Balls.runs} runs and ${inn.recentScoringLast12Balls.wickets} wicket(s) in the last 12 legal balls.`,
              romanized_hindi: `Abhi match steady chal raha hai — pichli 12 legal balls mein ${inn.recentScoringLast12Balls.runs} runs aur ${inn.recentScoringLast12Balls.wickets} wicket.`,
              hinglish: `Match steady hai — last 12 legal balls mein ${inn.recentScoringLast12Balls.runs} runs aur ${inn.recentScoringLast12Balls.wickets} wickets.`,
              devanagari_hindi: `मैच अभी स्थिर चल रहा है — पिछली 12 वैध गेंदों में ${inn.recentScoringLast12Balls.runs} रन और ${inn.recentScoringLast12Balls.wickets} विकेट।`,
            }),
        facts: { momentumSignals: inn.momentumSignals, recent12: inn.recentScoringLast12Balls },
        citedEntities: [inn.battingTeamName],
        suggestedFollowUps: followUps,
      };
    }

    case 'PLAYER_RECENT_FORM': {
      const targetId = classified.entities.playerIds[0];
      const bat = targetId ? inn.batters.find(b => b.playerId === targetId) : inn.currentBatters[0];
      const bowl = targetId ? inn.bowlers.find(b => b.playerId === targetId) : inn.currentBowler;
      if (bat) {
        return {
          answer: pick(style, {
            english: `${bat.name} recent form in this match: ${bat.recentRunsLast10} runs from last ${bat.recentBallsLast10} balls faced (overall ${bat.runs} off ${bat.balls}, SR ${bat.strikeRate ?? 'N/A'}).`,
            romanized_hindi: `${bat.name} ka haaliya form: pichli ${bat.recentBallsLast10} balls mein ${bat.recentRunsLast10} runs (kul ${bat.runs}/${bat.balls} balls, SR ${bat.strikeRate ?? 'N/A'}).`,
            hinglish: `${bat.name} recent form: last ${bat.recentBallsLast10} balls mein ${bat.recentRunsLast10} runs (total ${bat.runs}(${bat.balls})).`,
            devanagari_hindi: `${bat.name} का हालिया प्रदर्शन: पिछली ${bat.recentBallsLast10} गेंदों में ${bat.recentRunsLast10} रन (कुल ${bat.balls} गेंदों में ${bat.runs} रन)।`,
          }),
          facts: { player: bat.name, recentRuns: bat.recentRunsLast10, recentBalls: bat.recentBallsLast10, totalRuns: bat.runs },
          citedEntities: [bat.name],
          suggestedFollowUps: followUps,
        };
      }
      if (bowl) {
        return {
          answer: pick(style, {
            english: `${bowl.name} recent spell: ${bowl.recentRunsLast6} runs conceded in the last 6 balls bowled (overall ${bowl.wickets}/${bowl.runsConceded} in ${bowl.overs} overs).`,
            romanized_hindi: `${bowl.name} ka haaliya spell: pichli 6 balls mein ${bowl.recentRunsLast6} runs diye (kul ${bowl.wickets}/${bowl.runsConceded} in ${bowl.overs} ov).`,
            hinglish: `${bowl.name} recent spell: last 6 balls mein ${bowl.recentRunsLast6} runs (total ${bowl.wickets}/${bowl.runsConceded}).`,
            devanagari_hindi: `${bowl.name} का हालिया स्पेल: पिछली 6 गेंदों में ${bowl.recentRunsLast6} रन दिए (कुल ${bowl.overs} ओवर में ${bowl.wickets}/${bowl.runsConceded})।`,
          }),
          facts: { player: bowl.name, recentRunsLast6: bowl.recentRunsLast6, wickets: bowl.wickets, runsConceded: bowl.runsConceded },
          citedEntities: [bowl.name],
          suggestedFollowUps: followUps,
        };
      }
      return {
        answer: pick(style, {
          english: 'No recent in-match form data is available yet for that player.',
          romanized_hindi: 'Us player ke liye is match ka recent form data abhi available nahi hai.',
          hinglish: 'Is player ka recent form data abhi available nahi hai.',
          devanagari_hindi: 'इस खिलाड़ी के लिए अभी इस मैच का हालिया प्रदर्शन डेटा उपलब्ध नहीं है।',
        }),
        facts: { formAvailable: false },
        citedEntities: [],
        suggestedFollowUps: followUps,
      };
    }

    case 'CRICKET_GENERAL_KNOWLEDGE': {
      return {
        answer: pick(style, {
          english: 'I focus on this live Krikbuzz match. I can explain cricket rules briefly when AI phrasing is active, or tell you the live score, required run rate, player stats, and last over right now.',
          romanized_hindi: 'Main is live Krikbuzz match par focus karta hoon. Abhi live score, required run rate, player stats ya pichle over ke baare mein poochh sakte hain.',
          hinglish: 'Main primarily is live match ke grounded stats deta hoon. Score, RRR, player stats ya last over poochhein!',
          devanagari_hindi: 'मैं इस लाइव मैच के प्रमाणित आंकड़ों पर ध्यान देता हूँ। आप अभी स्कोर, ज़रूरी रन रेट, खिलाड़ी के आंकड़े या पिछला ओवर पूछ सकते हैं।',
        }),
        facts: { generalCricket: true },
        citedEntities: [],
        suggestedFollowUps: followUps,
      };
    }

    default: {
      // MATCH_SUMMARY, MATCH_SITUATION, WHY_TEAM_UNDER_PRESSURE, WHAT_TEAM_NEEDS, TACTICAL_ANALYSIS, etc.
      const chaseClause =
        inn.target !== null && rrrStr !== null
          ? ` Target ${inn.target}, needing ${inn.runsRemaining} runs from ${inn.ballsRemaining} legal balls (RRR ${rrrStr}).`
          : '';
      return {
        answer: pick(style, {
          english: `${inn.battingTeamName} are ${scoreStr} after ${inn.overs} overs (CRR ${crrStr ?? 'unavailable'}, ${inn.wicketsRemaining} wickets in hand).${chaseClause}`,
          romanized_hindi: `${inn.battingTeamName} ${inn.overs} overs mein ${scoreStr} par hain (CRR ${crrStr ?? 'available nahi'}, ${inn.wicketsRemaining} wickets bache hain).${inn.target !== null && rrrStr !== null ? ` Target ${inn.target} ke liye ${inn.ballsRemaining} balls mein ${inn.runsRemaining} runs chahiye (RRR ${rrrStr}).` : ''}`,
          hinglish: `${inn.battingTeamName} abhi ${scoreStr} par hain in ${inn.overs} overs (CRR ${crrStr ?? 'N/A'}, ${inn.wicketsRemaining} wickets left).${chaseClause}`,
          devanagari_hindi: `${inn.battingTeamName} ${inn.overs} ओवर में ${scoreStr} पर हैं (रन रेट ${crrStr ?? 'उपलब्ध नहीं'}, ${inn.wicketsRemaining} विकेट शेष)।${inn.target !== null && rrrStr !== null ? ` लक्ष्य ${inn.target} के लिए ${inn.ballsRemaining} वैध गेंदों में ${inn.runsRemaining} रन चाहिए (ज़रूरी रन रेट ${rrrStr})।` : ''}`,
        }),
        facts: {
          battingTeam: inn.battingTeamName,
          score: scoreStr,
          overs: inn.overs,
          runRate: inn.runRate,
          wicketsRemaining: inn.wicketsRemaining,
          target: inn.target,
          runsRemaining: inn.runsRemaining,
          ballsRemaining: inn.ballsRemaining,
          requiredRunRate: inn.requiredRunRate,
        },
        citedEntities: [inn.battingTeamName, inn.bowlingTeamName],
        suggestedFollowUps: followUps,
      };
    }
  }
}
