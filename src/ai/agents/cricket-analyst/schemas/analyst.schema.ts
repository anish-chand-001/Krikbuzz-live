import { z } from 'zod';

export const analystTypeSchema = z.enum([
  'live_analysis',
  'player_comparison',
  'team_comparison',
  'momentum',
  'match_summary',
  'innings_summary',
  'post_match',
]);

export type AnalystType = z.infer<typeof analystTypeSchema>;

export const analystTriggerSchema = z.enum([
  'on_demand',
  'event_wicket',
  'event_milestone',
  'event_rate_shift',
  'innings_complete',
  'match_complete',
  'periodic',
]);

export type AnalystTrigger = z.infer<typeof analystTriggerSchema>;

export const analystImportanceSchema = z.enum(['low', 'normal', 'high']);
export type AnalystImportance = z.infer<typeof analystImportanceSchema>;

export const analystInsightCategorySchema = z.enum([
  'match_state',
  'batting',
  'bowling',
  'partnership',
  'momentum',
  'team_comparison',
  'player_comparison',
  'tactical',
  'turning_point',
  'summary',
]);

export const analystInsightSchema = z.object({
  title: z.string().trim().min(2).max(100),
  category: analystInsightCategorySchema.default('match_state'),
  explanation: z.string().trim().min(5).max(400),
  supportingStats: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
  entities: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
  importance: analystImportanceSchema.default('normal'),
  basis: z.enum(['fact', 'interpretation']).default('fact'),
});

export type AnalystInsight = z.infer<typeof analystInsightSchema>;

export const analystLlmOutputSchema = z.object({
  title: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(10).max(800),
  importance: analystImportanceSchema.default('normal'),
  insights: z.array(analystInsightSchema).min(1).max(6),
});

export type AnalystLlmOutput = z.infer<typeof analystLlmOutputSchema>;

export const analystRequestSchema = z
  .object({
    type: analystTypeSchema.default('live_analysis'),
    trigger: analystTriggerSchema.default('on_demand'),
    playerIds: z.array(z.string().uuid()).min(2).max(2).optional(),
    inningsNumber: z.number().int().min(1).max(4).optional(),
    force: z.boolean().optional(),
  })
  .strict();

export type AnalystRequest = z.infer<typeof analystRequestSchema>;

export interface PersistedAnalysisRecord {
  id: string;
  matchId: string;
  publicMatchId: string;
  cycleId: string;
  inningsId: string | null;
  analysisType: AnalystType;
  snapshotSequence: number;
  stateHash: string;
  triggerType: AnalystTrigger;
  title: string;
  summary: string;
  insights: AnalystInsight[];
  metadata: Record<string, unknown>;
  importance: AnalystImportance;
  provider: string;
  model: string;
  promptVersion: string;
  source: 'ai_grounded' | 'deterministic_fallback' | 'deterministic_only';
  cached: boolean;
  isStale?: boolean;
  supersededById?: string | null;
  contextVersion?: string;
  sequenceStart?: number | null;
  sequenceEnd?: number | null;
  createdAt: string;
}

export function parseAnalystLlmOutput(raw: string): AnalystLlmOutput {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('invalid_output:json');
  }
  const parsed = analystLlmOutputSchema.safeParse(json);
  if (!parsed.success) {
    const paths = parsed.error.issues.map(i => i.path.join('.') || 'root').slice(0, 8);
    throw new Error(`invalid_output:${paths.join(',')}`);
  }
  return parsed.data;
}
