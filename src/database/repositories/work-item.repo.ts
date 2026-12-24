import { and, eq, sql } from 'drizzle-orm';
import { withTransaction, type DbTx } from '../index';
import { workItems } from '../schema';
import { computeBackoffMs } from './outbox.repo';

export interface ClaimedWorkItem {
  id: string;
  jobType: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
  attemptCount: number;
  maxAttempts: number;
  ownershipGeneration: number;
}

/**
 * Claim pending or expired-lease background work items using FOR UPDATE SKIP LOCKED
 * and increment `ownership_generation` as a fencing token.
 */
export async function claimWorkItems(
  workerId: string,
  options?: { jobTypes?: string[]; dedupeKey?: string; batchSize?: number; leaseSeconds?: number },
  txRunner: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T> = withTransaction
): Promise<ClaimedWorkItem[]> {
  const boundedBatch = Math.min(Math.max(1, options?.batchSize ?? 20), 100);
  const boundedLease = Math.min(Math.max(5, options?.leaseSeconds ?? 30), 300);

  return txRunner(async tx => {
    const typeFilter =
      options?.jobTypes && options.jobTypes.length > 0
        ? sql`AND job_type IN (${sql.join(
            options.jobTypes.map(t => sql`${t}`),
            sql`, `
          )})`
        : sql``;
    const dedupeFilter = options?.dedupeKey ? sql`AND dedupe_key = ${options.dedupeKey}` : sql``;

    const result = await tx.execute(sql`
      WITH claimed AS (
        SELECT id
        FROM work_items
        WHERE (
          (status = 'pending' AND available_at <= now())
          OR (status = 'leased' AND lease_expires_at < now())
        )
        ${typeFilter}
        ${dedupeFilter}
        ORDER BY priority ASC, available_at ASC
        LIMIT ${boundedBatch}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE work_items w
      SET
        status = 'leased',
        attempt_count = w.attempt_count + 1,
        ownership_generation = w.ownership_generation + 1,
        locked_at = now(),
        lease_owner = ${workerId},
        lease_expires_at = now() + (${boundedLease}::text || ' seconds')::interval,
        updated_at = now()
      FROM claimed c
      WHERE w.id = c.id
      RETURNING
        w.id,
        w.job_type AS "jobType",
        w.dedupe_key AS "dedupeKey",
        w.payload,
        w.attempt_count AS "attemptCount",
        w.max_attempts AS "maxAttempts",
        w.ownership_generation AS "ownershipGeneration"
    `);

    return (result.rows as unknown as ClaimedWorkItem[]).map(r => ({
      ...r,
      attemptCount: Number(r.attemptCount),
      maxAttempts: Number(r.maxAttempts),
      ownershipGeneration: Number(r.ownershipGeneration),
    }));
  });
}

/**
 * Mark work item completed ONLY if `ownership_generation` still matches (fencing check).
 */
export async function completeWorkItem(
  tx: DbTx,
  id: string,
  ownershipGeneration: number
): Promise<boolean> {
  const updated = await tx
    .update(workItems)
    .set({
      status: 'completed',
      completedAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: null,
      updatedAt: new Date(),
    })
    .where(and(eq(workItems.id, id), eq(workItems.ownershipGeneration, ownershipGeneration)))
    .returning({ id: workItems.id });

  return updated.length > 0;
}

/**
 * Reschedule a failed work item with exponential backoff + jitter, or mark dead_letter.
 */
export async function failWorkItem(
  tx: DbTx,
  params: {
    id: string;
    ownershipGeneration: number;
    attemptCount: number;
    maxAttempts: number;
    errorMessage: string;
  }
): Promise<'pending' | 'dead_letter' | 'lease_lost'> {
  const exhausted = params.attemptCount >= params.maxAttempts;
  const nextAttemptAt = new Date(
    Date.now() + computeBackoffMs(params.attemptCount, { baseMs: 1000, maxMs: 60_000 })
  );

  const updated = await tx
    .update(workItems)
    .set({
      status: exhausted ? 'dead_letter' : 'pending',
      availableAt: nextAttemptAt,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: params.errorMessage.slice(0, 500),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(workItems.id, params.id),
        eq(workItems.ownershipGeneration, params.ownershipGeneration)
      )
    )
    .returning({ id: workItems.id });

  if (updated.length === 0) return 'lease_lost';
  return exhausted ? 'dead_letter' : 'pending';
}
