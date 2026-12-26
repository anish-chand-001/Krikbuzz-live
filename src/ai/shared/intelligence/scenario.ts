/**
 * 100% pure deterministic hypothetical ("what-if") scenario calculator.
 * Never mutates authoritative match state, deliveries, or database records.
 */

import { computeRequiredRunRate, computeRunRate, round2 } from './analytics';
import type { InningsIntelligence, MatchIntelligenceSnapshot } from './types';

export interface HypotheticalScenarioInput {
  runsAdded: number;
  legalBallsElapsed: number;
  wicketsLost?: number;
}

export interface HypotheticalScenarioResult {
  isHypothetical: true;
  label: string;
  assumptions: HypotheticalScenarioInput;
  available: boolean;
  reasonUnavailable?: string;
  before: {
    runs: number;
    wickets: number;
    legalBalls: number;
    runRate: number | null;
    target: number | null;
    runsRemaining: number | null;
    ballsRemaining: number | null;
    requiredRunRate: number | null;
  };
  after: {
    runs: number;
    wickets: number;
    legalBalls: number;
    runRate: number | null;
    runsRemaining: number | null;
    ballsRemaining: number | null;
    requiredRunRate: number | null;
    requiredRunRateDelta: number | null;
    targetReached: boolean;
    allOut: boolean;
  };
}

/**
 * Parse hypothetical cricket questions in English, Hinglish, Romanized Hindi, or Devanagari Hindi.
 * Examples:
 *  - "Agar next over mein 15 runs aaye toh required run rate kya hoga?"
 *  - "What if they score 20 runs in 2 overs?"
 *  - "अगले ओवर में 12 रन आए तो RRR क्या होगा?"
 *  - "If 18 runs come in the next 6 balls?"
 */
export function parseHypotheticalScenario(rawText: string): HypotheticalScenarioInput | null {
  const lower = rawText.toLowerCase();
  const hasTrigger =
    /\b(if|what if|suppose|assuming|agar|yadi|agla|agle|next\s+over|next\s+\d+\s*(balls?|overs?)|aaye\s+toh|aa\s+jaye|ban\s+jaye|bane\s+toh|score\s+\d+)\b/i.test(
      lower
    ) || /(अगर|यदि|अगले\s+ओवर|आए\s+तो|बनें?\s+तो|बने\s+तो)/.test(rawText);

  if (!hasTrigger) return null;

  // Runs extraction (handles digits in EN/Hinglish/Devanagari)
  const normalizedDigits = lower.replace(/[०-९]/g, ch =>
    String('०१२३४५६७८९'.indexOf(ch))
  );
  const runsMatch =
    normalizedDigits.match(/(\d{1,3})\s*(?:runs?|run|रन|रन्स)/i) ||
    normalizedDigits.match(/(?:score|make|hit|get|banao|banaye|aaye|add)\s+(\d{1,3})\b/i);
  if (!runsMatch) return null;

  const runsAdded = Number(runsMatch[1]);
  if (!Number.isFinite(runsAdded) || runsAdded < 0 || runsAdded > 200) return null;

  // Duration extraction: defaults to 1 over (6 legal balls) if unspecified
  let legalBallsElapsed = 6;
  const oversMatch = normalizedDigits.match(/(\d{1,2})\s*(?:overs?|ov|ओवर)/i);
  const ballsMatch = normalizedDigits.match(/(\d{1,3})\s*(?:balls?|ball|गेंद|बॉल|बॉल्स)/i);
  if (ballsMatch) {
    legalBallsElapsed = Number(ballsMatch[1]);
  } else if (oversMatch) {
    legalBallsElapsed = Number(oversMatch[1]) * 6;
  } else if (/\b(?:next|agla|agle|this|is)\s+(?:over|ओवर)/i.test(normalizedDigits) || /अगले\s+ओवर/.test(rawText)) {
    legalBallsElapsed = 6;
  }

  const wicketsMatch = normalizedDigits.match(/(\d{1,2})\s*(?:wickets?|wkt|w|विकेट)/i);
  const wicketsLost = wicketsMatch ? Math.min(10, Math.max(0, Number(wicketsMatch[1]))) : 0;

  return {
    runsAdded,
    legalBallsElapsed: Math.max(0, Math.min(300, legalBallsElapsed)),
    wicketsLost,
  };
}

export function computeHypotheticalScenario(
  snapshot: MatchIntelligenceSnapshot,
  assumptions: HypotheticalScenarioInput
): HypotheticalScenarioResult {
  const inn: InningsIntelligence | null = snapshot.currentInnings;
  if (!inn) {
    return {
      isHypothetical: true,
      label: 'Hypothetical scenario (no live innings data)',
      assumptions,
      available: false,
      reasonUnavailable: 'No innings is currently in progress to project from.',
      before: {
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: null,
        target: null,
        runsRemaining: null,
        ballsRemaining: null,
        requiredRunRate: null,
      },
      after: {
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: null,
        runsRemaining: null,
        ballsRemaining: null,
        requiredRunRate: null,
        requiredRunRateDelta: null,
        targetReached: false,
        allOut: false,
      },
    };
  }

  const bpo = inn.ballsPerOver || 6;
  const maxBalls = inn.maxBalls;
  const maxLegalToAdd =
    maxBalls !== null ? Math.max(0, Math.min(assumptions.legalBallsElapsed, maxBalls - inn.legalBalls)) : assumptions.legalBallsElapsed;

  const afterRuns = inn.totalRuns + assumptions.runsAdded;
  const afterWickets = Math.min(10, inn.totalWickets + (assumptions.wicketsLost ?? 0));
  const afterLegalBalls = inn.legalBalls + maxLegalToAdd;

  const beforeRR = inn.runRate;
  const afterRR = computeRunRate(afterRuns, afterLegalBalls, bpo);

  const hasTarget = inn.target !== null;
  const afterRunsRemaining = hasTarget ? Math.max(0, inn.target! - afterRuns) : null;
  const afterBallsRemaining =
    hasTarget && maxBalls !== null ? Math.max(0, maxBalls - afterLegalBalls) : null;
  const targetReached = hasTarget && afterRuns >= inn.target!;
  const allOut = afterWickets >= 10;

  const afterRRR =
    targetReached
      ? 0
      : hasTarget && afterRunsRemaining !== null && afterBallsRemaining !== null
        ? computeRequiredRunRate(afterRunsRemaining, afterBallsRemaining, bpo)
        : null;

  const requiredRunRateDelta =
    inn.requiredRunRate !== null && afterRRR !== null ? round2(afterRRR - inn.requiredRunRate) : null;

  return {
    isHypothetical: true,
    label: `Hypothetical projection (+${assumptions.runsAdded} runs in ${maxLegalToAdd} legal balls${assumptions.wicketsLost ? `, +${assumptions.wicketsLost} wicket(s)` : ''})`,
    assumptions: { ...assumptions, legalBallsElapsed: maxLegalToAdd },
    available: true,
    before: {
      runs: inn.totalRuns,
      wickets: inn.totalWickets,
      legalBalls: inn.legalBalls,
      runRate: beforeRR,
      target: inn.target,
      runsRemaining: inn.runsRemaining,
      ballsRemaining: inn.ballsRemaining,
      requiredRunRate: inn.requiredRunRate,
    },
    after: {
      runs: afterRuns,
      wickets: afterWickets,
      legalBalls: afterLegalBalls,
      runRate: afterRR,
      runsRemaining: afterRunsRemaining,
      ballsRemaining: afterBallsRemaining,
      requiredRunRate: afterRRR,
      requiredRunRateDelta,
      targetReached,
      allOut,
    },
  };
}
