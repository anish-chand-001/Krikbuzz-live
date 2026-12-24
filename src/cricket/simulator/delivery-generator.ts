/**
 * Pure, deterministic, phase- and context-aware cricket delivery generator.
 * ZERO I/O DEPENDENCIES. Produces *proposed* delivery inputs only — every delivery
 * MUST pass through the authoritative cricket engine and transactional delivery service.
 */

import type { WicketKind } from '../domain/Wicket';
import type { FormatConfig } from '../domain/FormatConfig';
import { T20_FORMAT } from '../domain/FormatConfig';

export type InningsPhase = 'powerplay' | 'middle' | 'death' | 'test';

export interface GeneratorContext {
  seed: number;
  step: number;
  formatConfig?: FormatConfig;
  overNumber: number; // 1-based
  wicketsDown: number;
  isFreeHit: boolean;
  runsNeeded?: number | null;
  ballsRemaining?: number | null;
  batterSkill?: number; // 0.5..1.5 (1.0 neutral)
  bowlerSkill?: number; // 0.5..1.5 (1.0 neutral)
}

export interface ProposedDelivery {
  runsBatter: number;
  extras: {
    wides: number;
    no_balls: number;
    byes: number;
    leg_byes: number;
    penalty_runs: number;
  };
  isLegal: boolean;
  deliveryType: string;
  wicketKind: WicketKind | null;
}

export function determineInningsPhase(
  overNumber: number,
  formatConfig: FormatConfig = T20_FORMAT
): InningsPhase {
  if (formatConfig.maxOvers === null) return 'test';
  const ratio = overNumber / formatConfig.maxOvers;
  if (ratio <= 0.3) return 'powerplay';
  if (ratio <= 0.75) return 'middle';
  return 'death';
}

function deterministicFloat(seed: number, step: number): number {
  let x = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(step + 1, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x2c1b3c6d) >>> 0;
  x ^= x >>> 12;
  x = Math.imul(x, 0x297a2d39) >>> 0;
  x ^= x >>> 15;
  return (x >>> 0) / 4_294_967_296;
}

const DISMISSAL_POOL: ReadonlyArray<WicketKind> = [
  'caught',
  'caught',
  'caught',
  'bowled',
  'bowled',
  'lbw',
  'stumped',
  'run_out',
  'hit_wicket',
];

/**
 * Generate a realistic, reproducible proposed delivery for any format & match situation.
 */
export function generateProposedDelivery(ctx: GeneratorContext): ProposedDelivery {
  const format = ctx.formatConfig ?? T20_FORMAT;
  const phase = determineInningsPhase(ctx.overNumber, format);
  const batter = Math.min(1.5, Math.max(0.5, ctx.batterSkill ?? 1));
  const bowler = Math.min(1.5, Math.max(0.5, ctx.bowlerSkill ?? 1));
  const r = deterministicFloat(ctx.seed, ctx.step);
  const r2 = deterministicFloat(ctx.seed + 7919, ctx.step * 3 + 1);

  const zero = { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0 };

  // Base weights: [dot, 1, 2, 3, 4, 6, wide, noBall, bye, legBye, wicket]
  let w =
    phase === 'powerplay'
      ? [28, 28, 8, 2, 16, 6, 3, 1.5, 0.5, 1, 6]
      : phase === 'death'
        ? [20, 26, 10, 2, 16, 12, 4, 2, 0.5, 0.5, 7]
        : phase === 'test'
          ? [56, 20, 6, 1.5, 9, 1, 1, 1, 0.5, 1, 3]
          : [30, 34, 9, 2, 11, 5, 2.5, 1, 0.5, 1, 4];

  // Pressure adjustment when chasing aggressively
  if (
    ctx.runsNeeded !== undefined &&
    ctx.runsNeeded !== null &&
    ctx.ballsRemaining &&
    ctx.ballsRemaining > 0
  ) {
    const rrr = ctx.runsNeeded / (ctx.ballsRemaining / format.ballsPerOver);
    if (rrr > 10) {
      w[0] *= 0.8;
      w[4] *= 1.25;
      w[5] *= 1.4;
      w[10] *= 1.3;
    }
  }

  // Skill modifiers
  w[4] *= batter / bowler;
  w[5] *= batter / bowler;
  w[10] *= bowler / batter;

  // Tail-enders score fewer boundaries and lose wickets faster
  if (ctx.wicketsDown >= 7) {
    w[4] *= 0.65;
    w[5] *= 0.5;
    w[10] *= 1.35;
  }

  // Free hit disallows bowler-credited dismissals
  if (ctx.isFreeHit) {
    w[10] = 0;
  }

  const total = w.reduce((a, b) => a + b, 0);
  let pick = r * total;
  let bucket = 0;
  for (let i = 0; i < w.length; i++) {
    pick -= w[i];
    if (pick <= 0) {
      bucket = i;
      break;
    }
  }

  switch (bucket) {
    case 0:
      return { runsBatter: 0, extras: zero, isLegal: true, deliveryType: 'standard', wicketKind: null };
    case 1:
      return { runsBatter: 1, extras: zero, isLegal: true, deliveryType: 'standard', wicketKind: null };
    case 2:
      return { runsBatter: 2, extras: zero, isLegal: true, deliveryType: 'standard', wicketKind: null };
    case 3:
      return { runsBatter: 3, extras: zero, isLegal: true, deliveryType: 'standard', wicketKind: null };
    case 4:
      return { runsBatter: 4, extras: zero, isLegal: true, deliveryType: 'boundary_four', wicketKind: null };
    case 5:
      return { runsBatter: 6, extras: zero, isLegal: true, deliveryType: 'boundary_six', wicketKind: null };
    case 6:
      return {
        runsBatter: 0,
        extras: { ...zero, wides: 1 },
        isLegal: false,
        deliveryType: 'wide',
        wicketKind: null,
      };
    case 7:
      return {
        runsBatter: 0,
        extras: { ...zero, no_balls: 1 },
        isLegal: false,
        deliveryType: 'no_ball',
        wicketKind: null,
      };
    case 8:
      return {
        runsBatter: 0,
        extras: { ...zero, byes: 1 },
        isLegal: true,
        deliveryType: 'bye',
        wicketKind: null,
      };
    case 9:
      return {
        runsBatter: 0,
        extras: { ...zero, leg_byes: 1 },
        isLegal: true,
        deliveryType: 'leg_bye',
        wicketKind: null,
      };
    default: {
      const kind = DISMISSAL_POOL[Math.floor(r2 * DISMISSAL_POOL.length)] ?? 'caught';
      return {
        runsBatter: 0,
        extras: zero,
        isLegal: true,
        deliveryType: 'wicket',
        wicketKind: kind,
      };
    }
  }
}
