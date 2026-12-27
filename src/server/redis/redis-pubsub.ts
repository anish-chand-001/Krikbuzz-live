import crypto from 'node:crypto';
import IORedis from 'ioredis';
import { logger } from '@/lib/logger';
import { resolveRedisConfig } from './redis-config';
import { getRedisBackend, type RedisBackend } from './redis-client';
import { sanitizeRedisErrorMessage } from './redis-errors';
import { redisKeys } from './redis-keys';
import { redisMetrics } from './redis-metrics';

export interface FanoutEnvelope {
  eventId: string;
  originInstanceId: string;
  eventType: string;
  matchId: string; // UUID
  publicMatchId: string;
  cycleId: string;
  sequence: number;
  payload: Record<string, unknown>;
  publishedAt: string;
}

const MAX_STREAM_LEN = 1000;
const DEDUPE_CACHE_LIMIT = 2000;

/**
 * Dual-mode cross-instance realtime fanout bus layered alongside the durable PostgreSQL outbox.
 * - Upstash REST mode: uses Redis Streams (`XADD MAXLEN ~` + `XREAD` polling) because HTTP REST
 *   is stateless and does NOT support persistent `SUBSCRIBE`.
 * - TCP Redis mode (`REDIS_URL`): supports native `PUBLISH` / `SUBSCRIBE` for push fanout.
 * - PostgreSQL `outbox_events` ALWAYS remains the durable source of truth.
 */
export class RedisRealtimeFanout {
  public readonly instanceId: string;
  private readonly streamKey: string;
  private readonly channelKey: string;
  private readonly seenEvents = new Set<string>();
  private readonly seenQueue: string[] = [];
  private streamCursor = '$';
  private pollTimer: NodeJS.Timeout | null = null;
  private subscriber: IORedis | null = null;
  private running = false;

  constructor(
    private readonly options: {
      instanceId?: string;
      pollIntervalMs?: number;
      backend?: RedisBackend | null;
      tcpUrl?: string;
    } = {}
  ) {
    this.instanceId = options.instanceId ?? `node-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    this.streamKey = redisKeys.realtimeStream();
    this.channelKey = redisKeys.realtimeChannel('events');
  }

  private markSeen(eventId: string): boolean {
    if (this.seenEvents.has(eventId)) return false;
    this.seenEvents.add(eventId);
    this.seenQueue.push(eventId);
    if (this.seenQueue.length > DEDUPE_CACHE_LIMIT) {
      const oldest = this.seenQueue.shift();
      if (oldest) this.seenEvents.delete(oldest);
    }
    return true;
  }

  public async publishEvent(
    event: Omit<FanoutEnvelope, 'originInstanceId' | 'publishedAt'>
  ): Promise<boolean> {
    const backend =
      this.options.backend === undefined ? getRedisBackend() : this.options.backend;
    if (!backend) return false;

    const envelope: FanoutEnvelope = {
      ...event,
      originInstanceId: this.instanceId,
      publishedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(envelope);
    this.markSeen(envelope.eventId);

    try {
      // Write to Redis Stream (works on BOTH Upstash REST and TCP Redis!)
      await backend.xadd(this.streamKey, MAX_STREAM_LEN, { data: serialized });
      // Also PUBLISH when TCP subscribers may be listening
      await backend.publish(this.channelKey, serialized).catch(() => 0);
      redisMetrics.realtimePublished();
      return true;
    } catch (err) {
      redisMetrics.realtimeError();
      logger.warn(
        { error: sanitizeRedisErrorMessage(err) },
        'Redis realtime fanout publish failed (PG outbox stays durable)'
      );
      return false;
    }
  }

  public async pollStreamOnce(onEvent: (envelope: FanoutEnvelope) => Promise<void> | void): Promise<number> {
    const backend =
      this.options.backend === undefined ? getRedisBackend() : this.options.backend;
    if (!backend) return 0;

    try {
      // On first poll, initialize cursor to '0-0' only if explicitly set; otherwise start at latest
      if (this.streamCursor === '$') {
        this.streamCursor = '0-0';
        const initial = await backend.xread(this.streamKey, '0-0', 25);
        if (initial.length > 0) {
          this.streamCursor = initial[initial.length - 1].id;
        }
        return 0;
      }

      const entries = await backend.xread(this.streamKey, this.streamCursor, 50);
      let delivered = 0;
      for (const entry of entries) {
        this.streamCursor = entry.id;
        const raw = entry.fields.data;
        if (!raw) continue;
        await this.handleRawMessage(raw, onEvent);
        delivered += 1;
      }
      return delivered;
    } catch (err) {
      redisMetrics.realtimeError();
      logger.warn(
        { error: sanitizeRedisErrorMessage(err) },
        'Redis stream poll failed'
      );
      return 0;
    }
  }

  private async handleRawMessage(
    raw: string,
    onEvent: (envelope: FanoutEnvelope) => Promise<void> | void
  ): Promise<void> {
    let parsed: FanoutEnvelope;
    try {
      parsed = JSON.parse(raw) as FanoutEnvelope;
    } catch {
      return;
    }
    if (!parsed || typeof parsed.eventId !== 'string' || typeof parsed.matchId !== 'string') return;
    if (parsed.originInstanceId === this.instanceId) {
      redisMetrics.realtimeDuplicate();
      return;
    }
    if (!this.markSeen(parsed.eventId)) {
      redisMetrics.realtimeDuplicate();
      return;
    }
    redisMetrics.realtimeReceived();
    await onEvent(parsed);
  }

  public start(onEvent: (envelope: FanoutEnvelope) => Promise<void> | void): void {
    if (this.running) return;
    const cfg = resolveRedisConfig();
    if (!cfg.enabled && this.options.backend === undefined) return;
    this.running = true;

    const tcpUrl = this.options.tcpUrl ?? cfg.tcpUrl;
    if (tcpUrl) {
      try {
        this.subscriber = new IORedis(tcpUrl, {
          enableOfflineQueue: false,
          maxRetriesPerRequest: 2,
          retryStrategy: times => (times > 5 ? null : Math.min(times * 200, 3000)),
        });
        this.subscriber.on('message', (_ch, msg) => {
          void this.handleRawMessage(msg, onEvent);
        });
        this.subscriber.on('error', err => {
          logger.warn({ error: sanitizeRedisErrorMessage(err) }, 'Redis TCP subscriber error');
        });
        void this.subscriber.subscribe(this.channelKey).catch(() => undefined);
        return;
      } catch (err) {
        logger.warn({ error: sanitizeRedisErrorMessage(err) }, 'Failed to start TCP subscriber; falling back to stream polling');
      }
    }

    // Stateless HTTP REST compatible path: bounded XREAD stream tailing
    const pollMs = Math.max(500, this.options.pollIntervalMs ?? 1_500);
    const tick = () => {
      if (!this.running) return;
      void this.pollStreamOnce(onEvent).finally(() => {
        if (this.running) {
          this.pollTimer = setTimeout(tick, pollMs);
        }
      });
    };
    tick();
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.subscriber) {
      try {
        await this.subscriber.unsubscribe(this.channelKey);
        await this.subscriber.quit();
      } catch {
        this.subscriber.disconnect();
      }
      this.subscriber = null;
    }
  }
}
