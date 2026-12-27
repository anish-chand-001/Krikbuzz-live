import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { demoSessions, matches } from '@/database/schema';
import {
  assertDemoTransition,
  canTransitionDemoStatus,
  isActiveDemoStatus,
  isTerminalDemoStatus,
} from './demo-session.lifecycle';
import { assertEligibleDemoMatch, isEligibleDemoMatch } from './demo-session.policy';
import {
  DemoSessionError,
  normalizeDemoConfig,
  restartDemoSessionSchema,
  startDemoSessionSchema,
  stopDemoSessionSchema,
} from './demo-session.schemas';
import { DEFAULT_SIMULATOR_INTERVAL_MS } from '@/cricket/simulator/config';

describe('demo-session.lifecycle — state machine', () => {
  it('allows canonical start, stop, complete, and fail transitions', () => {
    expect(canTransitionDemoStatus('created', 'starting')).toBe(true);
    expect(canTransitionDemoStatus('starting', 'running')).toBe(true);
    expect(canTransitionDemoStatus('running', 'stopping')).toBe(true);
    expect(canTransitionDemoStatus('stopping', 'stopped')).toBe(true);
    expect(canTransitionDemoStatus('running', 'completed')).toBe(true);
    expect(canTransitionDemoStatus('starting', 'failed')).toBe(true);
    expect(canTransitionDemoStatus('running', 'failed')).toBe(true);
  });

  it('rejects illegal reactivation of terminal sessions and duplicate starting', () => {
    expect(canTransitionDemoStatus('stopped', 'running')).toBe(false);
    expect(canTransitionDemoStatus('completed', 'running')).toBe(false);
    expect(canTransitionDemoStatus('failed', 'running')).toBe(false);
    expect(canTransitionDemoStatus('running', 'starting')).toBe(false);
    expect(() => assertDemoTransition('stopped', 'running')).toThrow(DemoSessionError);
    expect(() => assertDemoTransition('completed', 'starting')).toThrow(DemoSessionError);
  });

  it('classifies active vs terminal statuses cleanly', () => {
    for (const s of ['created', 'starting', 'running', 'stopping'] as const) {
      expect(isActiveDemoStatus(s)).toBe(true);
      expect(isTerminalDemoStatus(s)).toBe(false);
    }
    for (const s of ['stopped', 'completed', 'failed'] as const) {
      expect(isActiveDemoStatus(s)).toBe(false);
      expect(isTerminalDemoStatus(s)).toBe(true);
    }
  });
});

describe('demo-session.policy — explicit match eligibility', () => {
  const base = { id: '00000000-0000-0000-0000-000000000001', publicId: 'demo' };

  it('accepts ONLY matches with source === "simulator" AND isDemo === true', () => {
    expect(isEligibleDemoMatch({ ...base, source: 'simulator', isDemo: true })).toBe(true);
    expect(isEligibleDemoMatch({ ...base, source: 'simulator', isDemo: false })).toBe(false);
    expect(isEligibleDemoMatch({ ...base, source: 'provider', isDemo: true })).toBe(false);
    expect(isEligibleDemoMatch({ ...base, source: 'provider', isDemo: false })).toBe(false);
    expect(isEligibleDemoMatch(null)).toBe(false);
    expect(isEligibleDemoMatch(undefined)).toBe(false);
  });

  it('throws 404 for missing match and 422 for non-demo or provider match', () => {
    try {
      assertEligibleDemoMatch(null);
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(DemoSessionError);
      expect((e as DemoSessionError).status).toBe(404);
    }

    try {
      assertEligibleDemoMatch({ ...base, publicId: 'real-1', source: 'provider', isDemo: false });
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(DemoSessionError);
      expect((e as DemoSessionError).status).toBe(422);
    }

    try {
      assertEligibleDemoMatch({ ...base, publicId: 'upcoming-t20', source: 'simulator', isDemo: false });
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(DemoSessionError);
      expect((e as DemoSessionError).status).toBe(422);
    }
  });
});

describe('demo-session.schemas — validation & defaults', () => {
  it('rejects unknown fields via .strict() (prevents client-supplied role/isDemo)', () => {
    expect(startDemoSessionSchema.safeParse({ isAdmin: true }).success).toBe(false);
    expect(startDemoSessionSchema.safeParse({ isDemo: true }).success).toBe(false);
    expect(stopDemoSessionSchema.safeParse({ role: 'admin' }).success).toBe(false);
    expect(restartDemoSessionSchema.safeParse({ sessionStatus: 'running' }).success).toBe(false);
  });

  it('applies safe defaults and validates interval bounds', () => {
    const parsed = startDemoSessionSchema.parse({});
    expect(parsed.demoSlot).toBe('primary');

    const cfg = normalizeDemoConfig();
    expect(cfg.intervalMs).toBe(DEFAULT_SIMULATOR_INTERVAL_MS);
    expect(cfg.seed).toBeGreaterThanOrEqual(1);

    expect(startDemoSessionSchema.safeParse({ intervalMs: 50 }).success).toBe(false);
    expect(startDemoSessionSchema.safeParse({ intervalMs: 600_000 }).success).toBe(false);
  });
});

describe('demo_sessions schema invariants', () => {
  it('declares is_demo on matches and unique/check constraints on demo_sessions', () => {
    const matchesCfg = getTableConfig(matches);
    expect(matchesCfg.columns.map(c => c.name)).toContain('is_demo');

    const cfg = getTableConfig(demoSessions);
    const uniqueNames = cfg.uniqueConstraints.map(u => u.name);
    expect(uniqueNames).toContain('demo_sessions_slot_number_unique');
    expect(uniqueNames).toContain('demo_sessions_started_by_idemp_unique');

    const indexNames = cfg.indexes.map(i => i.config.name);
    expect(indexNames).toContain('demo_sessions_one_active_slot_idx');

    const checkNames = cfg.checks.map(c => c.name);
    expect(checkNames).toContain('demo_sessions_status_valid');
    expect(checkNames).toContain('demo_sessions_number_positive');
    expect(checkNames).toContain('demo_sessions_gen_non_neg');
  });
});
