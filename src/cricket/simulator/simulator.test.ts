import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SIMULATOR_INTERVAL_MS,
  MAX_SIMULATOR_INTERVAL_MS,
  MIN_SIMULATOR_INTERVAL_MS,
  resolveSimulatorConfig,
} from './config';
import { determineInningsPhase, generateProposedDelivery } from './delivery-generator';
import { ODI_FORMAT, T10_FORMAT, T20_FORMAT, TEST_FORMAT } from '../domain/FormatConfig';

describe('Phase 2 — 3-second configurable deterministic simulator', () => {
  it('defaults to 3000ms and clamps/rejects unsafe intervals', () => {
    expect(resolveSimulatorConfig().intervalMs).toBe(DEFAULT_SIMULATOR_INTERVAL_MS);
    expect(DEFAULT_SIMULATOR_INTERVAL_MS).toBe(3000);
    expect(() => resolveSimulatorConfig({ intervalMs: MIN_SIMULATOR_INTERVAL_MS - 1 })).toThrow();
    expect(() => resolveSimulatorConfig({ intervalMs: MAX_SIMULATOR_INTERVAL_MS + 1 })).toThrow();
    expect(resolveSimulatorConfig({ intervalMs: 2500, seed: 99 }).seed).toBe(99);
  });

  it('classifies innings phases correctly across formats', () => {
    expect(determineInningsPhase(1, T20_FORMAT)).toBe('powerplay');
    expect(determineInningsPhase(10, T20_FORMAT)).toBe('middle');
    expect(determineInningsPhase(18, T20_FORMAT)).toBe('death');
    expect(determineInningsPhase(45, ODI_FORMAT)).toBe('death');
    expect(determineInningsPhase(2, T10_FORMAT)).toBe('powerplay');
    expect(determineInningsPhase(50, TEST_FORMAT)).toBe('test');
  });

  it('generates reproducible sequences with valid cricket invariants and respects free hits', () => {
    const seqA = Array.from({ length: 120 }, (_, i) =>
      generateProposedDelivery({
        seed: 777,
        step: i + 1,
        formatConfig: T20_FORMAT,
        overNumber: Math.floor(i / 6) + 1,
        wicketsDown: i % 8,
        isFreeHit: false,
      })
    );
    const seqB = Array.from({ length: 120 }, (_, i) =>
      generateProposedDelivery({
        seed: 777,
        step: i + 1,
        formatConfig: T20_FORMAT,
        overNumber: Math.floor(i / 6) + 1,
        wicketsDown: i % 8,
        isFreeHit: false,
      })
    );
    expect(seqA).toEqual(seqB);

    for (const d of seqA) {
      expect(d.extras.wides > 0 && d.extras.no_balls > 0).toBe(false);
      expect(d.extras.wides + d.extras.no_balls > 0).toBe(!d.isLegal);
    }

    for (let step = 1; step <= 200; step++) {
      const fh = generateProposedDelivery({
        seed: 777,
        step,
        formatConfig: T20_FORMAT,
        overNumber: 1,
        wicketsDown: 0,
        isFreeHit: true,
      });
      expect(fh.wicketKind).toBeNull();
    }
  });
});
