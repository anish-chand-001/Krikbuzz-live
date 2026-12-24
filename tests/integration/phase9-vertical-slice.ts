import '../../src/lib/load-env';
import WebSocket from 'ws';
import { eq } from 'drizzle-orm';
import { closePool, db } from '../../src/database';
import { users } from '../../src/database/schema';
import { signupFan } from '../../src/server/services/auth-service';
import { listMatches, listMatchesQuerySchema } from '../../src/server/services/match-service';
import { controlMatchSimulation } from '../../src/server/services/simulator-control-service';
import { createRealtimeServer } from '../../src/realtime/server/ws-server';
import { OutboxDispatcher } from '../../src/realtime/publishers/outbox-dispatcher';
import { SimulatorWorker } from '../../src/jobs/workers/simulator-worker';

/**
 * Phase 9 End-to-End Vertical Slice Integration Test — DEVELOPMENT DATABASE ONLY.
 *
 * Hard safety guard: REFUSES to run unless:
 *   1. ALLOW_DEV_DB_TESTS=true is explicitly set.
 *   2. DATABASE_URL does NOT target production (`eu-central-1` / `tmew`).
 */
async function main() {
  if (process.env.ALLOW_DEV_DB_TESTS !== 'true') {
    throw new Error('Refusing to run integration writes without ALLOW_DEV_DB_TESTS=true');
  }
  const dbUrl = process.env.DATABASE_URL ?? '';
  if (!dbUrl || dbUrl.includes('eu-central-1') || dbUrl.includes('tmew')) {
    throw new Error('SAFETY STOP: DATABASE_URL appears to point to production!');
  }

  const email = `phase9-${Date.now()}@example.com`;
  const signup = await signupFan({
    name: 'Phase 9 Test Fan',
    email,
    password: 'StrongTestPassword123!',
  });
  console.log('1. SIGNUP=PASS role=' + signup.user.role);

  const list = await listMatches(listMatchesQuerySchema.parse({ format: 't20' }));
  const demo = list.matches.find(m => m.id === 'demo');
  if (!demo) throw new Error('Demo match missing; run pnpm db:seed on dev DB first');
  console.log('2. LIST_MATCHES=PASS count=' + list.matches.length + ' lastSeq=' + demo.lastSeq);

  const simRes = await controlMatchSimulation({
    matchIdentifier: 'demo',
    action: 'start',
    adminUserId: signup.user.id,
  });
  console.log('3. SIMULATE_START=PASS status=' + simRes.simulatorStatus + ' gen=' + simRes.ownershipGeneration);

  const rt = createRealtimeServer({ port: 0, heartbeatIntervalMs: 30_000 });
  const port = await rt.listen();
  const dispatcher = new OutboxDispatcher(rt.hub, { workerId: 'p9-it-dispatcher', pollIntervalMs: 100 });
  const worker = new SimulatorWorker({ workerId: 'p9-it-sim', defaultTickIntervalMs: 3000 });

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${demo.lastSeq}`, [
      'krikbuzz.v1',
      `bearer.${signup.token}`,
    ]);
    const liveBall = new Promise<Record<string, unknown>>(resolve => {
      ws.on('message', d => {
        const msg = JSON.parse(d.toString());
        if (msg.type === 'ball') resolve(msg);
      });
    });

    const tick = await worker.runOnce();
    const dispatched = await dispatcher.dispatchOnce();
    const received = await liveBall;
    console.log(
      '4. END_TO_END_BALL=PASS tick=' +
        JSON.stringify(tick) +
        ' dispatched=' +
        JSON.stringify(dispatched) +
        ' wsSeq=' +
        received.seq
    );
    ws.close();
  } finally {
    await dispatcher.stop();
    await rt.close();
    await db.delete(users).where(eq(users.id, signup.user.id)).catch(() => {});
    await closePool();
  }
}

main().catch(async err => {
  console.error('ERR=' + (err instanceof Error ? err.message : String(err)));
  await closePool();
  process.exit(1);
});
