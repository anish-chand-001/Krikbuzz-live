import { and, desc, eq, gt, or, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { db } from '@/database';
import { aiCommentary, matchEvents, matches, workItems } from '@/database/schema';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Public, read-only persisted commentary history; it never triggers AI generation. */
export async function GET(request: NextRequest, context: { params: { id: string } }) {
  try {
    const identifier = context.params.id;
    const identity = uuidPattern.test(identifier)
      ? or(eq(matches.id, identifier), eq(matches.publicId, identifier))
      : eq(matches.publicId, identifier);
    const [match] = await db.select({ id: matches.id, publicId: matches.publicId, lastSequence: matches.lastEventSequence })
      .from(matches).where(identity).limit(1);
    if (!match) return NextResponse.json({ error: { code: 'MATCH_NOT_FOUND', message: 'Match not found' } }, { status: 404 });

    const rawSince = request.nextUrl.searchParams.get('since');
    const latestSequence = Number(match.lastSequence);
    let since: number | null = null;
    if (rawSince !== null) {
      if (!/^\d+$/.test(rawSince.trim())) {
        return NextResponse.json({ error: { code: 'INVALID_CURSOR', message: 'Cursor must be a non-negative integer' } }, { status: 400 });
      }
      since = Number(rawSince);
      if (!Number.isSafeInteger(since) || since > latestSequence) {
        return NextResponse.json({ error: { code: 'INVALID_CURSOR', message: 'Cursor is ahead of the latest match event' } }, { status: 400 });
      }
    }
    const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? 20);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;
    const filters = [eq(matchEvents.matchId, match.id), eq(matchEvents.eventType, 'commentary.created')];
    if (since !== null) filters.push(gt(matchEvents.sequence, since));

    const selected = await db.select({ event: matchEvents, commentary: aiCommentary })
      .from(matchEvents).innerJoin(aiCommentary, eq(aiCommentary.id, matchEvents.aggregateId))
      .where(and(...filters))
      .orderBy(since === null ? desc(matchEvents.sequence) : matchEvents.sequence).limit(limit + 1);
    const hasMore = selected.length > limit;
    const page = (hasMore ? selected.slice(0, limit) : selected);
    if (since === null) page.reverse();
    const [activeBatch] = await db.select({ id: workItems.id }).from(workItems)
      .where(and(
        eq(workItems.jobType, 'ai_commentary_batch'),
        or(eq(workItems.status, 'pending'), eq(workItems.status, 'leased')),
        sql`${workItems.payload}->>'matchId' = ${match.id}`
      )).limit(1);
    const [failedBatch] = await db.select({ id: workItems.id }).from(workItems)
      .where(and(
        eq(workItems.jobType, 'ai_commentary_batch'),
        eq(workItems.status, 'dead_letter'),
        sql`${workItems.payload}->>'matchId' = ${match.id}`
      )).orderBy(desc(workItems.updatedAt)).limit(1);

    return NextResponse.json({
      commentary: page.map(({ event, commentary }) => ({
        id: commentary.id,
        eventSequence: Number(event.sequence),
        deliveryId: commentary.deliveryId,
        batchStartSequence: commentary.batchStartSequence,
        batchEndSequence: commentary.batchEndSequence,
        deliveryCount: Number(event.payload.deliveryCount ?? 1),
        over: Number(event.payload.over ?? 0),
        trigger: String(event.payload.trigger ?? 'normal'),
        headline: commentary.headline,
        text: commentary.commentaryText,
        category: commentary.category,
        tone: commentary.tone,
        language: commentary.language,
        createdAt: commentary.createdAt.toISOString(),
      })),
      lastSeq: page.length ? Number(page[page.length - 1].event.sequence) : since ?? 0,
      latestSequence,
      hasMore,
      analyzing: Boolean(activeBatch),
      temporarilyUnavailable: Boolean(failedBatch),
    }, { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch {
    return NextResponse.json({ error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Unable to retrieve commentary history' } }, { status: 503 });
  }
}
