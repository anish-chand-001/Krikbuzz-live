import { and, eq, sql } from 'drizzle-orm';
import { withTransaction, type DbTx } from '../index';
import { matchEvents, outboxEvents } from '../schema';

export interface ClaimedOutboxRecord {
  outboxId: string;
  eventId: string;
  matchId: string;
  cycleId: string;
  sequence: number;
  eventType: string;
  payload: Record<string, unknown>;
  attemptCount: number;
  maxAttempts: number;
}

/**
 * Exponential backoff with bounded jitter for outbox & background worker retries.
 */
export function computeBackoffMs(
  attemptCount: number,
  options?: { baseMs?: number; maxMs?: number; jitterRatio?: number; random?: () => number }
): number {
  const baseMs = options?.baseMs ?? 500;
  const maxMs = options?.maxMs ?? 30_000;
  const jitterRatio = options?.jitterRatio ?? 0.25;
  const random = options?.random ?? Math.random;

  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptCount - 1)));
  const jitter = (random() * 2 - 1) * jitterRatio * exp;
  return Math.max(baseMs, Math.round(exp + jitter));
}

/**
 * Atomically claim pending or expired-lease outbox rows in a short transaction
 * using PostgreSQL FOR UPDATE SKIP LOCKED. Joins canonical `match_events` so no
 * payload is duplicated in `outbox_events`.
 */
export async function claimOutboxBatch(
  workerId: string,
  batchSize: number = 50,
  leaseSeconds: number = 15,
  txRunner: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T> = withTransaction
): Promise<ClaimedOutboxRecord[]> {
  const boundedBatch = Math.min(Math.max(1, batchSize), 200);
  const boundedLease = Math.min(Math.max(5, leaseSeconds), 120);

  return txRunner(async tx => {
    const result = await tx.execute(sql`
      WITH claimed AS (
        SELECT id
        FROM outbox_events
        WHERE (
          processing_status = 'pending'
          AND available_at <= now()
        ) OR (
          processing_status = 'processing'
          AND lease_expires_at < now()
        )
        ORDER BY available_at ASC, created_at ASC
        LIMIT ${boundedBatch}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE outbox_events o
      SET
        processing_status = 'processing',
        attempt_count = o.attempt_count + 1,
        locked_at = now(),
        lease_owner = ${workerId},
        lease_expires_at = now() + (${boundedLease}::text || ' seconds')::interval
      FROM claimed c, match_events e
      WHERE o.id = c.id
        AND e.id = o.event_id
      RETURNING
        o.id AS "outboxId",
        o.event_id AS "eventId",
        e.match_id AS "matchId",
        e.cycle_id AS "cycleId",
        e.sequence AS "sequence",
        e.event_type AS "eventType",
        e.payload AS "payload",
        o.attempt_count AS "attemptCount",
        o.max_attempts AS "maxAttempts"
    `);

    return (result.rows as unknown as ClaimedOutboxRecord[]).map(r => ({
      ...r,
      sequence: Number(r.sequence),
      attemptCount: Number(r.attemptCount),
      maxAttempts: Number(r.maxAttempts),
    }));
  });
}

/**
 * Mark a claimed outbox row published ONLY if this worker still owns the lease.
 */
export async function markOutboxPublished(
  tx: DbTx,
  outboxId: string,
  workerId: string
): Promise<boolean> {
  const updated = await tx
    .update(outboxEvents)
    .set({
      processingStatus: 'published',
      publishedAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: null,
    })
    .where(and(eq(outboxEvents.id, outboxId), eq(outboxEvents.leaseOwner, workerId)))
    .returning({ id: outboxEvents.id });
  return updated.length > 0;
}

/**
 * Record a failed publish attempt; schedule exponential backoff retry or dead-letter.
 */
export async function markOutboxFailed(
  tx: DbTx,
  params: {
    outboxId: string;
    workerId: string;
    attemptCount: number;
    maxAttempts: number;
    errorMessage: string;
  }
): Promise<'pending' | 'dead_letter' | 'lease_lost'> {
  const isExhausted = params.attemptCount >= params.maxAttempts;
  const nextAttemptAt = new Date(Date.now() + computeBackoffMs(params.attemptCount));
  const sanitizedError = params.errorMessage.slice(0, 500);

  const updated = await tx
    .update(outboxEvents)
    .set({
      processingStatus: isExhausted ? 'dead_letter' : 'pending',
      availableAt: nextAttemptAt,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: sanitizedError,
    })
    .where(and(eq(outboxEvents.id, params.outboxId), eq(outboxEvents.leaseOwner, params.workerId)))
    .returning({ id: outboxEvents.id });

  if (updated.length === 0) return 'lease_lost';
  return isExhausted ? 'dead_letter' : 'pending';
}

/**
 * Process one outbox batch strictly with claim -> publish (outside TX) -> ack/retry.
 * Guarantees at-least-once delivery; consumers MUST deduplicate by (matchId, sequence).
 */
export async function runOutboxDispatchCycle(deps: {
  workerId: string;
  batchSize?: number;
  claim: (workerId: string, batchSize: number) => Promise<ClaimedOutboxRecord[]>;
  publish: (record: ClaimedOutboxRecord) => Promise<void>;
  onPublished: (outboxId: string, workerId: string) => Promise<boolean>;
  onFailed: (params: {
    outboxId: string;
    workerId: string;
    attemptCount: number;
    maxAttempts: number;
    errorMessage: string;
  }) => Promise<'pending' | 'dead_letter' | 'lease_lost'>;
}): Promise<{ claimed: number; published: number; retried: number; deadLettered: number }> {
  const records = await deps.claim(deps.workerId, deps.batchSize ?? 50);
  let published = 0;
  let retried = 0;
  let deadLettered = 0;

  for (const record of records) {
    try {
      await deps.publish(record);
      await deps.onPublished(record.outboxId, deps.workerId);
      published++;
    } catch (err) {
      const outcome = await deps.onFailed({
        outboxId: record.outboxId,
        workerId: deps.workerId,
        attemptCount: record.attemptCount,
        maxAttempts: record.maxAttempts,
        errorMessage: err instanceof Error ? err.message : 'publish_failed',
      });
      if (outcome === 'dead_letter') deadLettered++;
      else if (outcome === 'pending') retried++;
    }
  }

  return { claimed: records.length, published, retried, deadLettered };
}
