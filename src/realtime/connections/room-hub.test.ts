import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { RoomHub, type HubConnection, type RoomReplaySource } from './room-hub';
import { createRealtimeServer, type RealtimeServerHandle } from '../server/ws-server';
import { WS_CLOSE_CODES, type OutboundBallEvent } from '../protocol/messages';

function makeBallEvent(seq: number, matchId = 'demo', cycleId = 'c1'): OutboundBallEvent {
  return {
    type: 'ball',
    matchId,
    cycleId,
    seq,
    delivery: { id: `d-${seq}`, seq, totalRuns: 1 },
  };
}

function makeFakeConn(id: string, ip = '127.0.0.1', userId: string | null = null) {
  const sent: Array<Record<string, unknown>> = [];
  let closedCode: number | null = null;
  let open = true;
  let buffered = 0;

  const conn: HubConnection = {
    id,
    ip,
    userId,
    matchUuid: null,
    matchPublicId: null,
    state: 'CONNECTING',
    lastSentSeq: 0,
    liveBuffer: [],
    queuedFrames: 0,
    isAlive: true,
    tokenExpiresAtMs: null,
    socket: {
      sendFrame: s => sent.push(JSON.parse(s)),
      close: code => {
        closedCode = code;
        open = false;
      },
      ping: () => {},
      getBufferedAmount: () => buffered,
      isOpen: () => open,
    },
  };

  return {
    conn,
    sent,
    getClosedCode: () => closedCode,
    setBuffered: (b: number) => {
      buffered = b;
    },
  };
}

describe('RoomHub 12-step replay/live handoff (Phase 9)', () => {
  it('delivers 106..110 replay + concurrent 111 + live 112 with zero gaps or duplicates', async () => {
    const store = new Map<number, { cycleId: string; sequence: number; eventType: string; payload: Record<string, unknown> }>();
    for (let s = 100; s <= 110; s++) {
      store.set(s, { cycleId: 'c1', sequence: s, eventType: 'delivery.recorded', payload: { id: `d-${s}`, seq: s } });
    }
    let latestSeq = 110;
    let injected111 = false;

    const source: RoomReplaySource = {
      async getMatchInfo() {
        return { matchId: 'm-uuid', publicId: 'demo', latestSequence: latestSeq };
      },
      async getEventsRange(_matchUuid, afterSeq, upToSeq, limit) {
        // Simulate concurrent commit of seq 111 mid-replay!
        if (!injected111 && afterSeq === 105) {
          injected111 = true;
          latestSeq = 111;
          store.set(111, { cycleId: 'c1', sequence: 111, eventType: 'delivery.recorded', payload: { id: 'd-111', seq: 111 } });
          await hub.publishBallEvent('m-uuid', makeBallEvent(111));
        }
        return Array.from(store.values())
          .filter(e => e.sequence > afterSeq && e.sequence <= upToSeq)
          .sort((a, b) => a.sequence - b.sequence)
          .slice(0, limit);
      },
    };

    const hub = new RoomHub(source);
    const { conn, sent } = makeFakeConn('c-1');
    hub.registerConnection(conn);

    await hub.subscribeWithReplay(conn, 'demo', 105);
    expect(conn.state).toBe('LIVE');

    // Duplicate 111 should be suppressed; 112 should deliver live
    await hub.publishBallEvent('m-uuid', makeBallEvent(111));
    await hub.publishBallEvent('m-uuid', makeBallEvent(112));

    expect(sent.map(m => m.seq)).toEqual([106, 107, 108, 109, 110, 111, 112]);
  });

  it('fills gaps from authoritative source when a live notification is skipped', async () => {
    const store = [1, 2, 3, 4, 5].map(s => ({
      cycleId: 'c1',
      sequence: s,
      eventType: 'delivery.recorded',
      payload: { seq: s },
    }));
    const source: RoomReplaySource = {
      async getMatchInfo() {
        return { matchId: 'm-uuid', publicId: 'demo', latestSequence: 5 };
      },
      async getEventsRange(_m, after, upTo) {
        return store.filter(e => e.sequence > after && e.sequence <= upTo);
      },
    };

    const hub = new RoomHub(source);
    const { conn, sent } = makeFakeConn('c-gap');
    hub.registerConnection(conn);
    await hub.subscribeWithReplay(conn, 'demo', 2);
    sent.length = 0;

    // Pretend notifications 6 & 7 were lost and 8 arrives
    store.push(
      { cycleId: 'c1', sequence: 6, eventType: 'delivery.recorded', payload: { seq: 6 } },
      { cycleId: 'c1', sequence: 7, eventType: 'delivery.recorded', payload: { seq: 7 } },
      { cycleId: 'c1', sequence: 8, eventType: 'delivery.recorded', payload: { seq: 8 } }
    );
    await hub.publishBallEvent('m-uuid', makeBallEvent(8));
    expect(sent.map(m => m.seq)).toEqual([6, 7, 8]);
  });

  it('rejects unknown match, invalid cursor, oversized backlog, and slow consumers', async () => {
    const source: RoomReplaySource = {
      async getMatchInfo(id) {
        if (id === 'missing') return null;
        return { matchId: 'm-uuid', publicId: 'demo', latestSequence: 600 };
      },
      async getEventsRange() {
        return [];
      },
    };

    const hub = new RoomHub(source, { maxBufferedBytes: 128 });

    const c1 = makeFakeConn('1');
    hub.registerConnection(c1.conn);
    await hub.subscribeWithReplay(c1.conn, 'missing', 0);
    expect(c1.getClosedCode()).toBe(WS_CLOSE_CODES.MATCH_NOT_FOUND);

    const c2 = makeFakeConn('2');
    hub.registerConnection(c2.conn);
    await hub.subscribeWithReplay(c2.conn, 'demo', -1);
    expect(c2.getClosedCode()).toBe(WS_CLOSE_CODES.INVALID_CURSOR);

    const c3 = makeFakeConn('3');
    hub.registerConnection(c3.conn);
    await hub.subscribeWithReplay(c3.conn, 'demo', 601);
    expect(c3.getClosedCode()).toBe(WS_CLOSE_CODES.INVALID_CURSOR);

    const c4 = makeFakeConn('4');
    hub.registerConnection(c4.conn);
    await hub.subscribeWithReplay(c4.conn, 'demo', 0);
    expect(c4.getClosedCode()).toBe(WS_CLOSE_CODES.SNAPSHOT_REQUIRED);

    const c5 = makeFakeConn('5');
    hub.registerConnection(c5.conn);
    c5.setBuffered(512);
    expect(hub.sendSafe(c5.conn, makeBallEvent(1))).toBe(false);
    expect(c5.getClosedCode()).toBe(WS_CLOSE_CODES.SLOW_CONSUMER);
  });

  it('enforces per-user/IP/global limits and evicts dead heartbeat connections', () => {
    const source: RoomReplaySource = {
      async getMatchInfo() {
        return null;
      },
      async getEventsRange() {
        return [];
      },
    };
    const hub = new RoomHub(source, { maxPerUser: 1, maxPerIp: 2, maxGlobal: 3 });

    const a = makeFakeConn('a', '10.0.0.1', 'u1');
    hub.registerConnection(a.conn);
    expect(hub.canAcceptConnection('10.0.0.1', 'u1').ok).toBe(false);

    const b = makeFakeConn('b', '10.0.0.1', 'u2');
    hub.registerConnection(b.conn);
    expect(hub.canAcceptConnection('10.0.0.1', 'u3').ok).toBe(false);

    // Heartbeat cycle 1 sets isAlive=false; cycle 2 terminates unresponsive sockets
    expect(hub.runHeartbeat()).toEqual({ pinged: 2, terminated: 0 });
    expect(hub.runHeartbeat()).toEqual({ pinged: 0, terminated: 2 });
  });
});

describe('WebSocket server runtime (ws)', () => {
  let rt: RealtimeServerHandle | null = null;

  afterEach(async () => {
    if (rt) {
      await rt.close();
      rt = null;
    }
  });

  it('serves /health, blocks URL tokens, replays balls, broadcasts live, and shuts down with 1001', async () => {
    const events = [1, 2, 3].map(s => ({
      cycleId: 'c1',
      sequence: s,
      eventType: 'delivery.recorded',
      payload: { id: `d-${s}`, seq: s, totalRuns: 4 },
    }));
    rt = createRealtimeServer({
      port: 0,
      heartbeatIntervalMs: 60_000,
      reconciliationIntervalMs: 60_000,
      tokenVerifier: tok => {
        if (tok === 'good-jwt') return { sub: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 };
        throw new Error('bad token');
      },
      replaySource: {
        async getMatchInfo() {
          return { matchId: 'm-uuid', publicId: 'demo', latestSequence: 3 };
        },
        async getEventsRange(_m, after, upTo) {
          return events.filter(e => e.sequence > after && e.sequence <= upTo);
        },
      },
      healthChecker: async () => ({ ok: true, latencyMs: 1 }),
    });

    const port = await rt.listen();

    // /health check
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ status: 'ok' });

    // URL query token MUST be rejected at HTTP upgrade
    const urlTokError = await new Promise<Error | null>(resolve => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&token=leak`);
      ws.on('error', err => resolve(err));
      ws.on('open', () => {
        ws.close();
        resolve(null);
      });
    });
    expect(urlTokError).not.toBeNull();

    // Invalid subprotocol token MUST close with 4001
    const badAuthCode = await new Promise<number>(resolve => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`, [
        'krikbuzz.v1',
        'bearer.bad-jwt',
      ]);
      ws.on('close', code => resolve(code));
    });
    expect(badAuthCode).toBe(WS_CLOSE_CODES.UNAUTHORIZED);

    // Valid client connects with since=1, receives replay 2 & 3, ping->pong, then live 4
    const received: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`, [
      'krikbuzz.v1',
      'bearer.good-jwt',
    ]);

    await new Promise<void>(resolve => {
      ws.on('message', data => {
        received.push(JSON.parse(data.toString()));
        if (received.length === 2) resolve();
      });
    });
    expect(received.map(m => m.seq)).toEqual([2, 3]);

    // Ping/pong
    ws.send(JSON.stringify({ type: 'ping', ts: 12345 }));
    await new Promise<void>(resolve => {
      ws.on('message', data => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'pong') {
          expect(msg.ts).toBe(12345);
          resolve();
        }
      });
    });

    // Live broadcast 4
    const livePromise = new Promise<Record<string, unknown>>(resolve => {
      ws.on('message', data => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ball' && msg.seq === 4) resolve(msg);
      });
    });
    await rt.hub.publishBallEvent('m-uuid', makeBallEvent(4));
    expect((await livePromise).seq).toBe(4);

    // Graceful shutdown sends 1001 Going Away
    const closeCodePromise = new Promise<number>(resolve => ws.on('close', code => resolve(code)));
    await rt.close();
    rt = null;
    expect(await closeCodePromise).toBe(WS_CLOSE_CODES.GOING_AWAY);
  });
});
