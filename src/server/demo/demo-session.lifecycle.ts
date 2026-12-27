import { DemoSessionError, type DemoSessionStatus } from './demo-session.schemas';

/**
 * Pure explicit state machine for Demo Session lifecycle.
 * Terminal sessions (`stopped`, `completed`, `failed`) can never transition back to active;
 * restarting creates a brand-new session & match cycle preserving all prior history.
 */
export const ACTIVE_DEMO_STATUSES: ReadonlyArray<DemoSessionStatus> = [
  'created',
  'starting',
  'running',
  'stopping',
];

export const TERMINAL_DEMO_STATUSES: ReadonlyArray<DemoSessionStatus> = [
  'stopped',
  'completed',
  'failed',
];

const ALLOWED_TRANSITIONS: Record<DemoSessionStatus, ReadonlySet<DemoSessionStatus>> = {
  created: new Set(['starting', 'failed', 'stopped']),
  starting: new Set(['running', 'failed', 'stopping', 'stopped']),
  running: new Set(['stopping', 'completed', 'failed']),
  stopping: new Set(['stopped', 'failed']),
  stopped: new Set(),
  completed: new Set(),
  failed: new Set(),
};

export function isActiveDemoStatus(status: string): status is DemoSessionStatus {
  return (ACTIVE_DEMO_STATUSES as ReadonlyArray<string>).includes(status);
}

export function isTerminalDemoStatus(status: string): status is DemoSessionStatus {
  return (TERMINAL_DEMO_STATUSES as ReadonlyArray<string>).includes(status);
}

export function canTransitionDemoStatus(
  from: DemoSessionStatus,
  to: DemoSessionStatus
): boolean {
  return ALLOWED_TRANSITIONS[from]?.has(to) ?? false;
}

export function assertDemoTransition(
  from: DemoSessionStatus,
  to: DemoSessionStatus
): void {
  if (!canTransitionDemoStatus(from, to)) {
    throw new DemoSessionError(
      'INVALID_STATE_TRANSITION',
      409,
      `Illegal demo session transition: ${from} → ${to}`
    );
  }
}
