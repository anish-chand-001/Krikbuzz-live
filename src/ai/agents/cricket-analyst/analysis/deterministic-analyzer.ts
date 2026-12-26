/**
 * Pure deterministic cricket analyzer.
 * Builds verified, structured analytical insights directly from MatchIntelligenceSnapshot
 * (used both as grounded LLM input AND as safe fallback if the AI provider is unavailable).
 */

import { computePlayerComparison } from '@/ai/shared/intelligence/analytics';
import type { MatchIntelligenceSnapshot } from '@/ai/shared/intelligence/types';
import type { AnalystInsight, AnalystLlmOutput, AnalystType } from '../schemas/analyst.schema';

export function buildDeterministicAnalysis(
  snapshot: MatchIntelligenceSnapshot,
  type: AnalystType,
  playerIds?: string[],
  inningsNumber?: number
): AnalystLlmOutput {
  const inn =
    (inningsNumber
      ? snapshot.innings.find(i => i.inningsNumber === inningsNumber)
      : undefined) ?? snapshot.currentInnings;
  const insights: AnalystInsight[] = [];

  // Pre-match / no deliveries yet
  if (!inn || (inn.legalBalls === 0 && inn.totalRuns === 0 && inn.totalWickets === 0)) {
    const teamNames = snapshot.teams.map(t => t.name).join(' vs ') || snapshot.match.name;
    return {
      title: 'Awaiting first ball',
      summary: `${teamNames} has no recorded deliveries yet (${snapshot.match.status.replace(/_/g, ' ')}). Statistical and tactical insights will appear once play begins.`,
      importance: 'low',
      insights: [
        {
          title: 'Match status',
          category: 'match_state',
          explanation: `${snapshot.match.name} is currently ${snapshot.match.status.replace(/_/g, ' ')}. No runs, wickets, or overs have been recorded in the active cycle.`,
          supportingStats: { status: snapshot.match.status, format: snapshot.match.format.toUpperCase() },
          entities: snapshot.teams.map(t => t.name),
          importance: 'low',
          basis: 'fact',
        },
      ],
    };
  }

  // Player comparison mode
  if (type === 'player_comparison') {
    const idA = playerIds?.[0] ?? inn.batters[0]?.playerId;
    const idB = playerIds?.[1] ?? inn.batters[1]?.playerId;
    if (idA && idB && idA !== idB) {
      const cmp = computePlayerComparison(snapshot, idA, idB);
      if (cmp) {
        insights.push({
          title: `${cmp.playerA.name} vs ${cmp.playerB.name}`,
          category: 'player_comparison',
          explanation: `${cmp.summary}${cmp.sampleSizeWarning ? ` ${cmp.sampleSizeWarning}` : ''}`,
          supportingStats: {
            playerA: cmp.playerA.name,
            playerB: cmp.playerB.name,
            kind: cmp.kind,
          },
          entities: [cmp.playerA.name, cmp.playerB.name],
          importance: 'normal',
          basis: 'fact',
        });
        if (cmp.headToHead) {
          insights.push({
            title: 'Head-to-head matchup',
            category: 'player_comparison',
            explanation: `${cmp.headToHead.batterName} has scored ${cmp.headToHead.runs} runs off ${cmp.headToHead.balls} balls against ${cmp.headToHead.bowlerName} (${cmp.headToHead.wickets} wicket${cmp.headToHead.wickets === 1 ? '' : 's'}, SR ${cmp.headToHead.strikeRate ?? 'unavailable'}).`,
            supportingStats: {
              runs: cmp.headToHead.runs,
              balls: cmp.headToHead.balls,
              wickets: cmp.headToHead.wickets,
              fours: cmp.headToHead.fours,
              sixes: cmp.headToHead.sixes,
            },
            entities: [cmp.headToHead.batterName, cmp.headToHead.bowlerName],
            importance: 'high',
            basis: 'fact',
          });
        }
        return {
          title: `Player comparison: ${cmp.playerA.name} & ${cmp.playerB.name}`,
          summary: cmp.summary + (cmp.sampleSizeWarning ? ` ${cmp.sampleSizeWarning}` : ''),
          importance: 'normal',
          insights,
        };
      }
    }
    return {
      title: 'Insufficient player data to compare',
      summary: 'Two distinct active players with recorded stats are required for a player comparison.',
      importance: 'low',
      insights: [
        {
          title: 'Comparison unavailable',
          category: 'player_comparison',
          explanation: 'Select two players who have appeared in the current match scorecard.',
          supportingStats: { battersAvailable: inn.batters.length, bowlersAvailable: inn.bowlers.length },
          entities: [],
          importance: 'low',
          basis: 'fact',
        },
      ],
    };
  }

  // Team comparison mode
  if (type === 'team_comparison') {
    const tc = snapshot.teamComparison;
    for (const t of tc.teams) {
      insights.push({
        title: `${t.name} snapshot`,
        category: 'team_comparison',
        explanation:
          t.runs !== null
            ? `${t.shortName}: ${t.runs}/${t.wicketsLost} in ${t.overs} overs (CRR ${t.runRate ?? 'unavailable'}). Boundaries: ${t.boundariesFours} fours, ${t.boundariesSixes} sixes.${t.bestBatter ? ` Top batter: ${t.bestBatter.name} (${t.bestBatter.runs} off ${t.bestBatter.balls}).` : ''}`
            : `${t.shortName} have not batted yet in this match.`,
        supportingStats: {
          runs: t.runs,
          wickets: t.wicketsLost,
          overs: t.overs,
          runRate: t.runRate,
          fours: t.boundariesFours,
          sixes: t.boundariesSixes,
        },
        entities: [t.name],
        importance: 'normal',
        basis: 'fact',
      });
    }
    insights.push({
      title: 'Match balance',
      category: 'tactical',
      explanation: tc.situation,
      supportingStats: {
        basis: tc.comparisonBasis,
        leader: tc.leadingTeamShortName,
      },
      entities: tc.teams.map(t => t.name),
      importance: 'high',
      basis: 'interpretation',
    });
    return {
      title: 'Team comparison',
      summary: tc.situation,
      importance: 'normal',
      insights,
    };
  }

  // Momentum mode
  if (type === 'momentum') {
    if (inn.momentumSignals.length === 0) {
      return {
        title: 'Steady phase — no sharp swing',
        summary: `No verified momentum swing thresholds were triggered in the latest passage of play (${inn.battingTeamShortName} ${inn.totalRuns}/${inn.totalWickets} in ${inn.overs} overs).`,
        importance: 'low',
        insights: [
          {
            title: 'No extreme momentum swing detected',
            category: 'momentum',
            explanation: `Last 12 legal balls yielded ${inn.recentScoringLast12Balls.runs} runs and ${inn.recentScoringLast12Balls.wickets} wicket${inn.recentScoringLast12Balls.wickets === 1 ? '' : 's'} (recent RR ${inn.recentScoringLast12Balls.runRate ?? 'unavailable'}).`,
            supportingStats: {
              recentRuns: inn.recentScoringLast12Balls.runs,
              recentWickets: inn.recentScoringLast12Balls.wickets,
              recentRunRate: inn.recentScoringLast12Balls.runRate,
            },
            entities: [inn.battingTeamName],
            importance: 'low',
            basis: 'fact',
          },
        ],
      };
    }

    for (const sig of inn.momentumSignals.slice(0, 5)) {
      insights.push({
        title: sig.title,
        category: 'momentum',
        explanation: sig.description,
        supportingStats: sig.supportingStats,
        entities: [inn.battingTeamName],
        importance: sig.severity === 'high' ? 'high' : sig.severity === 'medium' ? 'normal' : 'low',
        basis: 'fact',
      });
    }
    return {
      title: inn.momentumSignals[0].title,
      summary: inn.momentumSignals.map(s => s.description).slice(0, 2).join(' '),
      importance: inn.momentumSignals.some(s => s.severity === 'high') ? 'high' : 'normal',
      insights,
    };
  }

  // Match summary / Innings summary / Post-match / Live analysis
  const chasePart =
    inn.target !== null && inn.runsRemaining !== null && inn.ballsRemaining !== null
      ? ` Target ${inn.target}; ${inn.runsRemaining} runs needed from ${inn.ballsRemaining} legal balls (RRR ${inn.requiredRunRate ?? 'unavailable'}).`
      : '';
  const firstInningsRecap =
    (type === 'match_summary' || type === 'post_match') &&
    snapshot.innings.length >= 2 &&
    inn.inningsNumber >= 2
      ? ` ${snapshot.innings[0].battingTeamShortName} posted ${snapshot.innings[0].totalRuns}/${snapshot.innings[0].totalWickets} (${snapshot.innings[0].overs} ov) first.`
      : '';
  const venueNote =
    (type === 'match_summary' || type === 'post_match') && snapshot.match.venue
      ? ` Venue: ${snapshot.match.venue.name}.`
      : '';
  const tossNote =
    (type === 'match_summary' || type === 'post_match') && snapshot.match.toss
      ? ` Toss: ${snapshot.match.toss.winnerTeamName} chose to ${snapshot.match.toss.decision}.`
      : '';
  const summary =
    type === 'post_match' && snapshot.match.result
      ? `${snapshot.match.result.resultDescription}.${firstInningsRecap} ${inn.battingTeamShortName} finished at ${inn.totalRuns}/${inn.totalWickets} (${inn.overs} overs, CRR ${inn.runRate ?? 'unavailable'}).${tossNote}${venueNote}`
      : `${inn.battingTeamName} are ${inn.totalRuns}/${inn.totalWickets} after ${inn.overs} overs (${inn.phase} phase, CRR ${inn.runRate ?? 'unavailable'}).${chasePart}${firstInningsRecap}`;

  // Insight 1: Match State
  insights.push({
    title: `${inn.battingTeamShortName} ${inn.totalRuns}/${inn.totalWickets} (${inn.overs} ov)`,
    category: type === 'post_match' || type === 'match_summary' ? 'summary' : 'match_state',
    explanation: summary,
    supportingStats: {
      runs: inn.totalRuns,
      wickets: inn.totalWickets,
      wicketsRemaining: inn.wicketsRemaining,
      overs: inn.overs,
      runRate: inn.runRate,
      target: inn.target,
      runsRemaining: inn.runsRemaining,
      ballsRemaining: inn.ballsRemaining,
      requiredRunRate: inn.requiredRunRate,
      phase: inn.phase,
    },
    entities: [inn.battingTeamName, inn.bowlingTeamName],
    importance: inn.phase === 'death' || type === 'post_match' ? 'high' : 'normal',
    basis: 'fact',
  });

  // Insight 2: Batting highlight
  if (inn.topScorers.length > 0) {
    const names = inn.topScorers.map(b => `${b.name} ${b.runs}(${b.balls})`).join(' and ');
    const lead = inn.topScorers[0];
    insights.push({
      title: inn.topScorers.length > 1 ? 'Joint top scorers' : `Key batter: ${lead.name}`,
      category: 'batting',
      explanation: `${names} lead the ${inn.battingTeamShortName} scoring (${lead.fours} fours, ${lead.sixes} sixes, SR ${lead.strikeRate ?? 'unavailable'}).`,
      supportingStats: {
        runs: lead.runs,
        balls: lead.balls,
        fours: lead.fours,
        sixes: lead.sixes,
        strikeRate: lead.strikeRate,
        tiedCount: inn.topScorers.length,
      },
      entities: inn.topScorers.map(b => b.name),
      importance: lead.runs >= 30 ? 'high' : 'normal',
      basis: 'fact',
    });
  }

  // Insight 3: Bowling highlight
  if (inn.topWicketTakers.length > 0) {
    const lead = inn.topWicketTakers[0];
    const label = inn.topWicketTakers.map(bw => `${bw.name} (${bw.wickets}/${bw.runsConceded})`).join(' & ');
    insights.push({
      title: inn.topWicketTakers.length > 1 ? 'Leading wicket-takers' : `Bowling threat: ${lead.name}`,
      category: 'bowling',
      explanation: `${label} lead the attack with ${lead.overs} overs bowled, economy ${lead.economy ?? 'unavailable'}, and ${lead.dotBallPct ?? 'unavailable'}% dot balls.`,
      supportingStats: {
        wickets: lead.wickets,
        runsConceded: lead.runsConceded,
        overs: lead.overs,
        economy: lead.economy,
        dotBallPct: lead.dotBallPct,
      },
      entities: inn.topWicketTakers.map(bw => bw.name),
      importance: lead.wickets >= 2 ? 'high' : 'normal',
      basis: 'fact',
    });
  }

  // Insight 4: Partnership
  if (inn.currentPartnership && inn.currentPartnership.runs > 0) {
    const p = inn.currentPartnership;
    insights.push({
      title: p.isCurrent ? 'Current partnership' : 'Notable stand',
      category: 'partnership',
      explanation: `${p.batter1Name} (${p.batter1Contribution}) and ${p.batter2Name} (${p.batter2Contribution}) have put together ${p.runs} runs off ${p.balls} legal balls.`,
      supportingStats: { runs: p.runs, balls: p.balls },
      entities: [p.batter1Name, p.batter2Name],
      importance: p.runs >= 40 ? 'high' : 'normal',
      basis: 'fact',
    });
  }

  // Insight 5: Momentum / Tactical observation
  if (inn.momentumSignals.length > 0) {
    const topSig = inn.momentumSignals[0];
    insights.push({
      title: topSig.title,
      category: 'momentum',
      explanation: topSig.description,
      supportingStats: topSig.supportingStats,
      entities: [inn.battingTeamName],
      importance: topSig.severity === 'high' ? 'high' : 'normal',
      basis: 'fact',
    });
  }

  // Insight 6: Tactical pressure interpretation (never claims mental state or captain's private intent)
  if (inn.target !== null && inn.requiredRunRate !== null && inn.runRate !== null) {
    const gap = Math.round((inn.requiredRunRate - inn.runRate) * 100) / 100;
    insights.push({
      title: gap > 1.5 ? 'Chase under rate pressure' : gap < -1.0 ? 'Batting side ahead of rate' : 'Finely poised chase',
      category: 'tactical',
      explanation:
        gap > 1.5
          ? `The required run rate (${inn.requiredRunRate}) sits ${gap} runs per over above the current rate (${inn.runRate}), so the batting side needs higher scoring overs with ${inn.wicketsRemaining} wickets remaining.`
          : gap < -1.0
            ? `Scoring at ${inn.runRate} against a required rate of ${inn.requiredRunRate} keeps the chasing side comfortably placed while preserving ${inn.wicketsRemaining} wickets.`
            : `With CRR ${inn.runRate} close to RRR ${inn.requiredRunRate} and ${inn.wicketsRemaining} wickets remaining, the next couple of overs are decisive.`,
      supportingStats: {
        currentRunRate: inn.runRate,
        requiredRunRate: inn.requiredRunRate,
        rateGap: gap,
        wicketsRemaining: inn.wicketsRemaining,
      },
      entities: [inn.battingTeamName, inn.bowlingTeamName],
      importance: 'high',
      basis: 'interpretation',
    });
  }

  const title =
    type === 'post_match' && snapshot.match.result
      ? snapshot.match.result.resultDescription
      : type === 'innings_summary'
        ? `Innings ${inn.inningsNumber} summary`
        : type === 'match_summary'
          ? `${snapshot.match.name} summary`
          : `${inn.battingTeamShortName} ${inn.totalRuns}/${inn.totalWickets} · ${inn.phase} phase`;

  return {
    title: title.slice(0, 120),
    summary: summary.slice(0, 800),
    importance: insights.some(i => i.importance === 'high') ? 'high' : 'normal',
    insights: insights.slice(0, 6),
  };
}
