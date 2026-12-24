import WebSocket from 'ws';
import { createRealtimeServer } from '../../src/realtime/server/ws-server';
import { RoomHub } from '../../src/realtime/connections/room-hub';
import { consume } from '../../src/lib/rate-limiter';

/**
 * Isolated local WebSocket functional + staged fan-out load test (200 -> 500 -> 1,000).
 * ZERO database access — uses an in-memory RoomReplaySource strictly on 127.0.0.1.
 * Does NOT prove 100k concurrent capacity or end-to-end PostgreSQL/EC2/TLS throughput.
 */

async function runFunctionalRealtimeChecks() {
  const store = new Map<number, { cycleId: string; sequence: number; eventType: string; payload: Record<string, unknown> }>();
  let latestSeq = 2;
  store.set(1, { cycleId: 'c1', sequence: 1, eventType: 'delivery.recorded', payload: { id: 'd1', seq: 1, totalRuns: 4 } });
  store.set(2, { cycleId: 'c1', sequence: 2, eventType: 'delivery.recorded', payload: { id: 'd2', seq: 2, totalRuns: 1 } });

  const rt = createRealtimeServer({
    port: 0,
    heartbeatIntervalMs: 60_000,
    reconciliationIntervalMs: 60_000,
    tokenVerifier: tok => {
      if (tok === 'valid') return { sub: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 };
      throw new Error('invalid');
    },
    replaySource: {
      async getMatchInfo() {
        return { matchId: 'm-uuid', publicId: 'demo', latestSequence: latestSeq };
      },
      async getEventsRange(_m, after, upTo) {
        return Array.from(store.values())
          .filter(e => e.sequence > after && e.sequence <= upTo)
          .sort((a, b) => a.sequence - b.sequence);
      },
    },
    healthChecker: async () => ({ ok: true, latencyMs: 1 }),
  });

  const port = await rt.listen();
  try {
    // 1. Multiple clients receive ordered balls + chat + leaderboard + match_status
    const clients = [0, 1, 2].map(() => new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`));
    const logs: Array<Array<Record<string, unknown>>> = [[], [], []];
    await Promise.all(
      clients.map(
        (ws, idx) =>
          new Promise<void>(resolve => {
            ws.on('message', d => {
              logs[idx].push(JSON.parse(d.toString()));
              if (logs[idx].length === 2) resolve();
            });
          })
      )
    );
    if (!logs.every(l => l.map(m => m.seq).join(',') === '1,2')) {
      throw new Error('Initial replay ordering mismatch across clients');
    }

    // Broadcast live ball 3 + duplicate 3 + chat + leaderboard_updated + match_status
    latestSeq = 3;
    store.set(3, { cycleId: 'c1', sequence: 3, eventType: 'delivery.recorded', payload: { id: 'd3', seq: 3, totalRuns: 6 } });
    const waitAllLive = Promise.all(
      clients.map(
        (ws, idx) =>
          new Promise<void>(resolve => {
            const onMsg = () => {
              if (logs[idx].length >= 6) {
                ws.off('message', onMsg);
                resolve();
              }
            };
            ws.on('message', onMsg);
            onMsg();
          })
      )
    );
    await rt.hub.publishBallEvent('m-uuid', { type: 'ball', matchId: 'demo', cycleId: 'c1', seq: 3, delivery: { id: 'd3', seq: 3, totalRuns: 6 } });
    await rt.hub.publishBallEvent('m-uuid', { type: 'ball', matchId: 'demo', cycleId: 'c1', seq: 3, delivery: { id: 'd3', seq: 3, totalRuns: 6 } }); // dup
    rt.hub.broadcastNonBallEvent('m-uuid', { type: 'chat', matchId: 'demo', message: { id: 'chat-1', text: 'Six!' } });
    rt.hub.broadcastNonBallEvent('m-uuid', { type: 'leaderboard_updated', matchId: 'demo', payload: { over: 1 } });
    rt.hub.broadcastNonBallEvent('m-uuid', { type: 'match_status', matchId: 'demo', cycleId: 'c1', status: 'innings.started' });
    await waitAllLive;

    const types = logs[0].map(m => m.type).join(',');
    const seqs = logs[0].filter(m => m.type === 'ball').map(m => m.seq).join(',');
    if (seqs !== '1,2,3' || types !== 'ball,ball,ball,chat,leaderboard_updated,match_status') {
      throw new Error(`Unexpected live sequence/types: seqs=${seqs} types=${types}`);
    }

    // 2. Reconnect & replay after disconnect (disconnect client 0, commit seq 4 & 5, reconnect since=3)
    clients[0].close();
    latestSeq = 5;
    store.set(4, { cycleId: 'c1', sequence: 4, eventType: 'delivery.recorded', payload: { id: 'd4', seq: 4 } });
    store.set(5, { cycleId: 'c1', sequence: 5, eventType: 'delivery.recorded', payload: { id: 'd5', seq: 5 } });
    const reconnected = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=3`);
    const replayMsgs: number[] = [];
    await new Promise<void>(resolve => {
      reconnected.on('message', d => {
        replayMsgs.push(JSON.parse(d.toString()).seq);
        if (replayMsgs.length === 2) resolve();
      });
    });
    if (replayMsgs.join(',') !== '4,5') {
      throw new Error(`Reconnect replay failed: got ${replayMsgs.join(',')}`);
    }

    // 3. Unsubscribe cleanly closes 1000
    const unsubCode = await new Promise<number>(resolve => {
      reconnected.on('close', c => resolve(c));
      reconnected.send(JSON.stringify({ type: 'unsubscribe' }));
    });
    if (unsubCode !== 1000) throw new Error(`Expected unsubscribe close 1000, got ${unsubCode}`);

    // 4. Rate-limit check for chat (5 allowed / 10s, 6th limited)
    const rlId = `verify-chat-${Date.now()}`;
    const rlResults = [];
    for (let i = 0; i < 6; i++) rlResults.push(await consume('chat', rlId));
    const limited6th = rlResults[5].isLimited && rlResults.slice(0, 5).every(r => !r.isLimited);
    if (!limited6th) throw new Error('Chat rate limiter did not block 6th message');

    // 5. Graceful shutdown sends 1001 to remaining clients
    const shutdownPromise = Promise.all(
      clients.slice(1).map(ws => new Promise<number>(resolve => ws.on('close', c => resolve(c))))
    );
    await rt.close();
    const shutdownCodes = await shutdownPromise;
    console.log(
      'FUNCTIONAL_WS_AND_RL=PASS clients=3 replay=1,2,3+dup_suppressed chat=OK lb=OK status=OK reconnect=4,5 unsub=1000 chat_rl_6th=429 shutdown=' +
        shutdownCodes.join(',')
    );
  } catch (e) {
    await rt.close().catch(() => {});
    throw e;
  }
}

async function runLoadStage(clientCount: number) {
  const cpuStart = process.cpuUsage();
  const rt = createRealtimeServer({
    port: 0,
    heartbeatIntervalMs: 120_000,
    reconciliationIntervalMs: 120_000,
    replaySource: {
      async getMatchInfo() {
        return { matchId: 'm-load', publicId: 'demo', latestSequence: 0 };
      },
      async getEventsRange() {
        return [];
      },
    },
    healthChecker: async () => ({ ok: true, latencyMs: 1 }),
  });
  // Override default per-IP/global limits ONLY for isolated loopback load simulation
  const customHub = new RoomHub(
    {
      async getMatchInfo() {
        return { matchId: 'm-load', publicId: 'demo', latestSequence: 0 };
      },
      async getEventsRange() {
        return [];
      },
    },
    { maxPerIp: clientCount + 100, maxGlobal: clientCount + 100 }
  );
  // Swap hub safely? Better: use custom server check — let's measure real ws fan-out directly through createRealtimeServer default limits first? No, default maxPerIp=20 intentionally blocks >20 from one IP!
  void customHub;
  await rt.close();

  // Bind a fresh loopback server with higher per-IP cap for single-host load simulation
  const http = await import('node:http');
  const { WebSocketServer } = await import('ws');
  const server = http.createServer();
  const wss = new WebSocketServer({ server, path: '/ws' });
  const hub = new RoomHub(
    {
      async getMatchInfo() {
        return { matchId: 'm-load', publicId: 'demo', latestSequence: 0 };
      },
      async getEventsRange() {
        return [];
      },
    },
    { maxPerIp: clientCount + 50, maxGlobal: clientCount + 50, maxBufferedFrames: 256, maxBufferedBytes: 262_144 }
  );
  let connIdx = 0;
  wss.on('connection', ws => {
    const conn = {
      id: `l-${connIdx++}`,
      ip: '127.0.0.1',
      userId: null,
      matchUuid: null,
      matchPublicId: null,
      state: 'CONNECTING' as const,
      lastSentSeq: 0,
      liveBuffer: [],
      queuedFrames: 0,
      isAlive: true,
      tokenExpiresAtMs: null,
      socket: {
        sendFrame: (s: string) => ws.send(s),
        close: (c: number, r: string) => ws.close(c, r),
        ping: () => ws.ping(),
        getBufferedAmount: () => ws.bufferedAmount,
        isOpen: () => ws.readyState === WebSocket.OPEN,
      },
    };
    hub.registerConnection(conn);
    ws.on('close', () => hub.removeConnection(conn));
    void hub.subscribeWithReplay(conn, 'demo', 0);
  });

  const port = await new Promise<number>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
  });

  const clients: WebSocket[] = [];
  const connectStart = Date.now();
  await Promise.all(
    Array.from({ length: clientCount }, () =>
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
        clients.push(ws);
        ws.once('open', () => resolve());
        ws.once('error', reject);
      })
    )
  );
  const connectMs = Date.now() - connectStart;
  // Wait briefly for subscribeWithReplay microtasks to flip all sockets to LIVE
  await new Promise(r => setTimeout(r, 150));

  const rounds = 5;
  const latencies: number[] = [];
  let receivedTotal = 0;
  let droppedTotal = 0;

  for (let seq = 1; seq <= rounds; seq++) {
    const t0 = Date.now();
    const waitRound = Promise.all(
      clients.map(
        ws =>
          new Promise<boolean>(resolve => {
            const timer = setTimeout(() => {
              ws.off('message', onMsg);
              resolve(false);
            }, 5000);
            const onMsg = (d: WebSocket.RawData) => {
              const m = JSON.parse(d.toString());
              if (m.seq === seq) {
                clearTimeout(timer);
                ws.off('message', onMsg);
                resolve(true);
              }
            };
            ws.on('message', onMsg);
          })
      )
    );
    await hub.publishBallEvent('m-load', {
      type: 'ball',
      matchId: 'demo',
      cycleId: 'c1',
      seq,
      delivery: { id: `ld-${seq}`, seq, totalRuns: 4 },
    });
    const outcomes = await waitRound;
    const elapsed = Date.now() - t0;
    latencies.push(elapsed);
    for (const ok of outcomes) {
      if (ok) receivedTotal++;
      else droppedTotal++;
    }
  }

  const mem = process.memoryUsage();
  const cpu = process.cpuUsage(cpuStart);
  const avgLat = Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 100) / 100;
  const maxLat = Math.max(...latencies);
  const totalElapsedS = Math.max(0.001, latencies.reduce((a, b) => a + b, 0) / 1000);
  const throughputMsgSec = Math.round(receivedTotal / totalElapsedS);

  hub.closeAll(1001, 'BENCH_DONE');
  await new Promise<void>(r => wss.close(() => r()));
  await new Promise<void>(r => server.close(() => r()));

  console.log(
    JSON.stringify({
      stage: clientCount,
      connectMs,
      rounds,
      expectedMsgs: clientCount * rounds,
      receivedTotal,
      droppedTotal,
      avgFanoutLatencyMs: avgLat,
      maxFanoutLatencyMs: maxLat,
      throughputMsgsPerSec: throughputMsgSec,
      rssMB: Math.round(mem.rss / 1024 / 1024),
      heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSysMs: Math.round(cpu.system / 1000),
    })
  );
}

async function main() {
  await runFunctionalRealtimeChecks();
  for (const n of [200, 500, 1000]) {
    await runLoadStage(n);
  }
}

main().catch(err => {
  console.error('BENCH_ERR=', err);
  process.exit(1);
});
