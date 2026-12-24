import '@/lib/load-env';
import os from 'node:os';
import { closePool } from '@/database';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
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

  const dispatcher = new OutboxDispatcher(rt.hub, {
    workerId,
    pollIntervalMs: 250,
    batchSize: 50,
    leaseSeconds: 15,
  });

  const boundPort = await rt.listen();
  dispatcher.start();

  logger.info(
    { workerId, port: boundPort, path: env.REALTIME_PATH },
    'Krikbuzz Live realtime service listening'
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, workerId }, 'Shutting down realtime service');
    await dispatcher.stop();
    await rt.close();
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
