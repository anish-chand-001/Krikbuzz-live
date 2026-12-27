import '@/lib/load-env';
import os from 'node:os';
import { closePool } from '@/database';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { closeRedisClients, RedisRealtimeFanout } from '@/server/redis';
import { createRealtimeServer } from './ws-server';
import { OutboxDispatcher } from '../publishers/outbox-dispatcher';

/**
 * Standalone EC2 realtime process (`eu-central-1`):
 * Hosts the persistent WebSocket server (`/ws`) + transactional outbox dispatcher.
 */
async function main() {
  const workerId = `realtime-${os.hostname()}-${process.pid}`;
  const rt = createRealtimeServer({
    port: env.REALTIME_PORT,
    path: env.REALTIME_PATH,
    heartbeatIntervalMs: env.REALTIME_HEARTBEAT_INTERVAL_MS,
    reconciliationIntervalMs: env.REALTIME_RECONCILIATION_INTERVAL_MS,
    maxBufferedFrames: env.REALTIME_MAX_BUFFERED_FRAMES,
    maxBufferedBytes: env.REALTIME_MAX_BUFFERED_BYTES,
  });

  const fanout = new RedisRealtimeFanout({ instanceId: workerId });

  const dispatcher = new OutboxDispatcher(rt.hub, {
    workerId,
    pollIntervalMs: 250,
    batchSize: 50,
    leaseSeconds: 15,
    onPublishExternal: async record => {
      const publicMatchId =
        typeof record.payload.publicMatchId === 'string'
          ? record.payload.publicMatchId
          : record.matchId;
      await fanout.publishEvent({
        eventId: record.eventId,
        eventType: record.eventType,
        matchId: record.matchId,
        publicMatchId,
        cycleId: record.cycleId,
        sequence: record.sequence,
        payload: record.payload,
      });
    },
  });

  const boundPort = await rt.listen();
  dispatcher.start();
  fanout.start(async envelope => {
    if (envelope.eventType === 'delivery.recorded') {
      await rt.hub.publishBallEvent(envelope.matchId, {
        type: 'ball',
        matchId: envelope.publicMatchId,
        cycleId: envelope.cycleId,
        seq: envelope.sequence,
        delivery: envelope.payload,
      });
    } else if (envelope.eventType === 'chat.posted') {
      rt.hub.broadcastNonBallEvent(envelope.matchId, {
        type: 'chat',
        matchId: envelope.publicMatchId,
        message: envelope.payload,
      });
    } else if (envelope.eventType === 'prediction.settled') {
      rt.hub.broadcastNonBallEvent(envelope.matchId, {
        type: 'leaderboard_updated',
        matchId: envelope.publicMatchId,
        payload: envelope.payload,
      });
    } else if (envelope.eventType.startsWith('demo.session.')) {
      rt.hub.broadcastNonBallEvent(envelope.matchId, {
        type: 'demo.session.v1',
        eventType: envelope.eventType as
          | 'demo.session.created'
          | 'demo.session.started'
          | 'demo.session.stopping'
          | 'demo.session.stopped'
          | 'demo.session.completed'
          | 'demo.session.failed',
        sessionId: String(envelope.payload.sessionId ?? ''),
        shortRef: String(envelope.payload.shortRef ?? ''),
        sessionNumber: Number(envelope.payload.sessionNumber ?? 0),
        demoSlot: String(envelope.payload.demoSlot ?? 'primary'),
        matchId: envelope.publicMatchId,
        cycleId: envelope.cycleId,
        status: String(envelope.payload.status ?? ''),
        failureReason:
          typeof envelope.payload.failureReason === 'string'
            ? envelope.payload.failureReason
            : null,
        timestamp: String(envelope.payload.timestamp ?? new Date().toISOString()),
      });
    }
  });

  logger.info(
    { workerId, port: boundPort, path: env.REALTIME_PATH },
    'Krikbuzz Live realtime service listening'
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, workerId }, 'Shutting down realtime service');
    await fanout.stop();
    await dispatcher.stop();
    await rt.close();
    await closeRedisClients();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch(async err => {
  logger.error({ error: err instanceof Error ? err.message : String(err) }, 'Realtime startup failed');
  await closePool();
  process.exit(1);
});
