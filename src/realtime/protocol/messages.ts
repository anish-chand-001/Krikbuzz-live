import { z } from 'zod';

/**
 * Canonical WebSocket close codes aligned to
 * docs/realtime/REALTIME_AND_WEBSOCKET_SPECIFICATION.md §4.
 */
export const WS_CLOSE_CODES = {
  NORMAL: 1000,
  GOING_AWAY: 1001,
  TRY_AGAIN_LATER: 1013,
  UNAUTHORIZED: 4001,
  INVALID_CURSOR: 4002,
  MATCH_NOT_FOUND: 4004,
  CURSOR_EXPIRED: 4008,
  SNAPSHOT_REQUIRED: 4009,
  REPLAY_OVERFLOW: 4009,
  SLOW_CONSUMER: 4010,
} as const;

export const MAX_INBOUND_FRAME_BYTES = 4096;
export const MAX_LIVE_BUFFER_EVENTS = 256;
export const MAX_WS_REPLAY_BACKLOG = 500;
export const MAX_CONNECTIONS_PER_USER = 5;
export const MAX_CONNECTIONS_PER_IP = 20;
export const MAX_CONNECTIONS_GLOBAL = 2000;
export const AUTH_FRAME_TIMEOUT_MS = 5000;

export const inboundMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth'),
    token: z.string().min(1).max(2048),
  }),
  z.object({
    type: z.literal('ping'),
    ts: z.number().int().optional(),
  }),
  z.object({
    type: z.literal('unsubscribe'),
  }),
]);

export type InboundWsMessage = z.infer<typeof inboundMessageSchema>;

export interface OutboundBallEvent {
  type: 'ball';
  matchId: string; // publicId or UUID matching room subscription
  cycleId: string;
  seq: number;
  delivery: Record<string, unknown>;
}

export interface OutboundCycleStartedEvent {
  type: 'cycle_started';
  matchId: string;
  cycleId: string;
  cycleNumber: number;
  lastSeq: number;
}

export interface OutboundMatchStatusEvent {
  type: 'match_status';
  matchId: string;
  cycleId: string | null;
  status: string;
}

export interface OutboundPongEvent {
  type: 'pong';
  ts: number;
}

export interface OutboundErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

export interface OutboundChatEvent {
  type: 'chat';
  matchId: string;
  message: Record<string, unknown>;
}

export interface OutboundLeaderboardUpdatedEvent {
  type: 'leaderboard_updated';
  matchId: string;
  payload: Record<string, unknown>;
}

export interface OutboundCommentaryEvent {
  type: 'commentary.v1';
  matchId: string;
  commentaryId: string;
  eventSequence: number;
  deliveryId: string;
  deliverySequence: number;
  batchStartSequence: number;
  batchEndSequence: number;
  deliveryCount: number;
  trigger: string;
  headline: string;
  commentary: string;
  category: string;
  tone: string;
  language: string;
  timestamp: string;
}

export interface OutboundAnalystInsightEvent {
  type: 'analyst.insight.v1';
  action: 'created' | 'updated' | 'stale';
  matchId: string;
  analysisId: string;
  analysisType: string;
  title: string;
  summary: string;
  importance: string;
  snapshotSequence: number;
  contextVersion: string;
  supersededIds: string[];
  timestamp: string;
}

export interface OutboundPrivateUserEvent {
  type:
    | 'ask_match.message.completed'
    | 'voice.transcription.completed'
    | 'voice.response.completed'
    | 'voice.response.failed';
  matchId: string;
  payload: Record<string, unknown>;
}

export interface OutboundDemoSessionEvent {
  type: 'demo.session.v1';
  eventType:
    | 'demo.session.created'
    | 'demo.session.started'
    | 'demo.session.stopping'
    | 'demo.session.stopped'
    | 'demo.session.completed'
    | 'demo.session.failed';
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

export type OutboundWsMessage =
  | OutboundBallEvent
  | OutboundChatEvent
  | OutboundLeaderboardUpdatedEvent
  | OutboundCommentaryEvent
  | OutboundAnalystInsightEvent
  | OutboundDemoSessionEvent
  | OutboundPrivateUserEvent
  | OutboundCycleStartedEvent
  | OutboundMatchStatusEvent
  | OutboundPongEvent
  | OutboundErrorEvent;

export function parseInboundFrame(raw: Buffer | string): InboundWsMessage | null {
  const text = typeof raw === 'string' ? raw : raw.toString('utf8');
  if (Buffer.byteLength(text, 'utf8') > MAX_INBOUND_FRAME_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const result = inboundMessageSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

/**
 * Parse Bearer JWT from `Sec-WebSocket-Protocol: krikbuzz.v1, bearer.<jwt>`.
 * Never reads tokens from URL query strings.
 */
export function extractSubprotocolToken(header?: string | string[] | null): string | null {
  if (!header) return null;
  const raw = Array.isArray(header) ? header.join(',') : header;
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (trimmed.startsWith('bearer.') && trimmed.length > 'bearer.'.length) {
      return trimmed.slice('bearer.'.length);
    }
  }
  return null;
}
