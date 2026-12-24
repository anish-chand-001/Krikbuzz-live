import { and, asc, eq, gt, or } from 'drizzle-orm';
import type { DbClient } from '../index';
import { matchEvents, matches } from '../schema';

export const DEFAULT_REPLAY_LIMIT = 200;
export const MAX_REPLAY_LIMIT = 500;

export class ReplayCursorError extends Error {
  constructor(
    public readonly code: 'INVALID_CURSOR' | 'MATCH_NOT_FOUND',
    message: string
  ) {
    super(message);
    this.name = 'ReplayCursorError';
  }
}

/**
 * Parse and validate `since` cursor strictly:
 * - undefined/empty defaults to 0 (replay from sequence 1).
 * - Negative, non-integer, non-numeric, or > latestSequence throws INVALID_CURSOR.
 */
export function parseAndValidateCursor(
  rawSince: string | number | undefined | null,
  latestSequence: number
): number {
  if (rawSince === undefined || rawSince === null || rawSince === '') {
    return 0;
  }

  let parsed: number;
  if (typeof rawSince === 'string') {
    if (!/^\d+$/.test(rawSince.trim())) {
      throw new ReplayCursorError('INVALID_CURSOR', 'Cursor must be a non-negative integer');
    }
    parsed = Number(rawSince.trim());
  } else {
    parsed = rawSince;
  }

  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new ReplayCursorError('INVALID_CURSOR', 'Cursor must be a non-negative safe integer');
  }

  if (parsed > latestSequence) {
    throw new ReplayCursorError(
      'INVALID_CURSOR',
      `Cursor ${parsed} is ahead of latest committed sequence ${latestSequence}`
    );
  }

  return parsed;
}

export function clampReplayLimit(rawLimit?: string | number | null): number {
  if (rawLimit === undefined || rawLimit === null || rawLimit === '') {
    return DEFAULT_REPLAY_LIMIT;
  }
  const n = typeof rawLimit === 'string' ? Number(rawLimit) : rawLimit;
  if (!Number.isInteger(n) || n < 1) {
    return DEFAULT_REPLAY_LIMIT;
  }
  return Math.min(n, MAX_REPLAY_LIMIT);
}

export interface ReplayResult {
  matchId: string;
  publicId: string;
  latestSequence: number;
  since: number;
  nextCursor: number;
  hasMore: boolean;
  events: Array<{
    id: string;
    cycleId: string;
    sequence: number;
    eventType: string;
    payload: Record<string, unknown>;
    createdAt: string;
  }>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bounded, ascending, match-scoped replay query from authoritative `match_events`.
 * Never relies on Redis; accepts either publicId (e.g. 'demo') or UUID `matches.id`.
 */
export async function replayMatchEvents(
  client: DbClient,
  params: {
    matchIdentifier: string;
    since?: string | number | null;
    limit?: string | number | null;
    eventType?: 'delivery.recorded';
  }
): Promise<ReplayResult> {
  const matchFilter = UUID_REGEX.test(params.matchIdentifier)
    ? or(eq(matches.id, params.matchIdentifier), eq(matches.publicId, params.matchIdentifier))
    : eq(matches.publicId, params.matchIdentifier);

  const [foundMatch] = await client
    .select({
      id: matches.id,
      publicId: matches.publicId,
      lastEventSequence: matches.lastEventSequence,
    })
    .from(matches)
    .where(matchFilter)
    .limit(1);

  if (!foundMatch) {
    throw new ReplayCursorError('MATCH_NOT_FOUND', `Match ${params.matchIdentifier} not found`);
  }

  const latestSequence = Number(foundMatch.lastEventSequence);
  const since = parseAndValidateCursor(params.since, latestSequence);
  const limit = clampReplayLimit(params.limit);

  if (since === latestSequence) {
    return {
      matchId: foundMatch.id,
      publicId: foundMatch.publicId,
      latestSequence,
      since,
      nextCursor: since,
      hasMore: false,
      events: [],
    };
  }

  const whereClause = params.eventType
    ? and(
        eq(matchEvents.matchId, foundMatch.id),
        eq(matchEvents.eventType, params.eventType),
        gt(matchEvents.sequence, since)
      )
    : and(eq(matchEvents.matchId, foundMatch.id), gt(matchEvents.sequence, since));

  const rows = await client
    .select({
      id: matchEvents.id,
      cycleId: matchEvents.cycleId,
      sequence: matchEvents.sequence,
      eventType: matchEvents.eventType,
      payload: matchEvents.payload,
      createdAt: matchEvents.createdAt,
    })
    .from(matchEvents)
    .where(whereClause)
    .orderBy(asc(matchEvents.sequence))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const lastEvent = page[page.length - 1];

  return {
    matchId: foundMatch.id,
    publicId: foundMatch.publicId,
    latestSequence,
    since,
    nextCursor: lastEvent ? Number(lastEvent.sequence) : since,
    hasMore,
    events: page.map(r => ({
      id: r.id,
      cycleId: r.cycleId,
      sequence: Number(r.sequence),
      eventType: r.eventType,
      payload: r.payload,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
