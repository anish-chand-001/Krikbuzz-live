export type CommentaryTrigger =
  | 'normal'
  | 'wicket'
  | 'hat_trick'
  | 'hat_trick_opportunity'
  | 'six_streak'
  | 'boundary_streak'
  | 'batter_milestone'
  | 'bowler_milestone'
  | 'innings_complete'
  | 'super_over_transition'
  | 'final_over_pressure'
  | 'required_rate_shift'
  | 'match_complete';

export interface CommentaryDeliveryFact {
  sequence: number;
  deliveryOrder: number;
  batterId: string;
  bowlerId: string;
  runsBatter: number;
  totalRuns: number;
  isLegal: boolean;
  overNumber: number;
  wicket: null | { bowlerCredited: boolean };
}

export interface CommentaryMatchState {
  format: string;
  matchStatus: string;
  inningsStatus: string;
  targetRuns: number | null;
  maxBalls: number | null;
}

export interface CommentaryBatchPlan {
  startSequence: number;
  endSequence: number;
  deliveryCount: number;
  trigger: CommentaryTrigger;
}

/**
 * Each batch owns a prefix of the unprocessed delivery stream. An urgent delivery
 * closes the current prefix immediately; otherwise the configured count is used.
 */
export function planCommentaryBatches(
  pending: Array<{ sequence: number; trigger: CommentaryTrigger | null }>,
  threshold: number
): CommentaryBatchPlan[] {
  const size = Number.isInteger(threshold) ? Math.max(1, Math.min(threshold, 12)) : 4;
  const ordered = [...pending].sort((a, b) => a.sequence - b.sequence);
  const plans: CommentaryBatchPlan[] = [];
  let offset = 0;

  while (offset < ordered.length) {
    const urgentOffset = ordered.slice(offset).findIndex(item => item.trigger !== null);
    const count = urgentOffset >= size
      ? size
      : urgentOffset >= 0
        ? urgentOffset + 1
        : ordered.length - offset >= size ? size : 0;
    if (count === 0) break;

    const end = ordered[offset + count - 1];
    plans.push({
      startSequence: ordered[offset].sequence,
      endSequence: end.sequence,
      deliveryCount: count,
      trigger: end.trigger ?? 'normal',
    });
    offset += count;
  }

  return plans;
}

/** Priority detection uses only ordered, persisted delivery facts and match state. */
export function detectCommentaryTrigger(
  facts: CommentaryDeliveryFact[],
  index: number,
  state: CommentaryMatchState
): CommentaryTrigger | null {
  const current = facts[index];
  if (!current) return null;
  const prior = facts.slice(0, index);
  const isLastDelivery = index === facts.length - 1;

  if (isLastDelivery && state.matchStatus === 'completed') return 'match_complete';
  if (isLastDelivery && ['completed', 'follow_on_not_required'].includes(state.inningsStatus)) {
    return 'innings_complete';
  }

  const bowlerWicketsBefore = prior.filter(fact => fact.bowlerId === current.bowlerId && fact.wicket?.bowlerCredited).length;
  const bowlerWicketsAfter = bowlerWicketsBefore + Number(Boolean(current.wicket?.bowlerCredited));
  if (current.wicket) {
    const previousBowlerDeliveries = prior.filter(fact => fact.bowlerId === current.bowlerId).slice(-2);
    if (current.wicket.bowlerCredited && previousBowlerDeliveries.length === 2 && previousBowlerDeliveries.every(fact => fact.wicket?.bowlerCredited)) {
      return 'hat_trick';
    }
    if (current.wicket.bowlerCredited && bowlerWicketsBefore < 5 && bowlerWicketsAfter >= 5) return 'bowler_milestone';
    return 'wicket';
  }

  const previousBowlerDeliveries = prior.filter(fact => fact.bowlerId === current.bowlerId).slice(-2);
  if (previousBowlerDeliveries.length === 2 && previousBowlerDeliveries.every(fact => fact.wicket?.bowlerCredited)) {
    return 'hat_trick_opportunity';
  }

  const recent = [...prior.slice(-3), current];
  if (recent.length === 3 && recent.every(fact => fact.runsBatter === 6)) return 'six_streak';
  const recentBoundaries = [...prior.slice(-3), current].filter(fact => fact.runsBatter >= 4).length;
  const previousBoundaryWindow = prior.slice(-4).filter(fact => fact.runsBatter >= 4).length;
  if (recentBoundaries >= 3 && previousBoundaryWindow < 3) return 'boundary_streak';

  const batterRunsBefore = prior.filter(fact => fact.batterId === current.batterId)
    .reduce((sum, fact) => sum + fact.runsBatter, 0);
  const batterRunsAfter = batterRunsBefore + current.runsBatter;
  if ([50, 100].some(milestone => batterRunsBefore < milestone && batterRunsAfter >= milestone)) {
    return 'batter_milestone';
  }

  if (state.matchStatus === 'super_over_in_progress' && current.deliveryOrder === 1) {
    return 'super_over_transition';
  }

  if (state.maxBalls && state.targetRuns !== null) {
    const finalOver = Math.ceil(state.maxBalls / 6);
    if (current.overNumber === finalOver && !prior.some(fact => fact.overNumber === finalOver)) {
      return 'final_over_pressure';
    }

    const scoreBefore = prior.reduce((sum, fact) => sum + fact.totalRuns, 0);
    const legalBefore = prior.reduce((sum, fact) => sum + Number(fact.isLegal), 0);
    const beforeNeeded = Math.max(0, state.targetRuns - scoreBefore);
    const afterNeeded = Math.max(0, state.targetRuns - scoreBefore - current.totalRuns);
    const ballsBefore = Math.max(0, state.maxBalls - legalBefore);
    const ballsAfter = Math.max(0, state.maxBalls - legalBefore - Number(current.isLegal));
    const beforeRate = ballsBefore > 0 ? beforeNeeded * 6 / ballsBefore : null;
    const afterRate = ballsAfter > 0 ? afterNeeded * 6 / ballsAfter : null;
    if (beforeRate !== null && afterRate !== null && Math.abs(afterRate - beforeRate) >= 1.5) {
      return 'required_rate_shift';
    }
  }

  return null;
}
