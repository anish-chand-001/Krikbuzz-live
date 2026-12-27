import '@/lib/load-env';
import os from 'node:os';
import { closePool } from '@/database';
import { closeRedisClients } from '@/server/redis';
import { logger } from '@/lib/logger';
import { DEFAULT_SIMULATOR_INTERVAL_MS } from '@/cricket/simulator/config';
import { SimulatorWorker } from './simulator-worker';
import { AiCommentaryWorker } from './ai-commentary.worker';
import { AiAnalystWorker } from './ai-analyst.worker';
import { recoverInterruptedDemoSessions } from '@/server/demo/demo-session.service';

/**
 * Standalone EC2 demo simulator worker (`eu-central-1`):
 * Claims fenced `simulator_tick` work items and persists every delivery
 * through the authoritative transactional delivery service.
 */
async function main() {
  const workerId = `simulator-${os.hostname()}-${process.pid}`;
  const worker = new SimulatorWorker({
    workerId,
    pollIntervalMs: 500,
    defaultTickIntervalMs: DEFAULT_SIMULATOR_INTERVAL_MS,
    leaseSeconds: 30,
  });
  const commentaryWorker = new AiCommentaryWorker({ workerId: `commentary-${os.hostname()}-${process.pid}` });
  const analystWorkerEnabled = process.env.AI_ANALYST_WORKER_ENABLED !== 'false';
  const analystWorker = analystWorkerEnabled
    ? new AiAnalystWorker({ workerId: `analyst-${os.hostname()}-${process.pid}` })
    : null;

  try {
    await recoverInterruptedDemoSessions();
  } catch (err) {
    logger.warn(
      { workerId, error: err instanceof Error ? err.message : 'unknown' },
      'Demo session startup recovery failed (continuing worker boot)'
    );
  }

  worker.start();
  commentaryWorker.start();
  analystWorker?.start();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, workerId }, 'Shutting down simulator worker');
    await worker.stop();
    await commentaryWorker.stop();
    await analystWorker?.stop();
    await closeRedisClients();
    await closePool();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch(async err => {
  logger.error({ error: err instanceof Error ? err.message : String(err) }, 'Simulator startup failed');
  await closePool();
  process.exit(1);
});
