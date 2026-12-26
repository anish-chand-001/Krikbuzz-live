import {
  MAX_CONNECTIONS_GLOBAL,
  MAX_CONNECTIONS_PER_IP,
  MAX_CONNECTIONS_PER_USER,
  MAX_LIVE_BUFFER_EVENTS,
  MAX_WS_REPLAY_BACKLOG,
  WS_CLOSE_CODES,
  type OutboundBallEvent,
  type OutboundWsMessage,
} from '../protocol/messages';

export type ConnectionState = 'CONNECTING' | 'REPLAYING' | 'LIVE' | 'CLOSED';

export interface SocketAdapter {
  sendFrame(serialized: string): void;
  close(code: number, reason: string): void;
  ping(): void;
  getBufferedAmount(): number;
  isOpen(): boolean;
}

export interface RoomReplaySource {
  getMatchInfo(matchIdentifier: string): Promise<{
    matchId: string; // UUID
    publicId: string;
    latestSequence: number;
  } | null>;
  getEventsRange(
    matchUuid: string,
    afterSeq: number,
    upToSeq: number,
    limit: number
  ): Promise<
    Array<{
      cycleId: string;
      sequence: number;
      eventType: string;
      payload: Record<string, unknown>;
    }>
  >;
}

export interface HubConnection {
  id: string;
  ip: string;
  userId: string | null;
  matchUuid: string | null;
  matchPublicId: string | null;
  state: ConnectionState;
  lastSentSeq: number;
  liveBuffer: OutboundBallEvent[];
  queuedFrames: number;
  isAlive: boolean;
  tokenExpiresAtMs: number | null;
  socket: SocketAdapter;
}

export interface RoomHubOptions {
  maxBufferedFrames?: number;
  maxBufferedBytes?: number;
  replayBatchSize?: number;
  maxReplayBacklog?: number;
  maxLiveBuffer?: number;
  maxPerUser?: number;
  maxPerIp?: number;
  maxGlobal?: number;
}

/**
 * Single-instance room hub implementing the exact 12-step register-before-HWM
 * replay-to-live handoff protocol from docs/realtime/EVENTS_AND_RECONNECTION.md.
 *
 * Guarantees (for every connected client):
 *   1. Register in room (state=REPLAYING) BEFORE querying PostgreSQL HWM.
 *   2. Any live event committed during replay lands in `liveBuffer`.
 *   3. Historical replay streams ascending strictly from `since + 1` to `hwm`.
 *   4. Drain `liveBuffer` with duplicate suppression (`seq <= lastSentSeq`) and
 *      authoritative DB range fill on any gap (`seq > lastSentSeq + 1`).
 *   5. Flip `state = 'LIVE'` on a single Node.js event-loop tick.
 */
export class RoomHub {
  private readonly connections = new Map<string, HubConnection>();
  private readonly rooms = new Map<string, Set<HubConnection>>();
  private readonly roomLastBroadcastSeq = new Map<string, number>();
  private readonly maxBufferedFrames: number;
  private readonly maxBufferedBytes: number;
  private readonly replayBatchSize: number;
  private readonly maxReplayBacklog: number;
  private readonly maxLiveBuffer: number;
  private readonly maxPerUser: number;
  private readonly maxPerIp: number;
  private readonly maxGlobal: number;

  constructor(
    private readonly replaySource: RoomReplaySource,
    options?: RoomHubOptions
  ) {
    this.maxBufferedFrames = options?.maxBufferedFrames ?? 128;
    this.maxBufferedBytes = options?.maxBufferedBytes ?? 262_144;
    this.replayBatchSize = options?.replayBatchSize ?? 100;
    this.maxReplayBacklog = options?.maxReplayBacklog ?? MAX_WS_REPLAY_BACKLOG;
    this.maxLiveBuffer = options?.maxLiveBuffer ?? MAX_LIVE_BUFFER_EVENTS;
    this.maxPerUser = options?.maxPerUser ?? MAX_CONNECTIONS_PER_USER;
    this.maxPerIp = options?.maxPerIp ?? MAX_CONNECTIONS_PER_IP;
    this.maxGlobal = options?.maxGlobal ?? MAX_CONNECTIONS_GLOBAL;
  }

  public canAcceptConnection(ip: string, userId: string | null): { ok: boolean; reason?: string } {
    if (this.connections.size >= this.maxGlobal) {
      return { ok: false, reason: 'GLOBAL_LIMIT' };
    }
    let ipCount = 0;
    let userCount = 0;
    for (const c of this.connections.values()) {
      if (c.ip === ip) ipCount++;
      if (userId && c.userId === userId) userCount++;
    }
    if (ipCount >= this.maxPerIp) {
      return { ok: false, reason: 'IP_LIMIT' };
    }
    if (userId && userCount >= this.maxPerUser) {
      return { ok: false, reason: 'USER_LIMIT' };
    }
    return { ok: true };
  }

  public registerConnection(conn: HubConnection): void {
    this.connections.set(conn.id, conn);
  }

  public removeConnection(conn: HubConnection): void {
    conn.state = 'CLOSED';
    conn.liveBuffer = [];
    this.connections.delete(conn.id);
    if (conn.matchUuid) {
      const set = this.rooms.get(conn.matchUuid);
      if (set) {
        set.delete(conn);
        if (set.size === 0) {
          this.rooms.delete(conn.matchUuid);
        }
      }
    }
  }

  public getActiveRoomIds(): string[] {
    return Array.from(this.rooms.keys());
  }

  public getLastBroadcastSeq(matchUuid: string): number {
    return this.roomLastBroadcastSeq.get(matchUuid) ?? 0;
  }

  public getStats(): { connections: number; rooms: number } {
    return { connections: this.connections.size, rooms: this.rooms.size };
  }

  /**
   * Send a frame respecting bounded backpressure limits.
   * Drops slow consumers with 4010 SLOW_CONSUMER so they reconnect cleanly.
   */
  public sendSafe(conn: HubConnection, message: OutboundWsMessage): boolean {
    if (conn.state === 'CLOSED' || !conn.socket.isOpen()) return false;

    const serialized = JSON.stringify(message);
    const projectedBytes = conn.socket.getBufferedAmount() + Buffer.byteLength(serialized, 'utf8');
    if (projectedBytes > this.maxBufferedBytes || conn.queuedFrames >= this.maxBufferedFrames) {
      this.closeConnection(conn, WS_CLOSE_CODES.SLOW_CONSUMER, 'SLOW_CONSUMER');
      return false;
    }

    try {
      conn.socket.sendFrame(serialized);
      return true;
    } catch {
      this.closeConnection(conn, WS_CLOSE_CODES.GOING_AWAY, 'SEND_FAILED');
      return false;
    }
  }

  public closeConnection(conn: HubConnection, code: number, reason: string): void {
    if (conn.state === 'CLOSED') return;
    conn.state = 'CLOSED';
    this.removeConnection(conn);
    try {
      conn.socket.close(code, reason);
    } catch {
      // Ignore already-closed socket errors
    }
  }

  /**
   * Complete Steps 3–9: validate match & cursor, register BEFORE HWM read,
   * replay committed history, drain `liveBuffer` with gap fill/dedup, flip to LIVE.
   */
  public async subscribeWithReplay(
    conn: HubConnection,
    matchIdentifier: string,
    rawSince: string | number | null | undefined
  ): Promise<void> {
    const matchInfo = await this.replaySource.getMatchInfo(matchIdentifier);
    if (!matchInfo) {
      this.sendSafe(conn, { type: 'error', code: 'MATCH_NOT_FOUND', message: 'Match not found' });
      this.closeConnection(conn, WS_CLOSE_CODES.MATCH_NOT_FOUND, 'MATCH_NOT_FOUND');
      return;
    }

    let since = 0;
    if (rawSince !== undefined && rawSince !== null && rawSince !== '') {
      const s = String(rawSince).trim();
      if (!/^\d+$/.test(s)) {
        this.sendSafe(conn, { type: 'error', code: 'INVALID_CURSOR', message: 'Invalid cursor' });
        this.closeConnection(conn, WS_CLOSE_CODES.INVALID_CURSOR, 'INVALID_CURSOR');
        return;
      }
      since = Number(s);
    }

    if (!Number.isSafeInteger(since) || since < 0 || since > matchInfo.latestSequence) {
      this.sendSafe(conn, {
        type: 'error',
        code: 'INVALID_CURSOR',
        message: 'Cursor out of range',
      });
      this.closeConnection(conn, WS_CLOSE_CODES.INVALID_CURSOR, 'INVALID_CURSOR');
      return;
    }

    if (matchInfo.latestSequence - since > this.maxReplayBacklog) {
      this.sendSafe(conn, {
        type: 'error',
        code: 'SNAPSHOT_REQUIRED',
        message: 'Backlog exceeds WebSocket replay limit; use REST replay',
      });
      this.closeConnection(conn, WS_CLOSE_CODES.SNAPSHOT_REQUIRED, 'SNAPSHOT_REQUIRED');
      return;
    }

    // Step 5: Register BEFORE querying HWM so concurrent commits land in liveBuffer
    conn.matchUuid = matchInfo.matchId;
    conn.matchPublicId = matchInfo.publicId;
    conn.state = 'REPLAYING';
    conn.lastSentSeq = since;
    conn.liveBuffer = [];

    let room = this.rooms.get(matchInfo.matchId);
    if (!room) {
      room = new Set<HubConnection>();
      this.rooms.set(matchInfo.matchId, room);
    }
    room.add(conn);

    // Step 6: Acquire HWM after registration
    const latestInfo = await this.replaySource.getMatchInfo(matchInfo.matchId);
    const hwm = latestInfo ? latestInfo.latestSequence : matchInfo.latestSequence;
    if (hwm > (this.roomLastBroadcastSeq.get(matchInfo.matchId) ?? 0)) {
      this.roomLastBroadcastSeq.set(matchInfo.matchId, hwm);
    }

    // Step 7: Bounded historical replay up to HWM
    let cursor = since;
    while (cursor < hwm && conn.state === 'REPLAYING') {
      const batch = await this.replaySource.getEventsRange(
        matchInfo.matchId,
        cursor,
        hwm,
        this.replayBatchSize
      );
      if (batch.length === 0) break;

      for (const evt of batch) {
        if (conn.state !== 'REPLAYING') return;
        if (evt.eventType !== 'delivery.recorded') continue;
        if (evt.sequence <= conn.lastSentSeq) continue;

        const sent = this.sendSafe(conn, {
          type: 'ball',
          matchId: matchInfo.publicId,
          cycleId: evt.cycleId,
          seq: evt.sequence,
          delivery: evt.payload,
        });
        if (!sent) return;
        conn.lastSentSeq = evt.sequence;
        cursor = evt.sequence;
      }

      if (batch.length < this.replayBatchSize) break;
    }

    // Step 8: Drain buffered live events with duplicate suppression and gap fill
    while (conn.liveBuffer.length > 0 && conn.state === 'REPLAYING') {
      conn.liveBuffer.sort((a, b) => a.seq - b.seq);
      const nextEvt = conn.liveBuffer.shift()!;
      if (nextEvt.seq <= conn.lastSentSeq) continue;

      if (nextEvt.seq > conn.lastSentSeq + 1) {
        const missed = await this.replaySource.getEventsRange(
          matchInfo.matchId,
          conn.lastSentSeq,
          nextEvt.seq,
          this.replayBatchSize
        );
        for (const evt of missed) {
          if (conn.state !== 'REPLAYING') return;
          if (evt.eventType !== 'delivery.recorded' || evt.sequence <= conn.lastSentSeq) continue;
          if (
            !this.sendSafe(conn, {
              type: 'ball',
              matchId: matchInfo.publicId,
              cycleId: evt.cycleId,
              seq: evt.sequence,
              delivery: evt.payload,
            })
          ) {
            return;
          }
          conn.lastSentSeq = evt.sequence;
        }
      } else {
        if (!this.sendSafe(conn, nextEvt)) return;
        conn.lastSentSeq = nextEvt.seq;
      }
    }

    // Step 9: Atomic single-tick flip to LIVE
    if (conn.state === 'REPLAYING') {
      conn.state = 'LIVE';
    }
  }

  /**
   * Publish an authoritative committed delivery event to all clients in a match room.
   * Buffers on REPLAYING sockets; detects gaps & suppresses duplicates on LIVE sockets.
   */
  public async publishBallEvent(matchUuid: string, event: OutboundBallEvent): Promise<number> {
    const prev = this.roomLastBroadcastSeq.get(matchUuid) ?? 0;
    if (event.seq > prev) {
      this.roomLastBroadcastSeq.set(matchUuid, event.seq);
    }

    const room = this.rooms.get(matchUuid);
    if (!room || room.size === 0) return 0;

    let delivered = 0;
    for (const conn of Array.from(room)) {
      if (conn.state === 'REPLAYING') {
        if (conn.liveBuffer.length >= this.maxLiveBuffer) {
          this.closeConnection(conn, WS_CLOSE_CODES.REPLAY_OVERFLOW, 'REPLAY_OVERFLOW');
          continue;
        }
        conn.liveBuffer.push(event);
        continue;
      }

      if (conn.state !== 'LIVE') continue;

      if (event.seq <= conn.lastSentSeq) {
        continue; // Duplicate suppression
      }

      if (event.seq > conn.lastSentSeq + 1) {
        // Gap detected -> fill missing committed range from authoritative PostgreSQL history
        const missed = await this.replaySource.getEventsRange(
          matchUuid,
          conn.lastSentSeq,
          event.seq,
          this.replayBatchSize
        );
        for (const m of missed) {
          if (conn.state !== 'LIVE') break;
          if (m.eventType !== 'delivery.recorded' || m.sequence <= conn.lastSentSeq) continue;
          if (
            !this.sendSafe(conn, {
              type: 'ball',
              matchId: conn.matchPublicId ?? event.matchId,
              cycleId: m.cycleId,
              seq: m.sequence,
              delivery: m.payload,
            })
          ) {
            break;
          }
          conn.lastSentSeq = m.sequence;
          delivered++;
        }
      } else {
        if (this.sendSafe(conn, event)) {
          conn.lastSentSeq = event.seq;
          delivered++;
        }
      }
    }

    return delivered;
  }

  /**
   * Periodic per-room tail reconciliation safety net against dropped notifications.
   */
  public async reconcileActiveRooms(): Promise<number> {
    let recovered = 0;
    for (const matchUuid of this.getActiveRoomIds()) {
      const info = await this.replaySource.getMatchInfo(matchUuid);
      if (!info) continue;
      const lastKnown = this.roomLastBroadcastSeq.get(matchUuid) ?? 0;
      if (info.latestSequence <= lastKnown) continue;

      const missed = await this.replaySource.getEventsRange(
        matchUuid,
        lastKnown,
        info.latestSequence,
        this.replayBatchSize
      );
      for (const evt of missed) {
        if (evt.eventType !== 'delivery.recorded') continue;
        await this.publishBallEvent(matchUuid, {
          type: 'ball',
          matchId: info.publicId,
          cycleId: evt.cycleId,
          seq: evt.sequence,
          delivery: evt.payload,
        });
        recovered++;
      }
      this.roomLastBroadcastSeq.set(matchUuid, info.latestSequence);
    }
    return recovered;
  }

  /**
   * Broadcast additive non-ball events (chat, match_status, leaderboard_updated, analyst.insight.v1)
   * to all LIVE subscribers of a match room without advancing `lastSentSeq`.
   */
  public broadcastNonBallEvent(matchUuid: string, event: OutboundWsMessage): number {
    const room = this.rooms.get(matchUuid);
    if (!room || room.size === 0) return 0;
    let delivered = 0;
    for (const conn of Array.from(room)) {
      if (conn.state !== 'LIVE') continue;
      if (this.sendSafe(conn, event)) delivered++;
    }
    return delivered;
  }

  /**
   * Deliver private AI events (Ask the Match / Voice) ONLY to sockets authenticated
   * as `targetUserId` in the specified match room. Never leaks to other fans.
   */
  public sendToUserInRoom(
    matchUuid: string,
    targetUserId: string,
    event: OutboundWsMessage
  ): number {
    if (!targetUserId) return 0;
    const room = this.rooms.get(matchUuid);
    if (!room || room.size === 0) return 0;
    let delivered = 0;
    for (const conn of Array.from(room)) {
      if (conn.state !== 'LIVE') continue;
      if (conn.userId !== targetUserId) continue;
      if (this.sendSafe(conn, event)) delivered++;
    }
    return delivered;
  }

  /**
   * Heartbeat tick: drop connections that missed the prior pong; ping survivors.
   */
  public runHeartbeat(): { pinged: number; terminated: number } {
    let pinged = 0;
    let terminated = 0;
    for (const conn of Array.from(this.connections.values())) {
      if (!conn.isAlive) {
        this.closeConnection(conn, WS_CLOSE_CODES.GOING_AWAY, 'HEARTBEAT_TIMEOUT');
        terminated++;
        continue;
      }
      conn.isAlive = false;
      try {
        conn.socket.ping();
        pinged++;
      } catch {
        this.closeConnection(conn, WS_CLOSE_CODES.GOING_AWAY, 'PING_FAILED');
        terminated++;
      }
    }
    return { pinged, terminated };
  }

  public closeAll(code: number = WS_CLOSE_CODES.GOING_AWAY, reason: string = 'SERVER_SHUTDOWN'): void {
    for (const conn of Array.from(this.connections.values())) {
      this.closeConnection(conn, code, reason);
    }
  }
}
