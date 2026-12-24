/**
 * Lightweight in-process observability metrics registry.
 * Low-cardinality counters & rolling timings — safe for `/health` & CloudWatch EMF export.
 * Never stores user IDs, emails, passwords, JWTs, or secrets.
 */
export interface MetricsSnapshot {
  uptimeSeconds: number;
  counters: Record<string, number>;
  timings: Record<string, { count: number; lastMs: number; maxMs: number; avgMs: number }>;
}

const startedAt = Date.now();
const counters = new Map<string, number>();
const timings = new Map<string, { count: number; sumMs: number; lastMs: number; maxMs: number }>();

export function incCounter(name: string, by: number = 1): void {
  counters.set(name, (counters.get(name) ?? 0) + by);
}

export function recordTiming(name: string, durationMs: number): void {
  const safe = Math.max(0, durationMs);
  const existing = timings.get(name);
  if (!existing) {
    timings.set(name, { count: 1, sumMs: safe, lastMs: safe, maxMs: safe });
    return;
  }
  existing.count += 1;
  existing.sumMs += safe;
  existing.lastMs = safe;
  if (safe > existing.maxMs) existing.maxMs = safe;
}

export function getMetricsSnapshot(): MetricsSnapshot {
  const counterObj: Record<string, number> = {};
  for (const [k, v] of counters.entries()) counterObj[k] = v;

  const timingObj: MetricsSnapshot['timings'] = {};
  for (const [k, v] of timings.entries()) {
    timingObj[k] = {
      count: v.count,
      lastMs: Math.round(v.lastMs * 100) / 100,
      maxMs: Math.round(v.maxMs * 100) / 100,
      avgMs: Math.round((v.sumMs / v.count) * 100) / 100,
    };
  }

  return {
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    counters: counterObj,
    timings: timingObj,
  };
}
