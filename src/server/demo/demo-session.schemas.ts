import { z } from 'zod';
import {
  DEFAULT_SIMULATOR_INTERVAL_MS,
  MAX_SIMULATOR_INTERVAL_MS,
  MIN_SIMULATOR_INTERVAL_MS,
} from '@/cricket/simulator/config';

export const DEMO_SLOT_PRIMARY = 'primary';

export const demoSessionStatusSchema = z.enum([
  'created',
  'starting',
  'running',
  'stopping',
  'stopped',
  'completed',
  'failed',
]);

export type DemoSessionStatus = z.infer<typeof demoSessionStatusSchema>;

export const startDemoSessionSchema = z
  .object({
    matchId: z.string().trim().min(1).max(120).optional(),
    demoSlot: z.string().trim().regex(/^[a-z0-9_-]{1,40}$/i).default(DEMO_SLOT_PRIMARY),
    intervalMs: z
      .number()
      .int()
      .min(MIN_SIMULATOR_INTERVAL_MS)
      .max(MAX_SIMULATOR_INTERVAL_MS)
      .optional(),
    seed: z.number().int().min(1).max(2_147_483_646).optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const stopDemoSessionSchema = z
  .object({
    sessionId: z.string().uuid().optional(),
    demoSlot: z.string().trim().regex(/^[a-z0-9_-]{1,40}$/i).default(DEMO_SLOT_PRIMARY),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

export const restartDemoSessionSchema = z
  .object({
    matchId: z.string().trim().min(1).max(120).optional(),
    demoSlot: z.string().trim().regex(/^[a-z0-9_-]{1,40}$/i).default(DEMO_SLOT_PRIMARY),
    intervalMs: z
      .number()
      .int()
      .min(MIN_SIMULATOR_INTERVAL_MS)
      .max(MAX_SIMULATOR_INTERVAL_MS)
      .optional(),
    seed: z.number().int().min(1).max(2_147_483_646).optional(),
    idempotencyKey: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type StartDemoSessionInput = z.infer<typeof startDemoSessionSchema>;
export type StopDemoSessionInput = z.infer<typeof stopDemoSessionSchema>;
export type RestartDemoSessionInput = z.infer<typeof restartDemoSessionSchema>;

export interface DemoSessionView {
  id: string;
  shortRef: string;
  demoSlot: string;
  matchId: string; // public_id (e.g. 'demo')
  matchUuid: string;
  matchName: string;
  matchFormat: string;
  matchStatus: string;
  cycleId: string;
  cycleNumber: number | null;
  sessionNumber: number;
  status: DemoSessionStatus;
  ownershipGeneration: number;
  failureReason: string | null;
  intervalMs: number;
  inningsNumber: number | null;
  score: { runs: number; wickets: number; overs: string } | null;
  startedAt: string | null;
  stoppedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DemoSessionMutationResult {
  session: DemoSessionView;
  deduplicated: boolean;
  previousSessionId?: string | null;
}

export function normalizeDemoConfig(input?: { intervalMs?: number; seed?: number }) {
  return {
    intervalMs: input?.intervalMs ?? DEFAULT_SIMULATOR_INTERVAL_MS,
    seed: input?.seed ?? Math.floor(Math.random() * 1_000_000) + 1,
  };
}

export class DemoSessionError extends Error {
  constructor(
    public readonly code:
      | 'NOT_FOUND'
      | 'NOT_ELIGIBLE'
      | 'INVALID_STATE_TRANSITION'
      | 'ALREADY_ACTIVE'
      | 'FORBIDDEN'
      | 'CONFLICT',
    public readonly status: 403 | 404 | 409 | 422,
    message: string
  ) {
    super(message);
    this.name = 'DemoSessionError';
  }
}
