import { describe, it, expect } from 'vitest';
import {
  SimulatorControlError,
  resolveSimulatorTransition,
  simulateActionSchema,
} from './simulator-control-service';

describe('Simulator control service (Phase 9)', () => {
  it('validates simulator action schema strictly', () => {
    for (const action of ['start', 'pause', 'resume', 'stop', 'status', 'configure']) {
      expect(simulateActionSchema.safeParse({ action }).success).toBe(true);
    }
    expect(simulateActionSchema.safeParse({ action: 'start', intervalMs: 3000, seed: 10 }).success).toBe(true);
    expect(simulateActionSchema.safeParse({ action: 'start', intervalMs: 100 }).success).toBe(false);
    expect(simulateActionSchema.safeParse({ action: 'destroy' }).success).toBe(false);
    expect(simulateActionSchema.safeParse({ action: 'start', extra: true }).success).toBe(false);
  });

  it('enforces legal state transitions and idempotency', () => {
    expect(resolveSimulatorTransition('idle', 'status')).toEqual({
      next: 'idle',
      changed: false,
      incrementGeneration: false,
    });
    expect(resolveSimulatorTransition('idle', 'stop')).toEqual({
      next: 'idle',
      changed: false,
      incrementGeneration: false,
    });
    expect(resolveSimulatorTransition('active', 'stop')).toEqual({
      next: 'idle',
      changed: true,
      incrementGeneration: true,
    });
    expect(resolveSimulatorTransition('paused', 'stop')).toEqual({
      next: 'idle',
      changed: true,
      incrementGeneration: true,
    });
    expect(resolveSimulatorTransition('idle', 'start')).toEqual({
      next: 'active',
      changed: true,
      incrementGeneration: true,
    });
    expect(resolveSimulatorTransition('active', 'start')).toEqual({
      next: 'active',
      changed: false,
      incrementGeneration: false,
    });
    expect(resolveSimulatorTransition('active', 'pause')).toEqual({
      next: 'paused',
      changed: true,
      incrementGeneration: false,
    });
    expect(resolveSimulatorTransition('paused', 'pause')).toEqual({
      next: 'paused',
      changed: false,
      incrementGeneration: false,
    });
    expect(resolveSimulatorTransition('paused', 'resume')).toEqual({
      next: 'active',
      changed: true,
      incrementGeneration: true,
    });
    expect(resolveSimulatorTransition('active', 'resume')).toEqual({
      next: 'active',
      changed: false,
      incrementGeneration: false,
    });
  });

  it('rejects invalid state transitions with 409', () => {
    expect(() => resolveSimulatorTransition('paused', 'start')).toThrow(SimulatorControlError);
    expect(() => resolveSimulatorTransition('idle', 'pause')).toThrow(SimulatorControlError);
    expect(() => resolveSimulatorTransition('idle', 'resume')).toThrow(SimulatorControlError);
  });
});
