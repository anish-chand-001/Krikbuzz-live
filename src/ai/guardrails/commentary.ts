import type { CommentaryMatchContext } from '@/ai/context/match-context.service';
import type { CommentaryOutput } from '@/ai/agents/commentary/schema';

const FOUR_TERMS = /\b(four|boundary|boundaries)\b/i;
const SIX_TERMS = /\b(six|sixes|maximum|clears? the rope)\b/i;
const WICKET_TERMS = /\b(wicket|out|dismiss(?:ed|al))\b/i;

/** Reject output claims that contradict committed event facts or use unknown players. */
export function validateCommentaryGrounding(output: CommentaryOutput, context: CommentaryMatchContext): boolean {
  const text = output.commentary;
  const combined = `${output.headline} ${text}`;
  const deliveries = context.batch.deliveries;
  const hasFour = deliveries.some(delivery => delivery.batterRuns === 4) || context.event.batterRuns === 4;
  const hasSix = deliveries.some(delivery => delivery.batterRuns === 6) || context.event.batterRuns === 6;
  const hasWicket = deliveries.some(delivery => delivery.wicket) || Boolean(context.event.wicket);
  if (FOUR_TERMS.test(combined) && !hasFour) return false;
  if (SIX_TERMS.test(combined) && !hasSix) return false;
  const negatedWicket = /\b(?:no|without|not)\s+(?:any\s+)?wickets?\b/i.test(combined);
  if (WICKET_TERMS.test(combined) && !hasWicket && !negatedWicket) return false;
  if (/\bhat[- ]trick\b/i.test(combined) && !['hat_trick', 'hat_trick_opportunity'].includes(context.batch.trigger)) return false;
  if (output.category === 'wicket' && !hasWicket) return false;
  if (output.category === 'boundary' && !hasFour) return false;
  if (output.category === 'six' && !hasSix) return false;
  const supportedNumbers = new Set([
    context.innings.score, context.innings.wickets, context.innings.legalBalls, context.innings.target,
    context.innings.runsRequired, context.innings.ballsRemaining, context.innings.requiredRunRate,
    context.innings.runRate, Number(context.innings.overs), context.event.over, context.event.deliveryNumber,
    context.event.legalBallInOver, context.event.batterRuns, context.event.totalRuns,
    context.batter.runs, context.batter.balls, context.batter.fours,
    context.batter.sixes, context.batter.strikeRate, context.bowler.wickets, context.bowler.runsConceded,
    context.bowler.legalBalls, context.bowler.economy, context.partnership.runs, context.partnership.deliveries,
    context.batch.startSequence, context.batch.endSequence, context.batch.deliveryCount,
    ...deliveries.flatMap(delivery => [delivery.sequence, delivery.over, delivery.deliveryNumber, delivery.batterRuns, delivery.totalRuns, delivery.extras]),
    deliveries.reduce((sum, delivery) => sum + delivery.totalRuns, 0),
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value)).map(String));
  const numericClaims = combined.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  if (numericClaims.some(value => !supportedNumbers.has(value))) return false;
  const batchNames = deliveries.flatMap(delivery => [delivery.batter, delivery.bowler]);
  const knownNames = [...batchNames, context.event.batter, context.event.bowler, context.event.wicket?.dismissedPlayer]
    .filter((name): name is string => Boolean(name));
  // Two-or-more consecutive capitalized words identify player names; single
  // sentence starts such as "The" or "After" are not player-name claims.
  const capitalizedPhrases = (text.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}\b/g) ?? [])
    .filter(phrase => text.indexOf(phrase) > 0 || phrase.includes(' '));
  return capitalizedPhrases.every(phrase => knownNames.some(name => name.toLowerCase() === phrase.toLowerCase()));
}
