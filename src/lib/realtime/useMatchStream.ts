'use client';

import { useEffect, useRef, useState } from 'react';
import type { BallEventPayload } from '@/types/api';

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface ChatStreamMessage {
  id: string;
  userId: string;
  displayName: string;
  text: string;
  createdAt: string;
}

export interface CommentaryStreamMessage {
  id: string;
  eventSequence: number;
  deliveryId: string;
  deliverySequence: number;
  batchStartSequence: number;
  batchEndSequence: number;
  deliveryCount: number;
  over: number;
  trigger: string;
  headline: string;
  text: string;
  category: string;
  tone: string;
  language: string;
  createdAt: string;
}

export interface AnalystStreamEvent {
  action: 'created' | 'updated' | 'stale';
  analysisId: string;
  analysisType: string;
  title: string;
  summary: string;
  importance: string;
  snapshotSequence: number;
  timestamp: string;
}

export interface DemoSessionStreamEvent {
  eventType: string;
  sessionId: string;
  shortRef: string;
  sessionNumber: number;
  demoSlot: string;
  matchId: string;
  cycleId: string;
  status: string;
  failureReason: string | null;
  timestamp: string;
}

interface UseMatchStreamOptions {
  matchId: string;
  initialSeq: number;
  enabled: boolean;
  onBall: (seq: number, delivery: BallEventPayload) => void;
  onChat: (message: ChatStreamMessage) => void;
  onCommentary: (message: CommentaryStreamMessage) => void;
  onAnalystInsight?: (event: AnalystStreamEvent) => void;
  onDemoSession?: (event: DemoSessionStreamEvent) => void;
  onLeaderboardUpdated: () => void;
  onMatchStatus: (status: string) => void;
}

/**
 * Browser WebSocket client hook connected to the standalone realtime server (`/ws`).
 * - Never puts JWTs in query strings.
 * - Strictly deduplicates & orders ball events via `lastAppliedSeqRef`.
 * - Reconnects automatically with bounded exponential backoff + jitter and replays missed seqs.
 * - Sends `unsubscribe` and closes cleanly on unmount (zero React strict-mode leaks).
 */
export function useMatchStream(options: UseMatchStreamOptions): {
  connectionState: StreamConnectionState;
  lastAppliedSeq: number;
} {
  const [connectionState, setConnectionState] = useState<StreamConnectionState>('offline');
  const [lastAppliedSeq, setLastAppliedSeq] = useState<number>(options.initialSeq);
  const lastSeqRef = useRef<number>(options.initialSeq);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  useEffect(() => {
    if (options.initialSeq > lastSeqRef.current) {
      lastSeqRef.current = options.initialSeq;
      setLastAppliedSeq(options.initialSeq);
    }
  }, [options.initialSeq]);

  useEffect(() => {
    if (!options.enabled || !options.matchId) {
      setConnectionState('offline');
      return;
    }

    const baseWsUrl =
      process.env.NEXT_PUBLIC_WS_URL ||
      (typeof window !== 'undefined'
        ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:4001/ws`
        : 'ws://localhost:4001/ws');

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      const sep = baseWsUrl.includes('?') ? '&' : '?';
      const url = `${baseWsUrl}${sep}matchId=${encodeURIComponent(options.matchId)}&since=${lastSeqRef.current}`;

      try {
        socket = new WebSocket(url, ['krikbuzz.v1']);
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        if (disposed) {
          socket?.close(1000, 'UNMOUNT');
          return;
        }
        attempt = 0;
        setConnectionState('live');
      };

      socket.onmessage = evt => {
        if (disposed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(evt.data));
        } catch {
          return;
        }

        if (msg.type === 'ball') {
          const seq = Number(msg.seq);
          if (!Number.isInteger(seq) || seq <= lastSeqRef.current) return; // duplicate suppression
          lastSeqRef.current = seq;
          setLastAppliedSeq(seq);
          callbacksRef.current.onBall(seq, (msg.delivery ?? {}) as BallEventPayload);
        } else if (msg.type === 'chat' && msg.message && typeof msg.message === 'object') {
          const m = msg.message as Record<string, unknown>;
          callbacksRef.current.onChat({
            id: String(m.id ?? ''),
            userId: String(m.userId ?? ''),
            displayName: String(m.displayName ?? 'Fan'),
            text: String(m.text ?? ''),
            createdAt: String(m.createdAt ?? new Date().toISOString()),
          });
        } else if (msg.type === 'commentary.v1') {
          const eventSequence = Number(msg.eventSequence);
          if (!Number.isSafeInteger(eventSequence) || eventSequence < 1 || typeof msg.commentary !== 'string') return;
          callbacksRef.current.onCommentary({
            id: String(msg.commentaryId ?? ''),
            eventSequence,
            deliveryId: String(msg.deliveryId ?? ''),
            deliverySequence: Number(msg.deliverySequence ?? 0),
            batchStartSequence: Number(msg.batchStartSequence ?? msg.deliverySequence ?? 0),
            batchEndSequence: Number(msg.batchEndSequence ?? msg.deliverySequence ?? 0),
            deliveryCount: Number(msg.deliveryCount ?? 1),
            over: Number(msg.over ?? 0),
            trigger: String(msg.trigger ?? 'normal'),
            headline: String(msg.headline ?? 'Match update'),
            text: msg.commentary,
            category: String(msg.category ?? 'general'),
            tone: String(msg.tone ?? 'neutral'),
            language: String(msg.language ?? 'en'),
            createdAt: String(msg.timestamp ?? new Date().toISOString()),
          });
        } else if (msg.type === 'analyst.insight.v1') {
          callbacksRef.current.onAnalystInsight?.({
            action:
              msg.action === 'updated' || msg.action === 'stale' ? msg.action : 'created',
            analysisId: String(msg.analysisId ?? ''),
            analysisType: String(msg.analysisType ?? 'live_analysis'),
            title: String(msg.title ?? 'Match analysis'),
            summary: String(msg.summary ?? ''),
            importance: String(msg.importance ?? 'normal'),
            snapshotSequence: Number(msg.snapshotSequence ?? 0),
            timestamp: String(msg.timestamp ?? new Date().toISOString()),
          });
        } else if (msg.type === 'demo.session.v1') {
          callbacksRef.current.onDemoSession?.({
            eventType: String(msg.eventType ?? ''),
            sessionId: String(msg.sessionId ?? ''),
            shortRef: String(msg.shortRef ?? ''),
            sessionNumber: Number(msg.sessionNumber ?? 0),
            demoSlot: String(msg.demoSlot ?? 'primary'),
            matchId: String(msg.matchId ?? ''),
            cycleId: String(msg.cycleId ?? ''),
            status: String(msg.status ?? ''),
            failureReason:
              typeof msg.failureReason === 'string' ? msg.failureReason : null,
            timestamp: String(msg.timestamp ?? new Date().toISOString()),
          });
        } else if (msg.type === 'leaderboard_updated') {
          callbacksRef.current.onLeaderboardUpdated();
        } else if (msg.type === 'match_status') {
          callbacksRef.current.onMatchStatus(String(msg.status ?? ''));
        }
      };

      socket.onerror = () => {
        // onclose will trigger reconnect cleanly
      };

      socket.onclose = event => {
        if (disposed) return;
        if (event.code === 4004) {
          // Match does not exist — stop retrying
          setConnectionState('offline');
          return;
        }
        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      setConnectionState('reconnecting');
      const base = Math.min(15_000, 1000 * Math.pow(2, attempt));
      const jitter = Math.round((Math.random() * 0.4 - 0.2) * base);
      attempt = Math.min(attempt + 1, 6);
      retryTimer = setTimeout(connect, Math.max(500, base + jitter));
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(JSON.stringify({ type: 'unsubscribe' }));
          socket.close(1000, 'UNMOUNT');
        } catch {
          // Ignore close errors
        }
      } else if (socket && socket.readyState === WebSocket.CONNECTING) {
        socket.close(1000, 'UNMOUNT');
      }
      socket = null;
    };
  }, [options.enabled, options.matchId]);

  return { connectionState, lastAppliedSeq };
}
