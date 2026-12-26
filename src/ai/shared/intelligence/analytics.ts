/**
 * Pure deterministic cricket analytics module.
 * ZERO I/O, ZERO DB, ZERO AI SDK imports.
 * Reuses canonical scoring & scorecard derivations from src/cricket/engine/matchLifecycle.ts.
 */

import { createHash } from 'node:crypto';
import { getFormatConfig, T20_FORMAT } from '@/cricket/domain/FormatConfig';
import { deriveInningsScorecard, formatOversDisplay } from '@/cricket/engine/matchLifecycle';
import type {
  BatterIntelligence,
  BatterVsBowlerStats,
  BowlerIntelligence,
  FallOfWicketIntelligence,
  InningsIntelligence,
  IntelligenceDeliveryFact,
  IntelligenceTeam,
  MatchIntelligenceSnapshot,
  MatchPhase,
  MilestoneSignal,
  MomentumSignal,
  OverIntelligence,
  PartnershipIntelligence,
  PlayerComparisonResult,
  TeamComparisonSummary,
} from './types';

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Run rate (runs per over). Returns `null` when `legalBalls <= 0`
 * (never reports 0.00 for zero-denominator state — EVAL-AI-03).
 */
export function computeRunRate(runs: number, legalBalls: number, ballsPerOver = 6): number | null {
  if (!Number.isFinite(legalBalls) || legalBalls <= 0 || ballsPerOver <= 0) return null;
  return round2((runs * ballsPerOver) / legalBalls);
}

/**
 * Required run rate (runs per over). Returns `null` if not chasing or `ballsRemaining <= 0`.
 */
export function computeRequiredRunRate(
  runsRemaining: number | null,
  ballsRemaining: number | null,
  ballsPerOver = 6
): number | null {
  if (runsRemaining === null || ballsRemaining === null || ballsRemaining <= 0 || ballsPerOver <= 0) {
    return null;
  }
  return round2((Math.max(0, runsRemaining) * ballsPerOver) / ballsRemaining);
}

export function computeStrikeRate(runs: number, balls: number): number | null {
  if (!Number.isFinite(balls) || balls <= 0) return null;
  return round2((runs * 100) / balls);
}

export function computeEconomy(runsConceded: number, legalBalls: number, ballsPerOver = 6): number | null {
  if (!Number.isFinite(legalBalls) || legalBalls <= 0 || ballsPerOver <= 0) return null;
  return round2((runsConceded * ballsPerOver) / legalBalls);
}

export function computePercentage(part: number, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  return round2((part * 100) / total);
}

export function computeMatchPhase(
  inningsStatus: string,
  legalBalls: number,
  maxBalls: number | null,
  format: string
): MatchPhase {
  if (inningsStatus === 'not_started') return 'not_started';
  if (inningsStatus === 'completed') return 'completed';
  if (inningsStatus === 'abandoned') return 'abandoned';
  if (inningsStatus === 'declared') return 'declared';
  if (maxBalls === null || maxBalls <= 0) return 'middle';

  // Standard cricket limited-overs phase definitions
  const normalized = format.toLowerCase();
  if (normalized === 't20') {
    if (legalBalls < 36) return 'powerplay'; // overs 1-6
    if (legalBalls < 90) return 'middle';    // overs 7-15
    return 'death';                          // overs 16-20
  }
  if (normalized === 'odi' || normalized === 't50') {
    if (legalBalls < 60) return 'powerplay'; // overs 1-10
    if (legalBalls < 240) return 'middle';   // overs 11-40
    return 'death';                          // overs 41-50
  }
  if (normalized === 't10') {
    if (legalBalls < 12) return 'powerplay'; // overs 1-2
    if (legalBalls < 42) return 'middle';    // overs 3-7
    return 'death';                          // overs 8-10
  }
  if (legalBalls < maxBalls / 3) return 'powerplay';
  if (legalBalls < (maxBalls * 2) / 3) return 'middle';
  return 'death';
}

function summarizeDelivery(d: IntelligenceDeliveryFact): string {
  const parts: string[] = [];
  if (d.wicket) parts.push(`WICKET (${d.wicket.dismissalType.replace(/_/g, ' ')})`);
  if (d.wides > 0) parts.push(`Wide +${d.wides}`);
  if (d.noBalls > 0) parts.push(`No-ball +${d.noBalls}`);
  if (d.byes > 0) parts.push(`Byes ${d.byes}`);
  if (d.legByes > 0) parts.push(`Leg-byes ${d.legByes}`);
  if (d.penaltyRuns > 0) parts.push(`Penalty ${d.penaltyRuns}`);
  if (d.runsBatter > 0) parts.push(`${d.runsBatter} run${d.runsBatter === 1 ? '' : 's'}`);
  if (parts.length === 0) parts.push('Dot ball');
  return parts.join(', ');
}

/** Handles ties properly: returns ALL batters sharing the highest run total (EVAL-AI-02). */
export function computeTopScorers(batters: BatterIntelligence[]): BatterIntelligence[] {
  if (batters.length === 0) return [];
  const maxRuns = Math.max(...batters.map(b => b.runs));
  if (maxRuns <= 0) return [];
  return batters.filter(b => b.runs === maxRuns);
}

/** Handles ties properly: returns ALL bowlers sharing the highest wicket total. */
export function computeTopWicketTakers(bowlers: BowlerIntelligence[]): BowlerIntelligence[] {
  if (bowlers.length === 0) return [];
  const maxWickets = Math.max(...bowlers.map(b => b.wickets));
  if (maxWickets <= 0) return [];
  return bowlers.filter(b => b.wickets === maxWickets);
}

export function computeBatterVsBowler(
  deliveries: IntelligenceDeliveryFact[],
  batterId: string,
  bowlerId: string
): BatterVsBowlerStats | null {
  const matchup = deliveries.filter(d => d.batterId === batterId && d.bowlerId === bowlerId);
  if (matchup.length === 0) return null;
  const runs = matchup.reduce((sum, d) => sum + d.runsBatter, 0);
  const balls = matchup.filter(d => d.wides === 0).length;
  const fours = matchup.filter(d => d.runsBatter === 4).length;
  const sixes = matchup.filter(d => d.runsBatter === 6).length;
  const dotBalls = matchup.filter(d => d.wides === 0 && d.runsBatter === 0 && d.totalRuns === 0).length;
  const wickets = matchup.filter(d => d.wicket?.bowlerCredited && d.wicket.dismissedPlayerId === batterId).length;
  return {
    batterId,
    batterName: matchup[0].batterName,
    bowlerId,
    bowlerName: matchup[0].bowlerName,
    runs,
    balls,
    fours,
    sixes,
    dotBalls,
    wickets,
    strikeRate: computeStrikeRate(runs, balls),
    sampleSizeNote: balls >= 12 ? 'sufficient' : balls > 0 ? 'small_sample' : 'no_data',
  };
}

export function computeMomentumSignals(params: {
  deliveries: IntelligenceDeliveryFact[];
  overSummaries: OverIntelligence[];
  currentPartnership: PartnershipIntelligence | null;
  totalRuns: number;
  maxBalls: number | null;
  target: number | null;
  ballsPerOver: number;
}): MomentumSignal[] {
  const { deliveries, overSummaries, currentPartnership, totalRuns, maxBalls, target, ballsPerOver } = params;
  const signals: MomentumSignal[] = [];
  if (deliveries.length === 0) return signals;

  const lastOver = overSummaries.at(-1) ?? null;

  // 1. Consecutive wickets (2+ wickets within last 6 legal balls)
  const legalDeliveries = deliveries.filter(d => d.isLegal);
  const window6LegalStart =
    legalDeliveries.length > 0
      ? legalDeliveries[Math.max(0, legalDeliveries.length - 6)].deliveryOrder
      : 0;
  const last6LegalWindow = deliveries.filter(d => d.deliveryOrder >= window6LegalStart);
  const recentWicketCount = last6LegalWindow.filter(d => d.wicket && d.wicket.dismissalType !== 'retired_hurt').length;
  if (recentWicketCount >= 2) {
    signals.push({
      type: 'consecutive_wickets',
      severity: 'high',
      title: 'Quick wickets cluster',
      description: `${recentWicketCount} wickets fell in the last 6 legal balls, putting pressure on the batting side.`,
      supportingStats: { wickets: recentWicketCount, legalBalls: last6LegalWindow.filter(d => d.isLegal).length },
      overNumber: lastOver?.overNumber ?? null,
    });
  }

  // 2. Dot-ball pressure (4+ dots in last 6 legal balls)
  const last6Legal = legalDeliveries.slice(-6);
  const dotsInLast6 = last6Legal.filter(d => d.totalRuns === 0).length;
  if (last6Legal.length >= 6 && dotsInLast6 >= 4) {
    signals.push({
      type: 'dot_ball_pressure',
      severity: dotsInLast6 >= 5 ? 'high' : 'medium',
      title: 'Dot-ball pressure',
      description: `${dotsInLast6} dot balls in the last 6 legal deliveries have tightened scoring.`,
      supportingStats: { dots: dotsInLast6, window: 6 },
      overNumber: lastOver?.overNumber ?? null,
    });
  }

  // 3. Boundary burst (3+ boundaries in last 6 legal-ball span)
  const boundariesLast6 = last6LegalWindow.filter(d => d.runsBatter >= 4).length;
  if (boundariesLast6 >= 3) {
    signals.push({
      type: 'boundary_burst',
      severity: 'high',
      title: 'Boundary burst',
      description: `${boundariesLast6} boundaries struck across the last 6 legal balls.`,
      supportingStats: { boundaries: boundariesLast6, window: last6LegalWindow.filter(d => d.isLegal).length },
      overNumber: lastOver?.overNumber ?? null,
    });
  }

  // 4. Scoring acceleration (last 12 legal balls vs prior innings rate)
  if (legalDeliveries.length >= 24) {
    const recentStart = legalDeliveries[legalDeliveries.length - 12].deliveryOrder;
    const recentSlice = deliveries.filter(d => d.deliveryOrder >= recentStart);
    const priorSlice = deliveries.filter(d => d.deliveryOrder < recentStart);
    const recentRuns = recentSlice.reduce((s, d) => s + d.totalRuns, 0);
    const priorRuns = priorSlice.reduce((s, d) => s + d.totalRuns, 0);
    const priorLegal = priorSlice.filter(d => d.isLegal).length;
    const recentRR = computeRunRate(recentRuns, 12, ballsPerOver);
    const priorRR = computeRunRate(priorRuns, priorLegal, ballsPerOver);
    if (recentRR !== null && priorRR !== null && recentRR - priorRR >= 2.0) {
      signals.push({
        type: 'scoring_acceleration',
        severity: recentRR - priorRR >= 4.0 ? 'high' : 'medium',
        title: 'Scoring acceleration',
        description: `Run rate jumped to ${recentRR} over the last 2 overs compared with ${priorRR} earlier in the innings.`,
        supportingStats: { recentRunRate: recentRR, priorRunRate: priorRR, delta: round2(recentRR - priorRR) },
        overNumber: lastOver?.overNumber ?? null,
      });
    }
  }

  // 5. Key partnership (50+ runs, or 30+ representing >= 40% of innings runs)
  if (currentPartnership && (currentPartnership.runs >= 50 || (currentPartnership.runs >= 30 && totalRuns > 0 && currentPartnership.runs / totalRuns >= 0.4))) {
    signals.push({
      type: 'key_partnership',
      severity: currentPartnership.runs >= 75 ? 'high' : 'medium',
      title: 'Important current stand',
      description: `${currentPartnership.batter1Name} and ${currentPartnership.batter2Name} have added ${currentPartnership.runs} runs off ${currentPartnership.balls} balls.`,
      supportingStats: { runs: currentPartnership.runs, balls: currentPartnership.balls },
      overNumber: lastOver?.overNumber ?? null,
    });
  }

  // 6. Match-defining over (15+ runs or 2+ wickets) or Maiden over
  if (lastOver && lastOver.legalBalls === ballsPerOver) {
    if (lastOver.isMaiden) {
      signals.push({
        type: 'maiden_over',
        severity: 'medium',
        title: `Maiden over (Over ${lastOver.overNumber})`,
        description: `${lastOver.bowlerName} bowled a maiden over, building pressure.`,
        supportingStats: { over: lastOver.overNumber, runs: 0, wickets: lastOver.wickets },
        overNumber: lastOver.overNumber,
      });
    } else if (lastOver.runs >= 15 || lastOver.wickets >= 2) {
      signals.push({
        type: 'big_over',
        severity: 'high',
        title: `Match-defining over (Over ${lastOver.overNumber})`,
        description: `Over ${lastOver.overNumber} produced ${lastOver.runs} runs and ${lastOver.wickets} wicket${lastOver.wickets === 1 ? '' : 's'}.`,
        supportingStats: { over: lastOver.overNumber, runs: lastOver.runs, wickets: lastOver.wickets },
        overNumber: lastOver.overNumber,
      });
    }
  }

  // 7. Required run rate shift (chasing only, >= 1.5 RPO shift across last over; skip when target already reached)
  if (target !== null && totalRuns < target && maxBalls !== null && lastOver && lastOver.legalBalls > 0) {
    const firstOrderInOver = deliveries.find(d => d.overNumber === lastOver.overNumber)?.deliveryOrder;
    if (firstOrderInOver !== undefined) {
      const before = deliveries.filter(d => d.deliveryOrder < firstOrderInOver);
      const beforeRuns = before.reduce((s, d) => s + d.totalRuns, 0);
      const beforeLegal = before.filter(d => d.isLegal).length;
      const afterLegal = deliveries.filter(d => d.isLegal).length;
      const rrrBefore = computeRequiredRunRate(Math.max(0, target - beforeRuns), Math.max(0, maxBalls - beforeLegal), ballsPerOver);
      const rrrAfter = computeRequiredRunRate(Math.max(0, target - totalRuns), Math.max(0, maxBalls - afterLegal), ballsPerOver);
      if (rrrBefore !== null && rrrAfter !== null && Math.abs(rrrAfter - rrrBefore) >= 1.5) {
        const delta = round2(rrrAfter - rrrBefore);
        signals.push({
          type: delta > 0 ? 'required_rate_spike' : 'required_rate_ease',
          severity: Math.abs(delta) >= 2.5 ? 'high' : 'medium',
          title: delta > 0 ? 'Required rate climbing' : 'Required rate eased',
          description: `Required run rate moved from ${rrrBefore} to ${rrrAfter} after over ${lastOver.overNumber}.`,
          supportingStats: { rrrBefore, rrrAfter, delta },
          overNumber: lastOver.overNumber,
        });
      }
    }
  }

  return signals;
}

export function buildInningsIntelligence(params: {
  id: string;
  inningsNumber: number;
  status: string;
  format: string;
  battingTeam: IntelligenceTeam;
  bowlingTeam: IntelligenceTeam;
  target: number | null;
  deliveries: IntelligenceDeliveryFact[];
  playerTeamMap: Map<string, string | null>;
  playerNameMap: Map<string, string>;
  squadBowlerIds?: string[];
}): InningsIntelligence {
  const formatCfg = getFormatConfig(params.format) ?? T20_FORMAT;
  const bpo = formatCfg.ballsPerOver;
  const ordered = [...params.deliveries].sort((a, b) => a.deliveryOrder - b.deliveryOrder);
  const derived = deriveInningsScorecard(ordered, formatCfg);

  const playerName = (id: string) => params.playerNameMap.get(id) ?? 'Unknown Player';

  // Determine current batters at crease from last delivery (excluding dismissed batter)
  const lastDelivery = ordered.at(-1) ?? null;
  const activeBatterIds = new Set<string>();
  if (lastDelivery && params.status === 'in_progress') {
    if (lastDelivery.wicket?.dismissedPlayerId !== lastDelivery.batterId) activeBatterIds.add(lastDelivery.batterId);
    if (lastDelivery.wicket?.dismissedPlayerId !== lastDelivery.nonStrikerId) activeBatterIds.add(lastDelivery.nonStrikerId);
  }

  // Build enhanced batting rows
  const batters: BatterIntelligence[] = derived.batters.map(b => {
    const bDeliveries = ordered.filter(d => d.batterId === b.playerId && d.wides === 0);
    const dotBalls = bDeliveries.filter(d => d.runsBatter === 0 && d.totalRuns === 0).length;
    const recent10 = bDeliveries.slice(-10);
    const recentRunsLast10 = recent10.reduce((s, d) => s + d.runsBatter, 0);
    const boundaryCount = b.fours + b.sixes;
    return {
      playerId: b.playerId,
      name: playerName(b.playerId),
      teamId: params.playerTeamMap.get(b.playerId) ?? params.battingTeam.id,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      dotBalls,
      strikeRate: computeStrikeRate(b.runs, b.balls),
      boundaryPct: computePercentage(boundaryCount, b.balls),
      recentRunsLast10,
      recentBallsLast10: recent10.length,
      isOut: b.isOut,
      dismissal: b.dismissal,
      isAtCrease: activeBatterIds.has(b.playerId) && !b.isOut,
    };
  });

  // Build enhanced bowling rows
  const bowlers: BowlerIntelligence[] = derived.bowlers.map(bw => {
    const bwDeliveries = ordered.filter(d => d.bowlerId === bw.playerId);
    const dotBalls = bwDeliveries.filter(d => d.isLegal && d.totalRuns === 0).length;
    const boundaryBallsConceded = bwDeliveries.filter(d => d.runsBatter >= 4).length;
    const recent6 = bwDeliveries.filter(d => d.isLegal).slice(-6);
    const recentRunsLast6 = recent6.reduce((s, d) => s + d.bowlerConcededRuns, 0);
    return {
      playerId: bw.playerId,
      name: playerName(bw.playerId),
      teamId: params.playerTeamMap.get(bw.playerId) ?? params.bowlingTeam.id,
      legalBalls: bw.legalBalls,
      overs: bw.overs,
      maidens: bw.maidens,
      runsConceded: bw.runsConceded,
      wickets: bw.wickets,
      wides: bw.wides,
      noBalls: bw.noBalls,
      dotBalls,
      dotBallPct: computePercentage(dotBalls, bw.legalBalls),
      boundaryBallsConceded,
      boundaryPct: computePercentage(boundaryBallsConceded, bw.legalBalls),
      economy: computeEconomy(bw.runsConceded, bw.legalBalls, bpo),
      recentRunsLast6,
      isCurrentBowler: Boolean(lastDelivery && lastDelivery.bowlerId === bw.playerId && params.status === 'in_progress'),
    };
  });

  // Build enhanced over summaries
  const overSummaries: OverIntelligence[] = derived.overSummaries.map(ov => {
    const ovDeliveries = ordered.filter(d => d.overNumber === ov.overNumber);
    return {
      overNumber: ov.overNumber,
      bowlerId: ov.bowlerId,
      bowlerName: playerName(ov.bowlerId),
      runs: ov.runs,
      wickets: ov.wickets,
      legalBalls: ov.legalBalls,
      wides: ovDeliveries.reduce((s, d) => s + d.wides, 0),
      noBalls: ovDeliveries.reduce((s, d) => s + d.noBalls, 0),
      dots: ovDeliveries.filter(d => d.isLegal && d.totalRuns === 0).length,
      fours: ovDeliveries.filter(d => d.runsBatter === 4).length,
      sixes: ovDeliveries.filter(d => d.runsBatter === 6).length,
      isMaiden: ov.isMaiden,
      deliveries: ovDeliveries.map(d => ({
        deliveryNumber: d.deliveryNumber,
        batterName: d.batterName,
        bowlerName: d.bowlerName,
        runsBatter: d.runsBatter,
        totalRuns: d.totalRuns,
        extras: d.wides + d.noBalls + d.byes + d.legByes + d.penaltyRuns,
        isLegal: d.isLegal,
        wicket: d.wicket ? d.wicket.dismissalType : null,
        summary: summarizeDelivery(d),
      })),
    };
  });

  const lastCompletedOver = [...overSummaries].reverse().find(ov => ov.legalBalls === bpo) ?? null;
  const recentOver = overSummaries.at(-1) ?? null;

  // Compute partnership contributions per batter
  const fallOfWickets: FallOfWicketIntelligence[] = derived.fallOfWickets.map(f => ({
    wicketNumber: f.wicketNumber,
    dismissedPlayerId: f.dismissedPlayerId,
    dismissedPlayerName: playerName(f.dismissedPlayerId),
    dismissalType: f.dismissalType,
    scoreAtFall: f.scoreAtFall,
    over: f.over,
  }));

  const partnerships: PartnershipIntelligence[] = [];
  let wicketBoundaryIdx = 0;
  for (let i = 0; i < derived.partnerships.length; i += 1) {
    const p = derived.partnerships[i];
    const startIdx = wicketBoundaryIdx;
    const endIdx = i < fallOfWickets.length
      ? ordered.findIndex((d, idx) => idx >= startIdx && d.wicket && d.wicket.dismissalType !== 'retired_hurt')
      : ordered.length - 1;
    const slice = endIdx >= startIdx ? ordered.slice(startIdx, endIdx + 1) : [];
    const b1Runs = slice.filter(d => d.batterId === p.batter1Id).reduce((s, d) => s + d.runsBatter, 0);
    const b2Runs = slice.filter(d => d.batterId === p.batter2Id).reduce((s, d) => s + d.runsBatter, 0);
    partnerships.push({
      batter1Id: p.batter1Id,
      batter1Name: playerName(p.batter1Id),
      batter2Id: p.batter2Id,
      batter2Name: playerName(p.batter2Id),
      runs: p.runs,
      balls: p.balls,
      wicketNumber: p.wicketNumber,
      isCurrent: i === derived.partnerships.length - 1 && params.status === 'in_progress',
      batter1Contribution: b1Runs,
      batter2Contribution: b2Runs,
    });
    if (endIdx >= startIdx) wicketBoundaryIdx = endIdx + 1;
  }

  const currentPartnership = partnerships.find(p => p.isCurrent) ?? partnerships.at(-1) ?? null;

  // Recent 12 legal balls summary
  const legalList = ordered.filter(d => d.isLegal);
  const recent12LegalStart = legalList.length > 0 ? legalList[Math.max(0, legalList.length - 12)].deliveryOrder : 0;
  const recent12Slice = ordered.filter(d => d.deliveryOrder >= recent12LegalStart);
  const recent12Runs = recent12Slice.reduce((s, d) => s + d.totalRuns, 0);
  const recent12Legal = recent12Slice.filter(d => d.isLegal).length;

  const maxBalls = formatCfg.maxBalls ?? null;
  const runsRemaining = params.target === null ? null : Math.max(0, params.target - derived.totalRuns);
  const ballsRemaining = params.target === null || maxBalls === null ? null : Math.max(0, maxBalls - derived.legalBalls);
  const oversRemaining = ballsRemaining === null ? null : formatOversDisplay(ballsRemaining, bpo);
  const wicketsRemaining = Math.max(0, formatCfg.maxWickets - derived.totalWickets);

  const momentumSignals = computeMomentumSignals({
    deliveries: ordered,
    overSummaries,
    currentPartnership,
    totalRuns: derived.totalRuns,
    maxBalls,
    target: params.target,
    ballsPerOver: bpo,
  });

  const currentBowler = bowlers.find(b => b.isCurrentBowler) ?? null;
  const squadBowlerSet = new Set(params.squadBowlerIds ?? []);
  const nextOverCandidates = bowlers
    .filter(b => b.playerId !== currentBowler?.playerId)
    .sort((a, b) => {
      const aInSquad = squadBowlerSet.has(a.playerId) ? 0 : 1;
      const bInSquad = squadBowlerSet.has(b.playerId) ? 0 : 1;
      return aInSquad - bInSquad || a.legalBalls - b.legalBalls;
    });

  // Deterministic milestone detection
  const milestones: MilestoneSignal[] = [];
  for (const bat of batters) {
    if (bat.runs >= 100) {
      milestones.push({
        type: 'batter_hundred',
        label: `${bat.name} century (${bat.runs}*)`.replace('*', bat.isOut ? '' : '*'),
        entityName: bat.name,
        value: bat.runs,
        inningsNumber: params.inningsNumber,
      });
    } else if (bat.runs >= 50) {
      milestones.push({
        type: 'batter_fifty',
        label: `${bat.name} half-century (${bat.runs}${bat.isOut ? '' : '*'})`,
        entityName: bat.name,
        value: bat.runs,
        inningsNumber: params.inningsNumber,
      });
    }
  }
  for (const bw of bowlers) {
    if (bw.wickets >= 5) {
      milestones.push({
        type: 'bowler_five_for',
        label: `${bw.name} 5-wicket haul (${bw.wickets}/${bw.runsConceded})`,
        entityName: bw.name,
        value: bw.wickets,
        inningsNumber: params.inningsNumber,
      });
    } else if (bw.wickets >= 3) {
      milestones.push({
        type: 'bowler_three_for',
        label: `${bw.name} ${bw.wickets}-wicket spell (${bw.wickets}/${bw.runsConceded})`,
        entityName: bw.name,
        value: bw.wickets,
        inningsNumber: params.inningsNumber,
      });
    }
  }
  for (const p of partnerships) {
    if (p.runs >= 100) {
      milestones.push({
        type: 'partnership_hundred',
        label: `${p.batter1Name} & ${p.batter2Name} 100+ stand (${p.runs})`,
        entityName: `${p.batter1Name} & ${p.batter2Name}`,
        value: p.runs,
        inningsNumber: params.inningsNumber,
      });
    } else if (p.runs >= 50) {
      milestones.push({
        type: 'partnership_fifty',
        label: `${p.batter1Name} & ${p.batter2Name} 50+ stand (${p.runs})`,
        entityName: `${p.batter1Name} & ${p.batter2Name}`,
        value: p.runs,
        inningsNumber: params.inningsNumber,
      });
    }
  }
  for (const threshold of [200, 150, 100, 50]) {
    if (derived.totalRuns >= threshold) {
      milestones.push({
        type: 'team_milestone',
        label: `${params.battingTeam.shortName} passed ${threshold} (${derived.totalRuns}/${derived.totalWickets})`,
        entityName: params.battingTeam.name,
        value: threshold,
        inningsNumber: params.inningsNumber,
      });
      break;
    }
  }

  return {
    id: params.id,
    inningsNumber: params.inningsNumber,
    battingTeamId: params.battingTeam.id,
    battingTeamName: params.battingTeam.name,
    battingTeamShortName: params.battingTeam.shortName,
    bowlingTeamId: params.bowlingTeam.id,
    bowlingTeamName: params.bowlingTeam.name,
    bowlingTeamShortName: params.bowlingTeam.shortName,
    status: params.status,
    phase: computeMatchPhase(params.status, derived.legalBalls, maxBalls, params.format),
    totalRuns: derived.totalRuns,
    totalWickets: derived.totalWickets,
    wicketsRemaining,
    legalBalls: derived.legalBalls,
    maxBalls,
    overs: derived.overs,
    ballsPerOver: bpo,
    runRate: computeRunRate(derived.totalRuns, derived.legalBalls, bpo),
    target: params.target,
    runsRemaining,
    ballsRemaining,
    oversRemaining,
    requiredRunRate: computeRequiredRunRate(runsRemaining, ballsRemaining, bpo),
    extras: derived.extras,
    batters,
    topScorers: computeTopScorers(batters),
    bowlers,
    topWicketTakers: computeTopWicketTakers(bowlers),
    currentPartnership,
    partnerships,
    fallOfWickets,
    overSummaries,
    lastCompletedOver,
    recentOver,
    recentDeliveries: ordered.slice(-12),
    allDeliveries: ordered,
    milestones,
    recentWickets: fallOfWickets.slice(-5).reverse(),
    currentBatters: batters.filter(b => b.isAtCrease),
    currentBowler,
    nextOverCandidates: nextOverCandidates.slice(0, 3),
    momentumSignals,
    recentScoringLast12Balls: {
      runs: recent12Runs,
      legalBalls: recent12Legal,
      wickets: recent12Slice.filter(d => d.wicket && d.wicket.dismissalType !== 'retired_hurt').length,
      fours: recent12Slice.filter(d => d.runsBatter === 4).length,
      sixes: recent12Slice.filter(d => d.runsBatter === 6).length,
      dots: recent12Slice.filter(d => d.isLegal && d.totalRuns === 0).length,
      runRate: computeRunRate(recent12Runs, recent12Legal, bpo),
    },
  };
}

export function computeTeamComparison(
  teams: IntelligenceTeam[],
  inningsList: InningsIntelligence[],
  resultDescription: string | null
): TeamComparisonSummary {
  const summaries = teams.map(team => {
    const teamBattingInnings = inningsList.filter(i => i.battingTeamId === team.id);
    const latestBatting = teamBattingInnings.at(-1) ?? null;
    const teamBowlingInnings = inningsList.filter(i => i.bowlingTeamId === team.id);
    const latestBowling = teamBowlingInnings.at(-1) ?? null;
    const bestBatter = latestBatting?.topScorers[0] ?? null;
    const bestBowler = latestBowling?.topWicketTakers[0] ?? null;

    return {
      teamId: team.id,
      name: team.name,
      shortName: team.shortName,
      inningsNumber: latestBatting?.inningsNumber ?? null,
      runs: latestBatting ? latestBatting.totalRuns : null,
      wicketsLost: latestBatting ? latestBatting.totalWickets : null,
      wicketsRemaining: latestBatting ? latestBatting.wicketsRemaining : null,
      overs: latestBatting ? latestBatting.overs : null,
      runRate: latestBatting ? latestBatting.runRate : null,
      boundariesFours: latestBatting ? latestBatting.batters.reduce((s, b) => s + b.fours, 0) : 0,
      boundariesSixes: latestBatting ? latestBatting.batters.reduce((s, b) => s + b.sixes, 0) : 0,
      extrasConcededOrGained: latestBatting ? latestBatting.extras.total : 0,
      recentRunRate: latestBatting ? latestBatting.recentScoringLast12Balls.runRate : null,
      bestBatter: bestBatter ? { name: bestBatter.name, runs: bestBatter.runs, balls: bestBatter.balls } : null,
      bestBowler: bestBowler
        ? { name: bestBowler.name, wickets: bestBowler.wickets, runsConceded: bestBowler.runsConceded, overs: bestBowler.overs }
        : null,
    };
  });

  if (resultDescription) {
    return {
      teams: summaries,
      situation: resultDescription,
      leadingTeamShortName: null,
      comparisonBasis: inningsList.length >= 2 ? 'two_innings' : 'pre_match',
    };
  }

  const latestInnings = inningsList.at(-1) ?? null;
  if (inningsList.length >= 2 || (latestInnings && latestInnings.target !== null)) {
    const chase = latestInnings!;
    const rrr = chase.requiredRunRate;
    const crr = chase.runRate;
    let leadingTeamShortName: string | null = null;
    let situation = `${chase.battingTeamShortName} are ${chase.totalRuns}/${chase.totalWickets} (${chase.overs} ov, target ${chase.target}) and need ${chase.runsRemaining ?? 'N/A'} runs from ${chase.ballsRemaining ?? 'N/A'} legal balls.`;
    if (crr !== null && rrr !== null) {
      if (chase.wicketsRemaining <= 3 && rrr > crr) {
        leadingTeamShortName = chase.bowlingTeamShortName;
        situation += ` ${chase.bowlingTeamShortName} hold the edge with ${chase.wicketsRemaining} wickets remaining and RRR ${rrr} above CRR ${crr}.`;
      } else if (rrr <= crr && chase.wicketsRemaining >= 5) {
        leadingTeamShortName = chase.battingTeamShortName;
        situation += ` ${chase.battingTeamShortName} are ahead of the rate (CRR ${crr} vs RRR ${rrr}) with ${chase.wicketsRemaining} wickets in hand.`;
      } else {
        situation += ` Contest is balanced (CRR ${crr} vs RRR ${rrr}, ${chase.wicketsRemaining} wickets in hand).`;
      }
    }
    return { teams: summaries, situation, leadingTeamShortName, comparisonBasis: 'two_innings' };
  }

  if (inningsList.length === 1) {
    const first = inningsList[0];
    return {
      teams: summaries,
      situation: `${first.battingTeamShortName} are ${first.totalRuns}/${first.totalWickets} in ${first.overs} overs (CRR ${first.runRate ?? 'unavailable'}). Second innings has not started yet.`,
      leadingTeamShortName: null,
      comparisonBasis: 'single_innings_in_progress',
    };
  }

  return {
    teams: summaries,
    situation: 'Play has not started yet; no innings statistics are available to compare.',
    leadingTeamShortName: null,
    comparisonBasis: 'pre_match',
  };
}

export function computePlayerComparison(
  snapshot: MatchIntelligenceSnapshot,
  playerAId: string,
  playerBId: string
): PlayerComparisonResult | null {
  const findPlayer = (id: string) => {
    for (const inn of [...snapshot.innings].reverse()) {
      const batting = inn.batters.find(b => b.playerId === id) ?? null;
      const bowling = inn.bowlers.find(bw => bw.playerId === id) ?? null;
      if (batting || bowling) {
        return {
          playerId: id,
          name: batting?.name ?? bowling?.name ?? 'Unknown',
          inningsNumber: inn.inningsNumber,
          batting,
          bowling,
        };
      }
    }
    return null;
  };

  const a = findPlayer(playerAId);
  const b = findPlayer(playerBId);
  if (!a || !b) return null;

  const bothBat = Boolean(a.batting && b.batting);
  const bothBowl = Boolean(a.bowling && b.bowling);
  const kind: PlayerComparisonResult['kind'] = bothBat && !bothBowl ? 'batting' : bothBowl && !bothBat ? 'bowling' : bothBat ? 'batting' : 'mixed';

  let headToHead: BatterVsBowlerStats | null = null;
  for (const inn of snapshot.innings) {
    const pool = inn.allDeliveries ?? inn.recentDeliveries;
    headToHead = computeBatterVsBowler(pool, a.playerId, b.playerId)
      ?? computeBatterVsBowler(pool, b.playerId, a.playerId)
      ?? headToHead;
  }

  const smallSamples: string[] = [];
  if (a.batting && a.batting.balls < 6) smallSamples.push(`${a.name} (${a.batting.balls} balls faced)`);
  if (b.batting && b.batting.balls < 6) smallSamples.push(`${b.name} (${b.batting.balls} balls faced)`);
  if (a.bowling && a.bowling.legalBalls < 6) smallSamples.push(`${a.name} (${a.bowling.legalBalls} balls bowled)`);
  if (b.bowling && b.bowling.legalBalls < 6) smallSamples.push(`${b.name} (${b.bowling.legalBalls} balls bowled)`);

  const summary =
    kind === 'batting' && a.batting && b.batting
      ? `${a.name}: ${a.batting.runs}(${a.batting.balls}), SR ${a.batting.strikeRate ?? 'N/A'} vs ${b.name}: ${b.batting.runs}(${b.batting.balls}), SR ${b.batting.strikeRate ?? 'N/A'}.`
      : kind === 'bowling' && a.bowling && b.bowling
        ? `${a.name}: ${a.bowling.wickets}/${a.bowling.runsConceded} (${a.bowling.overs} ov, Econ ${a.bowling.economy ?? 'N/A'}) vs ${b.name}: ${b.bowling.wickets}/${b.bowling.runsConceded} (${b.bowling.overs} ov, Econ ${b.bowling.economy ?? 'N/A'}).`
        : `${a.name} and ${b.name} have different primary roles in the recorded innings so far.`;

  return {
    kind,
    playerA: a,
    playerB: b,
    headToHead,
    sampleSizeWarning: smallSamples.length > 0 ? `Small sample size: ${smallSamples.join(', ')}.` : null,
    summary,
  };
}

/** Deterministic SHA-256 fingerprint of canonical match state for cache deduplication. */
export function computeStateHash(params: {
  matchUuid: string;
  cycleId: string | null;
  status: string;
  lastSeq: number;
  innings: InningsIntelligence[];
  extraKey?: string;
}): string {
  const payload = {
    m: params.matchUuid,
    c: params.cycleId,
    s: params.status,
    q: params.lastSeq,
    i: params.innings.map(inn => [inn.inningsNumber, inn.status, inn.totalRuns, inn.totalWickets, inn.legalBalls, inn.target]),
    x: params.extraKey ?? '',
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
