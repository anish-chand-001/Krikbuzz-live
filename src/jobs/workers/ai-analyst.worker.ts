import os from 'node:os';
import { eq } from 'drizzle-orm';
import { closePool, withTransaction, type DbTx } from '@/database';
import {
  claimWorkItems,
  completeWorkItem,
  failWorkItem,
  type ClaimedWorkItem,
} from '@/database/repositories/work-item.repo';
import { matches } from '@/database/schema';
import {
  generateMatchAnalysis,
  shouldTriggerEventAnalysis,
} from '@/ai/agents/cricket-analyst/services/analyst.service';
import type { AnalystTrigger, AnalystType } from '@/ai/agents/cricket-analyst/schemas/analyst.schema';
import { getMatchIntelligenceSnapshot } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { incCounter, recordTiming } from '@/lib/observability/metrics';
import { logger } from '@/lib/logger';
import {
  checkAutomatedAiExecutionAllowed,
  runWithAiConcurrencyPermit,
} from '@/server/ai/ai-execution-gate';

type TxRunner = <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;

export interface AiAnalystWorkerOptions {
  workerId: string;
  pollIntervalMs?: number;
  periodicCheckMs?: number;
  minCooldownMs?: number;
  txRunner?: TxRunner;
  loadSnapshot?: typeof getMatchIntelligenceSnapshot;
  runAnalysis?: typeof generateMatchAnalysis;
}

/**
 * Background worker for the AI Cricket Analyst Agent.
 * - Consumes leased, fenced `work_items` (`analyst_evaluate` / `analyst_generate`).
 * - Periodically checks live matches and enqueues deduplicated event-driven analysis jobs.
 * - Uses cooldown + state-hash deduplication so Gnani is never called on every delivery.
 * - Safe across restarts and concurrent worker instances via FOR UPDATE SKIP LOCKED + fencing.
 */
export class AiAnalystWorker {
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<unknown> | null = null;
  private lastPeriodicScanMs = 0;
  private readonly lastTriggerByMatch = new Map<string, number>();

  private readonly txRunner: TxRunner;
  private readonly loadSnapshot: typeof getMatchIntelligenceSnapshot;
  private readonly runAnalysis: typeof generateMatchAnalysis;
  private readonly pollIntervalMs: number;
  private readonly periodicCheckMs: number;
  private readonly minCooldownMs: number;

  constructor(private readonly options: AiAnalystWorkerOptions) {
    this.txRunner = options.txRunner ?? withTransaction;
    this.loadSnapshot = options.loadSnapshot ?? getMatchIntelligenceSnapshot;
    this.runAnalysis = options.runAnalysis ?? generateMatchAnalysis;
    this.pollIntervalMs = options.pollIntervalMs ?? 2_000;
    this.periodicCheckMs = options.periodicCheckMs ?? 30_000;
    this.minCooldownMs = options.minCooldownMs ?? 25_000;
  }

  public async scanLiveMatchesForTriggers(nowMs = Date.now()): Promise<number> {
    if (nowMs - this.lastPeriodicScanMs < this.periodicCheckMs) return 0;
    this.lastPeriodicScanMs = nowMs;

    const liveMatches = await this.txRunner(tx =>
      tx
        .select({
          id: matches.id,
          publicId: matches.publicId,
          currentCycleId: matches.currentCycleId,
          lastEventSequence: matches.lastEventSequence,
        })
        .from(matches)
        .where(eq(matches.matchStatus, 'live'))
        .limit(10)
    );

    let enqueued = 0;
    for (const m of liveMatches) {
      const lastRun = this.lastTriggerByMatch.get(m.id) ?? 0;
      if (nowMs - lastRun < this.minCooldownMs) continue;

      if (!m.currentCycleId) continue;
      // Centralized AI execution gate: Demo Mode OFF => ZERO automated analyst jobs/calls
      const gate = await checkAutomatedAiExecutionAllowed({
        matchId: m.id,
        cycleId: m.currentCycleId,
      });
      if (!gate.allowed) {
        incCounter('ai.analyst.jobs.skipped_gate');
        continue;
      }

      try {
        const snapshot = await this.loadSnapshot(m.publicId);
        const trigger = shouldTriggerEventAnalysis(snapshot);
        if (!trigger) continue;

        const analysisType: AnalystType =
          trigger === 'match_complete'
            ? 'post_match'
            : trigger === 'innings_complete'
              ? 'innings_summary'
              : 'live_analysis';

        const dedupeKey = `analyst:${m.id}:${snapshot.match.cycleId ?? 'none'}:${analysisType}:${snapshot.stateHash.slice(0, 16)}`;
        const inserted = await this.txRunner(async tx => {
          const { workItems } = await import('@/database/schema');
          return tx
            .insert(workItems)
            .values({
              jobType: 'analyst_generate',
              dedupeKey,
              payload: {
                matchId: m.publicId,
                analysisType,
                trigger,
                snapshotSequence: snapshot.match.lastSeq,
              },
              priority: trigger === 'event_wicket' || trigger === 'match_complete' ? 15 : 40,
              maxAttempts: 4,
            })
            .onConflictDoNothing()
            .returning({ id: workItems.id });
        });

        if (inserted.length > 0) {
          this.lastTriggerByMatch.set(m.id, nowMs);
          enqueued += 1;
          incCounter('ai.analyst.jobs.enqueued');
        }
      } catch (err) {
        logger.warn(
          { matchId: m.publicId, error: err instanceof Error ? err.message : 'scan_error' },
          'Analyst periodic match scan failed'
        );
      }
    }

    return enqueued;
  }

  public async processWorkItem(
    item: ClaimedWorkItem
  ): Promise<'completed' | 'failed' | 'lease_lost'> {
    const start = Date.now();
    const matchId = typeof item.payload.matchId === 'string' ? item.payload.matchId : '';
    const analysisType = (
      typeof item.payload.analysisType === 'string' ? item.payload.analysisType : 'live_analysis'
    ) as AnalystType;
    const trigger = (
      typeof item.payload.trigger === 'string' ? item.payload.trigger : 'periodic'
    ) as AnalystTrigger;

    if (!matchId) {
      const status = await this.txRunner(tx =>
        failWorkItem(tx, {
          id: item.id,
          ownershipGeneration: item.ownershipGeneration,
          attemptCount: item.maxAttempts,
          maxAttempts: item.maxAttempts,
          errorMessage: 'invalid_match_id',
        })
      );
      return status === 'lease_lost' ? 'lease_lost' : 'failed';
    }

    try {
      const snapshot = await this.loadSnapshot(matchId);
      if (snapshot.match.cycleId) {
        const gate = await checkAutomatedAiExecutionAllowed({
          matchId: snapshot.match.uuid,
          cycleId: snapshot.match.cycleId,
        });
        if (!gate.allowed) {
          incCounter('ai.analyst.jobs.skipped_gate');
          const completed = await this.txRunner(tx =>
            completeWorkItem(tx, item.id, item.ownershipGeneration)
          );
          return completed ? 'completed' : 'lease_lost';
        }
      }

      const permitRes = await runWithAiConcurrencyPermit('llm', () =>
        this.runAnalysis({
          matchIdentifier: matchId,
          request: { type: analysisType, trigger },
        })
      );
      if (!permitRes.executed) {
        throw new Error(`ai_concurrency_${permitRes.reason}`);
      }

      const completed = await this.txRunner(tx =>
        completeWorkItem(tx, item.id, item.ownershipGeneration)
      );
      recordTiming('ai.analyst.worker_ms', Date.now() - start);
      if (!completed) return 'lease_lost';
      incCounter('ai.analyst.jobs.completed');
      return 'completed';
    } catch (err) {
      const message = err instanceof Error ? err.message : 'analyst_worker_error';
      const status = await this.txRunner(tx =>
        failWorkItem(tx, {
          id: item.id,
          ownershipGeneration: item.ownershipGeneration,
          attemptCount: item.attemptCount,
          maxAttempts: item.maxAttempts,
          errorMessage: message.slice(0, 240),
        })
      );
      incCounter('ai.analyst.jobs.failed');
      if (status === 'dead_letter') incCounter('ai.analyst.jobs.dead_letter');
      logger.warn(
        { workItemId: item.id, matchId, analysisType, trigger, status, error: message },
        'AI analyst work item failed'
      );
      return status === 'lease_lost' ? 'lease_lost' : 'failed';
    }
  }

  public async runOnce(): Promise<number> {
    await this.scanLiveMatchesForTriggers();
    const items = await claimWorkItems(
      this.options.workerId,
      { jobTypes: ['analyst_generate', 'analyst_evaluate'], batchSize: 2, leaseSeconds: 60 },
      this.txRunner
    );
    for (const item of items) {
      await this.processWorkItem(item);
    }
    return items.length;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.inFlight = this.runOnce()
        .catch(err =>
          logger.error(
            { error: err instanceof Error ? err.message : 'worker_error' },
            'AI analyst worker cycle failed'
          )
        )
        .finally(() => {
          this.inFlight = null;
          if (this.running) {
            this.timer = setTimeout(tick, this.pollIntervalMs);
          }
        });
    };
    tick();
    logger.info({ workerId: this.options.workerId }, 'AI analyst worker started');
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) await this.inFlight;
    logger.info({ workerId: this.options.workerId }, 'AI analyst worker stopped cleanly');
  }
}

if (require.main === module) {
  const worker = new AiAnalystWorker({ workerId: `ai-analyst-${os.hostname()}-${process.pid}` });
  worker.start();
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Stopping AI analyst worker');
    await worker.stop();
    await closePool();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
