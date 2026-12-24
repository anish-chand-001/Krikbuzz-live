import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { eq, or, and, gt, lte, asc } from 'drizzle-orm';
import { db, checkDatabaseHealth, type DbClient } from '@/database';
import { matchEvents, matches } from '@/database/schema';
import { verifyAuthToken } from '@/server/auth/jwt';
import { logger } from '@/lib/logger';
import { getMetricsSnapshot, incCounter } from '@/lib/observability/metrics';
import {
  AUTH_FRAME_TIMEOUT_MS,
  WS_CLOSE_CODES,
  extractSubprotocolToken,
  parseInboundFrame,
} from '../protocol/messages';
import { RoomHub, type HubConnection, type RoomReplaySource } from '../connections/room-hub';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPostgresReplaySource(client: DbClient = db): RoomReplaySource {
  return {
    async getMatchInfo(matchIdentifier: string) {
      const filter = UUID_REGEX.test(matchIdentifier)
        ? or(eq(matches.id, matchIdentifier), eq(matches.publicId, matchIdentifier))
        : eq(matches.publicId, matchIdentifier);

      const [row] = await client
        .select({
          id: matches.id,
          publicId: matches.publicId,
          lastEventSequence: matches.lastEventSequence,
        })
        .from(matches)
        .where(filter)
        .limit(1);

      if (!row) return null;
      return {
        matchId: row.id,
        publicId: row.publicId,
        latestSequence: Number(row.lastEventSequence),
      };
    },

    async getEventsRange(matchUuid, afterSeq, upToSeq, limit) {
      const rows = await client
        .select({
          cycleId: matchEvents.cycleId,
          sequence: matchEvents.sequence,
          eventType: matchEvents.eventType,
          payload: matchEvents.payload,
        })
        .from(matchEvents)
        .where(
          and(
            eq(matchEvents.matchId, matchUuid),
            gt(matchEvents.sequence, afterSeq),
            lte(matchEvents.sequence, upToSeq)
          )
        )
        .orderBy(asc(matchEvents.sequence))
        .limit(limit);

      return rows.map(r => ({
        cycleId: r.cycleId,
        sequence: Number(r.sequence),
        eventType: r.eventType,
        payload: r.payload,
      }));
    },
  };
}

export interface RealtimeServerOptions {
  port: number;
  path?: string;
  heartbeatIntervalMs?: number;
  reconciliationIntervalMs?: number;
  maxBufferedFrames?: number;
  maxBufferedBytes?: number;
  replaySource?: RoomReplaySource;
  tokenVerifier?: (token: string) => { sub: string; exp?: number };
  healthChecker?: () => Promise<{ ok: boolean; latencyMs: number }>;
}

export interface RealtimeServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  hub: RoomHub;
  listen: () => Promise<number>;
  close: () => Promise<void>;
}

/**
 * Persistent WebSocket server runtime designed for AWS EC2 (`eu-central-1`).
 * Never runs inside serverless Next.js Route Handlers.
 * Exposes `/ws` (upgrade), `/health` (liveness), and `/ready` (DB readiness).
 */
export function createRealtimeServer(options: RealtimeServerOptions): RealtimeServerHandle {
  const wsPath = options.path ?? '/ws';
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;
  const reconciliationIntervalMs = options.reconciliationIntervalMs ?? 2_000;
  const replaySource = options.replaySource ?? createPostgresReplaySource();
  const verifyToken = options.tokenVerifier ?? verifyAuthToken;
  const healthChecker = options.healthChecker ?? checkDatabaseHealth;

  const hub = new RoomHub(replaySource, {
    maxBufferedFrames: options.maxBufferedFrames ?? 128,
    maxBufferedBytes: options.maxBufferedBytes ?? 262_144,
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          ...hub.getStats(),
          metrics: getMetricsSnapshot(),
        })
      );
      return;
    }
    if (req.method === 'GET' && reqUrl.pathname === '/ready') {
      try {
        const dbStatus = await healthChecker();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ready', database: dbStatus, ...hub.getStats() }));
      } catch {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'not_ready', ...hub.getStats() }));
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } }));
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    handleProtocols: protocols => {
      if (protocols.has('krikbuzz.v1')) return 'krikbuzz.v1';
      return false;
    },
  });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== wsPath) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    // Security rule: NEVER accept JWTs in URL query string
    if (reqUrl.searchParams.has('token') || reqUrl.searchParams.has('jwt')) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const matchId = reqUrl.searchParams.get('matchId');
    if (!matchId || matchId.trim().length === 0) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, ws => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket, request: http.IncomingMessage) => {
    const reqUrl = new URL(request.url ?? '/', 'http://localhost');
    const matchId = reqUrl.searchParams.get('matchId')!.trim();
    const rawSince = reqUrl.searchParams.get('since');
    const ip =
      String(request.headers['x-forwarded-for'] ?? '')
        .split(',')[0]
        ?.trim() ||
      request.socket.remoteAddress ||
      'unknown';

    let userId: string | null = null;
    let tokenExpiresAtMs: number | null = null;

    const protoToken = extractSubprotocolToken(request.headers['sec-websocket-protocol']);
    if (protoToken) {
      try {
        const claims = verifyToken(protoToken);
        userId = claims.sub;
        tokenExpiresAtMs = claims.exp ? claims.exp * 1000 : null;
      } catch {
        ws.close(WS_CLOSE_CODES.UNAUTHORIZED, 'UNAUTHORIZED');
        return;
      }
    }

    const limitCheck = hub.canAcceptConnection(ip, userId);
    if (!limitCheck.ok) {
      ws.close(WS_CLOSE_CODES.TRY_AGAIN_LATER, limitCheck.reason ?? 'LIMIT_EXCEEDED');
      return;
    }

    const conn: HubConnection = {
      id: crypto.randomUUID(),
      ip,
      userId,
      matchUuid: null,
      matchPublicId: null,
      state: 'CONNECTING',
      lastSentSeq: 0,
      liveBuffer: [],
      queuedFrames: 0,
      isAlive: true,
      tokenExpiresAtMs,
      socket: {
        sendFrame: serialized => ws.send(serialized),
        close: (code, reason) => ws.close(code, reason),
        ping: () => ws.ping(),
        getBufferedAmount: () => ws.bufferedAmount,
        isOpen: () => ws.readyState === WebSocket.OPEN,
      },
    };

    hub.registerConnection(conn);
    incCounter('ws.connections.accepted');

    ws.on('pong', () => {
      conn.isAlive = true;
    });

    ws.on('close', () => {
      hub.removeConnection(conn);
    });

    ws.on('error', () => {
      hub.removeConnection(conn);
    });

    let authTimer: NodeJS.Timeout | null = null;

    const startSubscription = () => {
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      hub.subscribeWithReplay(conn, matchId, rawSince).catch(err => {
        logger.error(
          { connId: conn.id, matchId, error: err instanceof Error ? err.message : 'unknown' },
          'WebSocket subscribe/replay failed'
        );
        hub.closeConnection(conn, WS_CLOSE_CODES.TRY_AGAIN_LATER, 'REPLAY_FAILED');
      });
    };

    ws.on('message', raw => {
      const msg = parseInboundFrame(raw as Buffer);
      if (!msg) {
        hub.sendSafe(conn, { type: 'error', code: 'VALIDATION_ERROR', message: 'Invalid frame' });
        return;
      }
      if (msg.type === 'ping') {
        hub.sendSafe(conn, { type: 'pong', ts: msg.ts ?? Date.now() });
        return;
      }
      if (msg.type === 'unsubscribe') {
        hub.closeConnection(conn, WS_CLOSE_CODES.NORMAL, 'UNSUBSCRIBED');
        return;
      }
      if (msg.type === 'auth') {
        try {
          const claims = verifyToken(msg.token);
          conn.userId = claims.sub;
          conn.tokenExpiresAtMs = claims.exp ? claims.exp * 1000 : null;
          if (conn.state === 'CONNECTING') {
            startSubscription();
          }
        } catch {
          hub.sendSafe(conn, { type: 'error', code: 'UNAUTHORIZED', message: 'Invalid token' });
          hub.closeConnection(conn, WS_CLOSE_CODES.UNAUTHORIZED, 'UNAUTHORIZED');
        }
      }
    });

    // Public match streams subscribe immediately; auth frames can also refresh identity.
    // Close any socket that sends an auth failure within AUTH_FRAME_TIMEOUT_MS if still CONNECTING.
    authTimer = setTimeout(() => {
      if (conn.state === 'CONNECTING') {
        startSubscription();
      }
    }, AUTH_FRAME_TIMEOUT_MS);
    authTimer.unref();

    startSubscription();
  });

  const heartbeatTimer = setInterval(() => {
    hub.runHeartbeat();
  }, heartbeatIntervalMs);
  heartbeatTimer.unref();

  const reconcileTimer = setInterval(() => {
    hub.reconcileActiveRooms().catch(err => {
      logger.error(
        { error: err instanceof Error ? err.message : 'unknown' },
        'Room reconciliation cycle failed'
      );
    });
  }, reconciliationIntervalMs);
  reconcileTimer.unref();

  return {
    server,
    wss,
    hub,
    listen: () =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(options.port, () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : options.port);
        });
      }),
    close: async () => {
      clearInterval(heartbeatTimer);
      clearInterval(reconcileTimer);
      hub.closeAll(WS_CLOSE_CODES.GOING_AWAY, 'SERVER_SHUTDOWN');
      await new Promise<void>(resolve => wss.close(() => resolve()));
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
