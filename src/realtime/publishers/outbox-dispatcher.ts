import { withTransaction, type DbTx } from '@/database';
import {
  claimOutboxBatch,
  markOutboxFailed,
  markOutboxPublished,
  runOutboxDispatchCycle,
  type ClaimedOutboxRecord,
} from '@/database/repositories/outbox.repo';
import { logger } from '@/lib/logger';
import type { RoomHub } from '../connections/room-hub';

export interface OutboxDispatcherOptions {
  workerId: string;
  pollIntervalMs?: number;
  batchSize?: number;
  leaseSeconds?: number;
  txRunner?: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;
  onPublishExternal?: (record: ClaimedOutboxRecord) => Promise<void>;
}

/**
 * Outbox dispatcher built strictly around the validated Phase 7 outbox repository:
 *  - Short claim TX (`FOR UPDATE SKIP LOCKED`)
 *  - Publish outside the DB transaction to RoomHub (and optional external bus)
 *  - Lease-fenced ack (`lease_owner`) / exponential backoff retry / dead-letter
 * Guarantees at-least-once delivery; consumers deduplicate by (matchId, seq).
 */
export class OutboxDispatcher {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight: Promise<unknown> | null = null;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly leaseSeconds: number;
  private readonly txRunner: <T>(fn: (tx: DbTx) => Promise<T>) => Promise<T>;

  constructor(
    private readonly roomHub: RoomHub,
    private readonly options: OutboxDispatcherOptions
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.batchSize = options.batchSize ?? 50;
    this.leaseSeconds = options.leaseSeconds ?? 15;
    this.txRunner = options.txRunner ?? withTransaction;
  }

  public async dispatchOnce(): Promise<{
    claimed: number;
    published: number;
    retried: number;
    deadLettered: number;
  }> {
    return runOutboxDispatchCycle({
      workerId: this.options.workerId,
      batchSize: this.batchSize,
      claim: (workerId, batchSize) =>
        claimOutboxBatch(workerId, batchSize, this.leaseSeconds, this.txRunner),
      publish: async record => {
        const publicMatchId =
          typeof record.payload.publicMatchId === 'string'
            ? record.payload.publicMatchId
            : record.matchId;

        if (record.eventType === 'delivery.recorded') {
          await this.roomHub.publishBallEvent(record.matchId, {
            type: 'ball',
            matchId: publicMatchId,
            cycleId: record.cycleId,
            seq: record.sequence,
            delivery: record.payload,
          });
        } else if (record.eventType === 'chat.posted') {
          this.roomHub.broadcastNonBallEvent(record.matchId, {
            type: 'chat',
            matchId: publicMatchId,
            message: record.payload,
          });
        } else if (record.eventType === 'prediction.settled') {
          this.roomHub.broadcastNonBallEvent(record.matchId, {
            type: 'leaderboard_updated',
            matchId: publicMatchId,
            payload: record.payload,
          });
        } else if (record.eventType === 'commentary.created') {
          this.roomHub.broadcastNonBallEvent(record.matchId, {
            type: 'commentary.v1',
            matchId: publicMatchId,
            commentaryId: String(record.payload.commentaryId ?? ''),
            eventSequence: record.sequence,
            deliveryId: String(record.payload.deliveryId ?? ''),
            deliverySequence: Number(record.payload.deliverySequence ?? 0),
            batchStartSequence: Number(record.payload.batchStartSequence ?? 0),
            batchEndSequence: Number(record.payload.batchEndSequence ?? record.payload.deliverySequence ?? 0),
            deliveryCount: Number(record.payload.deliveryCount ?? 1),
            trigger: String(record.payload.trigger ?? 'normal'),
            headline: String(record.payload.headline ?? 'Match update'),
            commentary: String(record.payload.commentary ?? ''),
            category: String(record.payload.category ?? 'general'),
            tone: String(record.payload.tone ?? 'neutral'),
            language: String(record.payload.language ?? 'en'),
            timestamp: String(record.payload.timestamp ?? new Date().toISOString()),
          });
        } else if (
          record.eventType === 'analyst.insight.created' ||
          record.eventType === 'analyst.insight.updated' ||
          record.eventType === 'analyst.insight.stale'
        ) {
          const action =
            record.eventType === 'analyst.insight.updated'
              ? 'updated'
              : record.eventType === 'analyst.insight.stale'
                ? 'stale'
                : 'created';
          this.roomHub.broadcastNonBallEvent(record.matchId, {
            type: 'analyst.insight.v1',
            action,
            matchId: publicMatchId,
            analysisId: String(record.payload.analysisId ?? ''),
            analysisType: String(record.payload.analysisType ?? 'live_analysis'),
            title: String(record.payload.title ?? 'Match analysis'),
            summary: String(record.payload.summary ?? ''),
            importance: String(record.payload.importance ?? 'normal'),
            snapshotSequence: Number(record.payload.snapshotSequence ?? record.sequence),
            contextVersion: String(record.payload.contextVersion ?? '2.0'),
            supersededIds: Array.isArray(record.payload.supersededIds)
              ? record.payload.supersededIds.map(String)
              : [],
            timestamp: String(record.payload.timestamp ?? new Date().toISOString()),
          });
        } else if (
          record.eventType === 'demo.session.created' ||
          record.eventType === 'demo.session.started' ||
          record.eventType === 'demo.session.stopping' ||
          record.eventType === 'demo.session.stopped' ||
          record.eventType === 'demo.session.completed' ||
          record.eventType === 'demo.session.failed'
        ) {
          this.roomHub.broadcastNonBallEvent(record.matchId, {
            type: 'demo.session.v1',
            eventType: record.eventType,
            sessionId: String(record.payload.sessionId ?? ''),
            shortRef: String(record.payload.shortRef ?? ''),
            sessionNumber: Number(record.payload.sessionNumber ?? 0),
            demoSlot: String(record.payload.demoSlot ?? 'primary'),
            matchId: publicMatchId,
            cycleId: String(record.payload.cycleId ?? record.cycleId),
            status: String(record.payload.status ?? ''),
            failureReason:
              typeof record.payload.failureReason === 'string'
                ? record.payload.failureReason
                : null,
            timestamp: String(record.payload.timestamp ?? new Date().toISOString()),
          });
        } else if (
          record.eventType === 'innings.started' ||
          record.eventType === 'match.completed'
        ) {
          this.roomHub.broadcastNonBallEvent(record.matchId, {
            type: 'match_status',
            matchId: publicMatchId,
            cycleId: record.cycleId,
            status: record.eventType,
          });
        }
        if (this.options.onPublishExternal) {
          await this.options.onPublishExternal(record);
        }
      },
      onPublished: (outboxId, workerId) =>
        this.txRunner(tx => markOutboxPublished(tx, outboxId, workerId)),
      onFailed: params => this.txRunner(tx => markOutboxFailed(tx, params)),
    });
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      this.inFlight = this.dispatchOnce()
        .catch(err => {
          logger.error(
            { workerId: this.options.workerId, error: err instanceof Error ? err.message : 'unknown' },
            'Outbox dispatch cycle failed'
          );
        })
        .finally(() => {
          this.inFlight = null;
          if (this.running) {
            this.timer = setTimeout(tick, this.pollIntervalMs);
          }
        });
    };
    tick();
    logger.info({ workerId: this.options.workerId, pollIntervalMs: this.pollIntervalMs }, 'Outbox dispatcher started');
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
    logger.info({ workerId: this.options.workerId }, 'Outbox dispatcher stopped cleanly');
  }
}
