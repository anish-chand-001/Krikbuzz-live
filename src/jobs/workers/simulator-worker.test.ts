import { describe, it, expect } from 'vitest';
import { generateDeterministicBall } from './simulator-worker';

describe('Deterministic demo simulator worker (Phase 9)', () => {
  it('generates reproducible sequences for identical step inputs', () => {
    const runA = Array.from({ length: 40 }, (_, i) => generateDeterministicBall(i + 1, false));
    const runB = Array.from({ length: 40 }, (_, i) => generateDeterministicBall(i + 1, false));
    expect(runA).toEqual(runB);
  });

  it('produces only valid cricket delivery combinations and never bowls a wicket on a free hit', () => {
    for (let step = 1; step <= 200; step++) {
      const normal = generateDeterministicBall(step, false);
      expect(normal.extras.wides + normal.extras.no_balls > 0).toBe(!normal.isLegal);
      expect(normal.extras.wides > 0 && normal.extras.no_balls > 0).toBe(false);

      const freeHit = generateDeterministicBall(step, true);
      expect(freeHit.isWicket).toBe(false);
    }
  });
});
