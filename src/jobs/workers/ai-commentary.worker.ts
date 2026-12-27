import os from 'node:os';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { withTransaction, type DbTx, closePool } from '@/database';
import { aiCommentary, aiUsageRecords, commentaryBatchCursors, deliveries, deliveryWickets, innings, matchEvents, matches, outboxEvents, workItems } from '@/database/schema';
import { claimWorkItems, completeWorkItem, failWorkItem, type ClaimedWorkItem } from '@/database/repositories/work-item.repo';
import { AiExecutor } from '@/ai/core/ai.executor';
import { AiExecutionError } from '@/ai/core/ai.errors';
import { GnaniProvider } from '@/ai/providers/gnani-provider';
import { buildCommentaryMatchContext } from '@/ai/context/match-context.service';
import { COMMENTARY_PROMPT_VERSION } from '@/ai/agents/commentary/prompts';
import { generateGroundedCommentary } from '@/ai/agents/commentary/agent';
import { detectCommentaryTrigger, planCommentaryBatches, type CommentaryTrigger } from '@/ai/agents/commentary/batching';
import { scanCommentaryLifecycleTransitions } from './commentary-lifecycle-poll';
import { getFormatConfig } from '@/cricket/domain/FormatConfig';
import { incCounter, recordTiming } from '@/lib/observability/metrics';
import { logger } from '@/lib/logger';
import {
  checkAutomatedAiExecutionAllowed,
  runWithAiConcurrencyPermit,
} from '@/server/ai/ai-execution-gate';

const provider = new GnaniProvider();
const executor = new AiExecutor({ provider, timeoutMs: 5_500, maxConcurrent: 4 });
type TxRunner = <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;

export interface AiCommentaryWorkerOptions {
  workerId: string;
  pollIntervalMs?: number;
  txRunner?: TxRunner;
  buildContext?: typeof buildCommentaryMatchContext;
  execute?: typeof executor.execute;
  batchSize?: number;
}

function payloadString(item: ClaimedWorkItem, key: string): string {
  const value = item.payload[key];
  if (typeof value !== 'string' || value.length === 0) throw new Error(`invalid_${key}`);
  return value;
}

/** Async commentary consumer of the existing PostgreSQL work_items queue. */
export class AiCommentaryWorker {
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<unknown> | null = null;
  private readonly txRunner: TxRunner;
  private readonly buildContext: typeof buildCommentaryMatchContext;
  private readonly execute: typeof executor.execute;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;

  constructor(private readonly options: AiCommentaryWorkerOptions) {
    this.txRunner = options.txRunner ?? withTransaction;
    this.buildContext = options.buildContext ?? buildCommentaryMatchContext;
    this.execute = options.execute ?? executor.execute.bind(executor);
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    const configuredSize = options.batchSize ?? Number(process.env.AI_COMMENTARY_BATCH_SIZE ?? 4);
    this.batchSize = Number.isInteger(configuredSize) ? Math.min(12, Math.max(1, configuredSize)) : 4;
  }

  private async evaluateDelivery(item: ClaimedWorkItem): Promise<'completed' | 'duplicate' | 'lease_lost'> {
    const deliveryId = payloadString(item, 'deliveryId');
    const [committedDelivery] = await this.txRunner(tx => tx.select().from(deliveries)
      .where(eq(deliveries.id, deliveryId)).limit(1));
    if (!committedDelivery) throw new Error('committed_delivery_not_found');

    const result = await this.txRunner(async tx => {
      // Initializing from the last old single-delivery commentary row keeps an upgrade from replaying history.
      await tx.execute(sql`
        INSERT INTO commentary_batch_cursors (innings_id, match_id, cycle_id, processed_through_sequence)
        SELECT ${committedDelivery.inningsId}, ${committedDelivery.matchId}, ${committedDelivery.cycleId},
          COALESCE(MAX(c.batch_end_sequence), 0)
        FROM ai_commentary c
        WHERE c.innings_id = ${committedDelivery.inningsId}
        ON CONFLICT (innings_id) DO NOTHING
      `);
      const [cursor] = await tx.select().from(commentaryBatchCursors)
        .where(eq(commentaryBatchCursors.inningsId, committedDelivery.inningsId)).for('update');
      if (!cursor) throw new Error('commentary_cursor_missing');

      const rows = await tx.select({
        sequence: matchEvents.sequence,
        delivery: deliveries,
        bowlerCredited: deliveryWickets.bowlerCredited,
      }).from(matchEvents)
        .innerJoin(deliveries, eq(matchEvents.aggregateId, deliveries.id))
        .leftJoin(deliveryWickets, eq(deliveryWickets.deliveryId, deliveries.id))
        .where(and(
          eq(matchEvents.matchId, committedDelivery.matchId),
          eq(matchEvents.eventType, 'delivery.recorded'),
          eq(deliveries.inningsId, committedDelivery.inningsId)
        ))
        .orderBy(asc(matchEvents.sequence));
      const facts = rows.map(row => ({
        sequence: Number(row.sequence),
        deliveryOrder: row.delivery.deliveryOrder,
        batterId: row.delivery.batterId,
        bowlerId: row.delivery.bowlerId,
        runsBatter: row.delivery.runsBatter,
        totalRuns: row.delivery.totalRuns,
        isLegal: row.delivery.isLegal,
        overNumber: row.delivery.overNumber,
        wicket: row.bowlerCredited === null ? null : { bowlerCredited: row.bowlerCredited },
      }));
      const pending = facts.filter(fact => fact.sequence > cursor.processedThroughSequence);
      if (pending.length === 0) {
        const completed = await completeWorkItem(tx, item.id, item.ownershipGeneration);
        return completed ? { completed: true, generated: 0, lastSequence: cursor.processedThroughSequence } : null;
      }

      const [inningsRow] = await tx.select().from(innings).where(eq(innings.id, committedDelivery.inningsId)).limit(1);
      const [matchRow] = await tx.select().from(matches).where(eq(matches.id, committedDelivery.matchId)).limit(1);
      if (!inningsRow || !matchRow) throw new Error('commentary_match_state_missing');
      const state = {
        format: matchRow.matchFormat,
        matchStatus: matchRow.matchStatus,
        inningsStatus: inningsRow.inningsStatus,
        targetRuns: inningsRow.targetRuns,
        maxBalls: getFormatConfig(matchRow.matchFormat)?.maxBalls ?? null,
      };
      const triggerBySequence = new Map<number, CommentaryTrigger | null>();
      rows.forEach((_, index) => {
        const fact = facts[index];
        if (fact.sequence > cursor.processedThroughSequence) {
          triggerBySequence.set(fact.sequence, detectCommentaryTrigger(facts, index, state));
        }
      });
      const plans = planCommentaryBatches(pending.map(fact => ({ sequence: fact.sequence, trigger: triggerBySequence.get(fact.sequence) ?? null })), this.batchSize);
      for (const plan of plans) {
        const anchorDelivery = rows.find(row => Number(row.sequence) === plan.endSequence)?.delivery;
        if (!anchorDelivery) throw new Error('commentary_batch_anchor_missing');
        await tx.insert(workItems).values({
          jobType: 'ai_commentary_batch',
          dedupeKey: `ai_commentary:${committedDelivery.matchId}:${committedDelivery.inningsId}:${plan.startSequence}-${plan.endSequence}:v1`,
          payload: {
            matchId: committedDelivery.matchId,
            cycleId: committedDelivery.cycleId,
            inningsId: committedDelivery.inningsId,
            deliveryId: anchorDelivery.id,
            startSequence: plan.startSequence,
            endSequence: plan.endSequence,
            deliveryCount: plan.deliveryCount,
            trigger: plan.trigger,
          },
          priority: plan.trigger === 'normal' ? 50 : 10,
          maxAttempts: 5,
        }).onConflictDoNothing();
      }
      const processedThroughSequence = plans.at(-1)?.endSequence ?? cursor.processedThroughSequence;
      if (processedThroughSequence > cursor.processedThroughSequence) {
        await tx.update(commentaryBatchCursors).set({ processedThroughSequence, updatedAt: new Date() })
          .where(eq(commentaryBatchCursors.inningsId, committedDelivery.inningsId));
      }
      const completed = await completeWorkItem(tx, item.id, item.ownershipGeneration);
      return completed ? { completed: true, generated: plans.length, lastSequence: processedThroughSequence } : null;
    });
    if (!result) return 'lease_lost';
    incCounter(result.generated ? 'ai.commentary.batches.queued' : 'ai.commentary.batches.waiting');
    return result.generated === 0 ? 'duplicate' : 'completed';
  }

  private async evaluateTransition(item: ClaimedWorkItem): Promise<'completed' | 'duplicate' | 'lease_lost'> {
    const matchId = payloadString(item, 'matchId');
    const cycleId = payloadString(item, 'cycleId');
    const inningsId = payloadString(item, 'inningsId');
    const deliveryId = payloadString(item, 'deliveryId');
    const anchorSequence = Number(item.payload.anchorSequence);
    const endSequence = Number(item.payload.sequence);
    const trigger = String(item.payload.trigger) as CommentaryTrigger;
    if (!Number.isInteger(anchorSequence) || !Number.isInteger(endSequence) || endSequence <= anchorSequence) {
      throw new Error('invalid_commentary_transition');
    }

    const result = await this.txRunner(async tx => {
      await tx.execute(sql`
        INSERT INTO commentary_batch_cursors (innings_id, match_id, cycle_id, processed_through_sequence)
        SELECT ${inningsId}, ${matchId}, ${cycleId}, COALESCE(MAX(c.batch_end_sequence), 0)
        FROM ai_commentary c WHERE c.innings_id = ${inningsId}
        ON CONFLICT (innings_id) DO NOTHING
      `);
      const [cursor] = await tx.select().from(commentaryBatchCursors)
        .where(eq(commentaryBatchCursors.inningsId, inningsId)).for('update');
      if (!cursor) throw new Error('commentary_cursor_missing');
      if (cursor.processedThroughSequence >= endSequence) {
        const completed = await completeWorkItem(tx, item.id, item.ownershipGeneration);
        return completed ? { generated: false } : null;
      }

      const pending = await tx.select({ sequence: matchEvents.sequence })
        .from(matchEvents).innerJoin(deliveries, eq(matchEvents.aggregateId, deliveries.id))
        .where(and(
          eq(matchEvents.matchId, matchId), eq(matchEvents.eventType, 'delivery.recorded'),
          eq(deliveries.inningsId, inningsId), sql`${matchEvents.sequence} <= ${anchorSequence}`,
          sql`${matchEvents.sequence} > ${cursor.processedThroughSequence}`
        )).orderBy(asc(matchEvents.sequence));
      const startSequence = pending.length ? Number(pending[0].sequence) : anchorSequence;
      const deliveryCount = pending.length || 1;
      await tx.insert(workItems).values({
        jobType: 'ai_commentary_batch',
        dedupeKey: `ai_commentary:${matchId}:${inningsId}:${startSequence}-${endSequence}:v1`,
        payload: { matchId, cycleId, inningsId, deliveryId, anchorSequence, startSequence, endSequence, deliveryCount, trigger },
        priority: 5,
        maxAttempts: 5,
      }).onConflictDoNothing();
      await tx.update(commentaryBatchCursors).set({ processedThroughSequence: endSequence, updatedAt: new Date() })
        .where(eq(commentaryBatchCursors.inningsId, inningsId));
      const completed = await completeWorkItem(tx, item.id, item.ownershipGeneration);
      return completed ? { generated: true } : null;
    });
    if (!result) return 'lease_lost';
    incCounter(result.generated ? 'ai.commentary.transitions.queued' : 'ai.commentary.transitions.duplicate');
    return result.generated ? 'completed' : 'duplicate';
  }

  private async generateBatch(item: ClaimedWorkItem): Promise<'completed' | 'duplicate' | 'failed' | 'lease_lost'> {
    const matchId = payloadString(item, 'matchId');
    const cycleId = payloadString(item, 'cycleId');
    const inningsId = payloadString(item, 'inningsId');
    const deliveryId = payloadString(item, 'deliveryId');
    const startSequence = Number(item.payload.startSequence);
    const endSequence = Number(item.payload.endSequence);
    const anchorSequence = Number(item.payload.anchorSequence ?? endSequence);
    const deliveryCount = Number(item.payload.deliveryCount);
    const triggerValue = String(item.payload.trigger ?? 'normal') as CommentaryTrigger;
    const triggers: CommentaryTrigger[] = ['normal', 'wicket', 'hat_trick', 'hat_trick_opportunity', 'six_streak', 'boundary_streak', 'batter_milestone', 'bowler_milestone', 'innings_complete', 'super_over_transition', 'final_over_pressure', 'required_rate_shift', 'match_complete'];
    if (!Number.isInteger(startSequence) || !Number.isInteger(endSequence) || endSequence < startSequence ||
        !Number.isInteger(anchorSequence) || anchorSequence < startSequence || anchorSequence > endSequence || !triggers.includes(triggerValue)) {
      throw new Error('invalid_commentary_batch');
    }
    const requestId = `commentary:${matchId}:${inningsId}:${startSequence}-${endSequence}:v1`;
    const existing = await this.txRunner(tx => tx.select({ id: aiCommentary.id }).from(aiCommentary)
      .where(and(eq(aiCommentary.inningsId, inningsId), eq(aiCommentary.batchStartSequence, startSequence), eq(aiCommentary.batchEndSequence, endSequence))).limit(1));
    if (existing.length) {
      const completed = await this.txRunner(tx => completeWorkItem(tx, item.id, item.ownershipGeneration));
      return completed ? 'duplicate' : 'lease_lost';
    }

    const start = Date.now();
    try {
      // Centralized AI execution gate: Demo Mode OFF or stale cycle => ZERO Gnani calls
      if (!this.options.execute) {
        const gate = await checkAutomatedAiExecutionAllowed({ matchId, cycleId });
        if (!gate.allowed) {
          const completed = await this.txRunner(tx =>
            completeWorkItem(tx, item.id, item.ownershipGeneration)
          );
          incCounter('ai.commentary.batches.skipped_gate');
          return completed ? 'duplicate' : 'lease_lost';
        }
      }

      const context = await this.buildContext(deliveryId, anchorSequence, startSequence, endSequence, triggerValue);
      if (context.event.deliveryId !== deliveryId || context.event.sequence !== anchorSequence ||
          context.batch.startSequence !== startSequence || context.batch.endSequence !== endSequence ||
          context.batch.deliveryCount !== deliveryCount || context.match.id === '') {
        throw new AiExecutionError('invalid_output', 'Authoritative commentary batch context did not match its sequence range.', false);
      }
      const permitRes = await runWithAiConcurrencyPermit('llm', () =>
        generateGroundedCommentary(context, requestId, this.execute)
      );
      if (!permitRes.executed) {
        throw new AiExecutionError('rate_limited', `AI concurrency limit (${permitRes.reason})`, true);
      }
      const { generation, output } = permitRes.value;
      const persisted = await this.txRunner(async tx => {
        const [lockedMatch] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
        if (!lockedMatch) throw new Error('match_not_found');
        const [duplicate] = await tx.select({ id: aiCommentary.id }).from(aiCommentary)
          .where(and(eq(aiCommentary.inningsId, inningsId), eq(aiCommentary.batchStartSequence, startSequence), eq(aiCommentary.batchEndSequence, endSequence))).limit(1);
        if (duplicate) return completeWorkItem(tx, item.id, item.ownershipGeneration);

        await tx.insert(aiUsageRecords).values({
          matchId, featureType: 'commentary', provider: generation.provider, model: generation.model,
          inputTokens: generation.usage?.promptTokens ?? 0, outputTokens: generation.usage?.completionTokens ?? 0,
          requestStatus: output.skip ? 'skipped' : 'completed', requestCount: 1, latencyMs: generation.latencyMs,
          retryCount: Math.max(0, item.attemptCount - 1), batchStartSequence: startSequence,
          batchEndSequence: endSequence, deliveryCount,
        });
        if (output.skip) {
          const completed = await completeWorkItem(tx, item.id, item.ownershipGeneration);
          if (!completed) throw new Error('lease_lost');
          return true;
        }

        const [commentary] = await tx.insert(aiCommentary).values({
          matchId, cycleId, inningsId, deliveryId, version: 1,
          provider: generation.provider, model: generation.model, commentaryText: output.commentary,
          headline: output.headline, batchStartSequence: startSequence, batchEndSequence: endSequence,
          category: output.category, tone: output.tone, language: output.language,
          promptVersion: COMMENTARY_PROMPT_VERSION, accountLabel: generation.accountLabel,
          generationLatencyMs: generation.latencyMs, inputTokens: generation.usage?.promptTokens,
          outputTokens: generation.usage?.completionTokens, generationStatus: 'completed',
        }).returning({ id: aiCommentary.id, createdAt: aiCommentary.createdAt });
        const [seqRow] = await tx.update(matches).set({ lastEventSequence: sql`${matches.lastEventSequence} + 1`, updatedAt: new Date() })
          .where(eq(matches.id, matchId)).returning({ sequence: matches.lastEventSequence });
        const [event] = await tx.insert(matchEvents).values({
          matchId, cycleId, sequence: seqRow.sequence, eventType: 'commentary.created',
          aggregateType: 'ai_commentary', aggregateId: commentary.id,
          payload: {
            commentaryId: commentary.id, matchId: context.match.id, publicMatchId: context.match.id,
            sequence: seqRow.sequence, deliveryId, deliverySequence: anchorSequence,
            batchStartSequence: startSequence, batchEndSequence: endSequence, deliveryCount, trigger: triggerValue,
            over: context.event.over,
            headline: output.headline, commentary: output.commentary, category: output.category,
            tone: output.tone, language: output.language, timestamp: commentary.createdAt.toISOString(),
          },
        }).returning({ id: matchEvents.id });
        await tx.insert(outboxEvents).values({ eventId: event.id, processingStatus: 'pending' });
        const completed = await completeWorkItem(tx, item.id, item.ownershipGeneration);
        if (!completed) throw new Error('lease_lost');
        return true;
      });
      recordTiming('ai.commentary.generation_ms', Date.now() - start);
      incCounter(output.skip ? 'ai.commentary.batches.skipped' : 'ai.commentary.batches.completed');
      return persisted ? 'completed' : 'duplicate';
    } catch (error) {
      const category = error instanceof AiExecutionError ? error.category : 'worker_error';
      const retryable = !(error instanceof AiExecutionError) || error.retryable;
      incCounter('ai.commentary.batches.failed');
      const failed = await this.txRunner(async tx => {
        const status = await failWorkItem(tx, { id: item.id, ownershipGeneration: item.ownershipGeneration,
          attemptCount: item.attemptCount, maxAttempts: retryable ? item.maxAttempts : item.attemptCount,
          errorMessage: String(category) });
        if (status === 'lease_lost') return status;
        await tx.insert(aiUsageRecords).values({
          matchId, featureType: 'commentary', provider: 'gnani', model: 'evon-v3.5',
          requestStatus: `failed:${category}`, requestCount: 1, retryCount: Math.max(0, item.attemptCount - 1), latencyMs: Date.now() - start,
          batchStartSequence: startSequence, batchEndSequence: endSequence, deliveryCount,
        });
        return status;
      });
      if (failed === 'dead_letter') incCounter('ai.commentary.batches.dead_letter');
      if (failed === 'lease_lost') return 'lease_lost';
      const validationReason = error instanceof AiExecutionError && category === 'invalid_output'
        ? error.message.match(/invalid_output:[a-zA-Z0-9_.,]+/)?.[0] ?? 'grounding_rejected'
        : undefined;
      logger.warn({ matchId, startSequence, endSequence, category, validationReason, attempt: item.attemptCount, retryable }, 'Commentary batch failed');
      return 'failed';
    }
  }

  async processWorkItem(item: ClaimedWorkItem): Promise<'completed' | 'duplicate' | 'failed' | 'lease_lost'> {
    incCounter('ai.commentary.jobs.received');
    try {
      // Old per-delivery AI jobs are retired without provider calls during upgrade.
      if (item.jobType === 'ai_commentary') {
        const completed = await this.txRunner(tx => completeWorkItem(tx, item.id, item.ownershipGeneration));
        incCounter('ai.commentary.legacy_jobs.retired');
        return completed ? 'duplicate' : 'lease_lost';
      }
      if (item.jobType === 'commentary_evaluate') {
        const result = await this.evaluateDelivery(item);
        if (result === 'lease_lost') return result;
        incCounter('ai.commentary.evaluations.completed');
        return result;
      }
      if (item.jobType === 'commentary_evaluate_transition') {
        const result = await this.evaluateTransition(item);
        if (result === 'lease_lost') return result;
        return result;
      }
      return await this.generateBatch(item);
    } catch (error) {
      const category = error instanceof AiExecutionError ? error.category : 'worker_error';
      const retryable = !(error instanceof AiExecutionError) || error.retryable;
      const failed = await this.txRunner(tx => failWorkItem(tx, {
        id: item.id, ownershipGeneration: item.ownershipGeneration, attemptCount: item.attemptCount,
        maxAttempts: retryable ? item.maxAttempts : item.attemptCount, errorMessage: String(category),
      }));
      if (failed === 'dead_letter') incCounter('ai.commentary.jobs.dead_letter');
      logger.warn({ workItemId: item.id, category, retryable, attempt: item.attemptCount }, 'Commentary work item failed');
      return failed === 'lease_lost' ? 'lease_lost' : 'failed';
    }
  }

  async runOnce(): Promise<number> {
    await scanCommentaryLifecycleTransitions(this.txRunner);
    const items = await claimWorkItems(this.options.workerId, { jobTypes: ['commentary_evaluate', 'commentary_evaluate_transition', 'ai_commentary', 'ai_commentary_batch'], batchSize: 4, leaseSeconds: 45 }, this.txRunner);
    for (const item of items) {
      try { await this.processWorkItem(item); }
      catch (error) {
        logger.warn({ workItemId: item.id, error: error instanceof Error ? error.message : 'worker_error' }, 'Commentary work item could not be processed');
      }
    }
    return items.length;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.inFlight = this.runOnce().catch(error => logger.error({ error: error instanceof Error ? error.message : 'worker_error' }, 'Commentary polling cycle failed'))
        .finally(() => { this.inFlight = null; if (this.running) this.timer = setTimeout(tick, this.pollIntervalMs); });
    };
    tick();
    logger.info({ workerId: this.options.workerId }, 'AI commentary worker started');
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.inFlight) await this.inFlight;
    logger.info({ workerId: this.options.workerId }, 'AI commentary worker stopped cleanly');
  }
}

if (require.main === module) {
  const worker = new AiCommentaryWorker({ workerId: `ai-commentary-${os.hostname()}-${process.pid}` });
  worker.start();
  const shutdown = async (signal: string) => { logger.info({ signal }, 'Stopping AI commentary worker'); await worker.stop(); await closePool(); process.exit(0); };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
