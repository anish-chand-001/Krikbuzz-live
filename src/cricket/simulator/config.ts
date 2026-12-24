import { z } from 'zod';

/**
 * Centralized simulator timing & reliability configuration.
 * Never hardcode 3000ms across unrelated modules.
 */
export const DEFAULT_SIMULATOR_INTERVAL_MS = 3000;
export const MIN_SIMULATOR_INTERVAL_MS = 500;
export const MAX_SIMULATOR_INTERVAL_MS = 60_000;
export const DEFAULT_SIMULATOR_LEASE_SECONDS = 30;
export const DEFAULT_MAX_CONSECUTIVE_FAILURES = 5;

export const simulatorConfigSchema = z.object({
  intervalMs: z
    .number()
    .int()
    .min(MIN_SIMULATOR_INTERVAL_MS)
    .max(MAX_SIMULATOR_INTERVAL_MS)
    .default(DEFAULT_SIMULATOR_INTERVAL_MS),
  seed: z.number().int().min(1).max(2_147_483_646).default(42),
  leaseSeconds: z.number().int().min(10).max(300).default(DEFAULT_SIMULATOR_LEASE_SECONDS),
  maxConsecutiveFailures: z
    .number()
    .int()
    .min(1)
    .max(20)
    .default(DEFAULT_MAX_CONSECUTIVE_FAILURES),
});

export type SimulatorConfig = z.infer<typeof simulatorConfigSchema>;

export function resolveSimulatorConfig(raw?: Partial<SimulatorConfig>): SimulatorConfig {
  return simulatorConfigSchema.parse(raw ?? {});
}
