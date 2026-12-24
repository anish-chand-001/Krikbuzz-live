import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '@/database';
import { aiCommentary, deliveries, deliveryWickets, innings, matchCycles, matchEvents, matches, players } from '@/database/schema';
import { getFormatConfig } from '@/cricket/domain/FormatConfig';
import type { CommentaryTrigger } from '@/ai/agents/commentary/batching';

export interface CommentaryMatchContext {
  match: { id: string; name: string; format: string; status: string; cycleNumber: number };
  event: {
    deliveryId: string; sequence: number; over: number; deliveryNumber: number; legalBallInOver: number;
    batter: string | null; nonStriker: string | null; bowler: string | null; batterRuns: number; totalRuns: number;
    extras: { wides: number; noBalls: number; byes: number; legByes: number; penaltyRuns: number };
    legal: boolean; wicket: null | { dismissalType: string; dismissedPlayer: string | null; bowlerCredited: boolean };
  };
  innings: { number: number; status: string; phase: string; score: number; wickets: number; legalBalls: number; overs: string; runRate: number | null; target: number | null; runsRequired: number | null; ballsRemaining: number | null; requiredRunRate: number | null };
  batter: { runs: number; balls: number; fours: number; sixes: number; strikeRate: number | null };
  bowler: { wickets: number; runsConceded: number; legalBalls: number; economy: number | null };
  partnership: { runs: number; deliveries: number; startAfterDelivery: number };
  recent: Array<{ over: number; deliveryNumber: number; totalRuns: number; batterRuns: number; wicket: boolean; extras: number }>;
  previousCommentary: Array<{ headline: string; text: string; category: string }>;
  batch: {
    startSequence: number;
    endSequence: number;
    deliveryCount: number;
    trigger: CommentaryTrigger;
    deliveries: Array<{
      sequence: number; over: number; deliveryNumber: number; batter: string | null; bowler: string | null;
      batterRuns: number; totalRuns: number; extras: number; legal: boolean; wicket: boolean;
    }>;
  };
}

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
const rate = (n: number, d: number) => d ? Math.round((n * 6 / d) * 100) / 100 : null;

/** Builds a bounded, persisted-data-only context with batched lookups (no per-delivery N+1). */
export async function buildCommentaryMatchContext(
  deliveryId: string,
  sequence: number,
  batchStartSequence = sequence,
  batchEndSequence = sequence,
  trigger: CommentaryTrigger = 'normal'
): Promise<CommentaryMatchContext> {
  const [rows] = await db.select({
    delivery: deliveries, inningsRow: innings, match: matches,
  }).from(deliveries)
    .innerJoin(innings, eq(innings.id, deliveries.inningsId))
    .innerJoin(matches, eq(matches.id, deliveries.matchId))
    .where(eq(deliveries.id, deliveryId)).limit(1);
  if (!rows) throw new Error('committed_delivery_not_found');
  const d = rows.delivery;
  const [batter, nonStriker, bowler, cycle, wicketRows, allInningsDeliveries, allWickets, rangeEvents, previousCommentary] = await Promise.all([
    db.select({ id: players.id, name: players.fullName }).from(players).where(eq(players.id, d.batterId)).limit(1),
    db.select({ id: players.id, name: players.fullName }).from(players).where(eq(players.id, d.nonStrikerId)).limit(1),
    db.select({ id: players.id, name: players.fullName }).from(players).where(eq(players.id, d.bowlerId)).limit(1),
    db.select({ cycleNumber: matchCycles.cycleNumber }).from(matchCycles).where(eq(matchCycles.id, d.cycleId)).limit(1),
    db.select({ type: deliveryWickets.dismissalType, playerId: deliveryWickets.dismissedPlayerId, bowlerCredited: deliveryWickets.bowlerCredited, playerName: players.fullName })
      .from(deliveryWickets).leftJoin(players, eq(players.id, deliveryWickets.dismissedPlayerId)).where(eq(deliveryWickets.deliveryId, deliveryId)).limit(1),
    db.select().from(deliveries).where(eq(deliveries.inningsId, d.inningsId)).orderBy(asc(deliveries.deliveryOrder)),
    db.select({ deliveryId: deliveryWickets.deliveryId, bowlerCredited: deliveryWickets.bowlerCredited })
      .from(deliveryWickets).innerJoin(deliveries, eq(deliveries.id, deliveryWickets.deliveryId))
      .where(eq(deliveries.inningsId, d.inningsId)),
    db.select({ deliveryId: matchEvents.aggregateId, sequence: matchEvents.sequence })
      .from(matchEvents)
      .where(and(
        eq(matchEvents.matchId, d.matchId),
        eq(matchEvents.eventType, 'delivery.recorded'),
        gte(matchEvents.sequence, batchStartSequence),
        lte(matchEvents.sequence, batchEndSequence)
      ))
      .orderBy(asc(matchEvents.sequence)),
    db.select({ headline: aiCommentary.headline, text: aiCommentary.commentaryText, category: aiCommentary.category })
      .from(aiCommentary).where(eq(aiCommentary.matchId, d.matchId))
      .orderBy(desc(aiCommentary.createdAt)).limit(2),
  ]);
  // Resolve the bowler using a second batched identity read; alias collision is avoided above by these direct lookups.
  const bowlerName = bowler[0]?.name ?? null;
  const batterName = batter[0]?.name ?? null;
  const nonStrikerName = nonStriker[0]?.name ?? null;
  const recentRows = allInningsDeliveries.slice(-12);
  const rangeDeliveryIds = rangeEvents.map(row => row.deliveryId);
  const rangeDeliveryRows = rangeDeliveryIds.length
    ? await db.select().from(deliveries).where(inArray(deliveries.id, rangeDeliveryIds))
    : [];
  const rangePlayers = [...new Set(rangeDeliveryRows.flatMap(row => [row.batterId, row.bowlerId]))];
  const rangePlayerRows = rangePlayers.length
    ? await db.select({ id: players.id, name: players.fullName }).from(players).where(inArray(players.id, rangePlayers))
    : [];
  const rangePlayerNames = new Map(rangePlayerRows.map(row => [row.id, row.name]));
  const rangeById = new Map(rangeDeliveryRows.map(row => [row.id, row]));
  const rangeWickets = new Set(allWickets.map(row => row.deliveryId));
  const rangeDeliveries = rangeEvents.flatMap(row => {
    const delivery = rangeById.get(row.deliveryId);
    return delivery ? [{
      sequence: Number(row.sequence), over: delivery.overNumber, deliveryNumber: delivery.deliveryNumber,
      batter: rangePlayerNames.get(delivery.batterId) ?? null, bowler: rangePlayerNames.get(delivery.bowlerId) ?? null,
      batterRuns: delivery.runsBatter, totalRuns: delivery.totalRuns,
      extras: delivery.wides + delivery.noBalls + delivery.byes + delivery.legByes + delivery.penaltyRuns,
      legal: delivery.isLegal, wicket: rangeWickets.has(delivery.id),
    }] : [];
  });
  const batterDeliveries = allInningsDeliveries.filter(row => row.batterId === d.batterId);
  const bowlerDeliveries = allInningsDeliveries.filter(row => row.bowlerId === d.bowlerId);
  const batRuns = batterDeliveries.reduce((sum, row) => sum + row.runsBatter, 0);
  const batBalls = batterDeliveries.filter(row => row.isLegal || row.noBalls > 0).length;
  const batFours = batterDeliveries.filter(row => row.runsBatter === 4).length;
  const batSixes = batterDeliveries.filter(row => row.runsBatter === 6).length;
  const bowlRuns = bowlerDeliveries.reduce((sum, row) => sum + row.bowlerConcededRuns, 0);
  const bowlBalls = bowlerDeliveries.filter(row => row.isLegal).length;
  const creditedDeliveryIds = new Set(allWickets.filter(row => row.bowlerCredited).map(row => row.deliveryId));
  const bowlWickets = bowlerDeliveries.filter(row => creditedDeliveryIds.has(row.id)).length;
  const wicketDeliveryIds = new Set(allWickets.map(row => row.deliveryId));
  const lastWicketOrder = allInningsDeliveries.reduce((last, row) => wicketDeliveryIds.has(row.id) ? row.deliveryOrder : last, 0);
  const partnershipDeliveries = allInningsDeliveries.filter(row => row.deliveryOrder > lastWicketOrder);
  const partnershipRuns = partnershipDeliveries.reduce((sum, row) => sum + row.totalRuns, 0);
  const inn = rows.inningsRow;
  const runsRequired = inn.targetRuns === null ? null : Math.max(0, inn.targetRuns - inn.totalRuns);
  const maxBalls = getFormatConfig(rows.match.matchFormat)?.maxBalls ?? null;
  const phase = inn.inningsStatus !== 'in_progress' ? inn.inningsStatus
    : maxBalls === null ? 'middle'
      : inn.legalBalls < maxBalls / 3 ? 'early'
        : inn.legalBalls < maxBalls * 2 / 3 ? 'middle' : 'final';
  const ballsRemaining = inn.targetRuns === null || maxBalls === null ? null : Math.max(0, maxBalls - inn.legalBalls);
  const wicket = wicketRows[0];
  return {
    match: { id: rows.match.publicId, name: rows.match.matchName, format: rows.match.matchFormat, status: rows.match.matchStatus, cycleNumber: cycle[0]?.cycleNumber ?? 0 },
    event: { deliveryId: d.id, sequence, over: d.overNumber, deliveryNumber: d.deliveryNumber, legalBallInOver: d.legalBallInOver,
      batter: batterName, nonStriker: nonStrikerName, bowler: bowlerName, batterRuns: d.runsBatter, totalRuns: d.totalRuns,
      extras: { wides: d.wides, noBalls: d.noBalls, byes: d.byes, legByes: d.legByes, penaltyRuns: d.penaltyRuns }, legal: d.isLegal,
      wicket: wicket ? { dismissalType: wicket.type, dismissedPlayer: wicket.playerName ?? null, bowlerCredited: wicket.bowlerCredited } : null },
    innings: { number: inn.inningsNumber, status: inn.inningsStatus, phase, score: inn.totalRuns, wickets: inn.totalWickets, legalBalls: inn.legalBalls,
      overs: overs(inn.legalBalls), runRate: rate(inn.totalRuns, inn.legalBalls), target: inn.targetRuns, runsRequired,
      ballsRemaining: inn.targetRuns === null ? null : ballsRemaining,
      requiredRunRate: runsRequired === null || ballsRemaining === null || ballsRemaining === 0 ? null : Math.round(runsRequired * 6 / ballsRemaining * 100) / 100 },
    batter: { runs: batRuns, balls: batBalls, fours: batFours, sixes: batSixes, strikeRate: batBalls ? Math.round(batRuns * 10000 / batBalls) / 100 : null },
    bowler: { wickets: bowlWickets, runsConceded: bowlRuns, legalBalls: bowlBalls, economy: rate(bowlRuns, bowlBalls) },
    partnership: { runs: partnershipRuns, deliveries: partnershipDeliveries.length, startAfterDelivery: lastWicketOrder },
    recent: recentRows.map(row => ({ over: row.overNumber, deliveryNumber: row.deliveryNumber, totalRuns: row.totalRuns, batterRuns: row.runsBatter,
      wicket: allWickets.some(w => w.deliveryId === row.id), extras: row.wides + row.noBalls + row.byes + row.legByes + row.penaltyRuns })),
    batch: {
      startSequence: batchStartSequence,
      endSequence: batchEndSequence,
      deliveryCount: rangeEvents.length,
      trigger,
      deliveries: rangeDeliveries.slice(-12),
    },
    previousCommentary: previousCommentary.reverse(),
  };
}
