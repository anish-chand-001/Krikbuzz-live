import { and, desc, eq } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
import { aiMatchAnalyses, type AiMatchAnalysis } from '@/database/schema';
import type { AnalystInsight, AnalystTrigger, AnalystType, PersistedAnalysisRecord } from '../schemas/analyst.schema';

function mapRow(row: AiMatchAnalysis, publicMatchId: string, cached: boolean): PersistedAnalysisRecord {
  const meta = row.metadataJson ?? {};
  const source =
    row.provider === 'deterministic'
      ? 'deterministic_only'
      : meta.fallbackUsed === true
        ? 'deterministic_fallback'
        : 'ai_grounded';

  return {
    id: row.id,
    matchId: row.matchId,
    publicMatchId,
    cycleId: row.cycleId,
    inningsId: row.inningsId,
    analysisType: row.analysisType as AnalystType,
    snapshotSequence: row.snapshotSequence,
    stateHash: row.stateHash,
    triggerType: row.triggerType as AnalystTrigger,
    title: row.title,
    summary: row.summary,
    insights: (row.insightsJson ?? []) as unknown as AnalystInsight[],
    metadata: meta,
    importance: (row.importance as 'low' | 'normal' | 'high') ?? 'normal',
    provider: row.provider,
    model: row.model,
    promptVersion: row.promptVersion,
    source,
    cached,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function findAnalysisByStateHash(
  params: { matchId: string; cycleId: string; analysisType: AnalystType; stateHash: string; publicMatchId: string },
  client: DbClient = db
): Promise<PersistedAnalysisRecord | null> {
  const [row] = await client
    .select()
    .from(aiMatchAnalyses)
    .where(
      and(
        eq(aiMatchAnalyses.matchId, params.matchId),
        eq(aiMatchAnalyses.cycleId, params.cycleId),
        eq(aiMatchAnalyses.analysisType, params.analysisType),
        eq(aiMatchAnalyses.stateHash, params.stateHash)
      )
    )
    .limit(1);
  return row ? mapRow(row, params.publicMatchId, true) : null;
}

export async function getLatestAnalysis(
  params: { matchId: string; publicMatchId: string; analysisType?: AnalystType },
  client: DbClient = db
): Promise<PersistedAnalysisRecord | null> {
  const conditions = [eq(aiMatchAnalyses.matchId, params.matchId)];
  if (params.analysisType) conditions.push(eq(aiMatchAnalyses.analysisType, params.analysisType));
  const [row] = await client
    .select()
    .from(aiMatchAnalyses)
    .where(and(...conditions))
    .orderBy(desc(aiMatchAnalyses.createdAt))
    .limit(1);
  return row ? mapRow(row, params.publicMatchId, true) : null;
}

export async function listMatchAnalyses(
  params: { matchId: string; publicMatchId: string; analysisType?: AnalystType; limit?: number },
  client: DbClient = db
): Promise<PersistedAnalysisRecord[]> {
  const conditions = [eq(aiMatchAnalyses.matchId, params.matchId)];
  if (params.analysisType) conditions.push(eq(aiMatchAnalyses.analysisType, params.analysisType));
  const safeLimit = Math.max(1, Math.min(params.limit ?? 20, 50));
  const rows = await client
    .select()
    .from(aiMatchAnalyses)
    .where(and(...conditions))
    .orderBy(desc(aiMatchAnalyses.createdAt))
    .limit(safeLimit);
  return rows.map(r => mapRow(r, params.publicMatchId, true));
}

export async function saveAnalysis(
  input: {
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
    importance: 'low' | 'normal' | 'high';
    provider: string;
    model: string;
    promptVersion: string;
    accountLabel: string;
    latencyMs: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
  },
  client: DbClient = db
): Promise<PersistedAnalysisRecord> {
  const [inserted] = await client
    .insert(aiMatchAnalyses)
    .values({
      matchId: input.matchId,
      cycleId: input.cycleId,
      inningsId: input.inningsId,
      analysisType: input.analysisType,
      snapshotSequence: input.snapshotSequence,
      stateHash: input.stateHash,
      triggerType: input.triggerType,
      title: input.title.slice(0, 120),
      summary: input.summary,
      insightsJson: input.insights as unknown as Array<Record<string, unknown>>,
      metadataJson: input.metadata,
      importance: input.importance,
      provider: input.provider,
      model: input.model,
      promptVersion: input.promptVersion,
      accountLabel: input.accountLabel,
      latencyMs: input.latencyMs,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      status: 'completed',
    })
    .onConflictDoNothing()
    .returning();

  if (inserted) {
    return mapRow(inserted, input.publicMatchId, false);
  }

  const existing = await findAnalysisByStateHash(
    {
      matchId: input.matchId,
      cycleId: input.cycleId,
      analysisType: input.analysisType,
      stateHash: input.stateHash,
      publicMatchId: input.publicMatchId,
    },
    client
  );
  if (!existing) {
    throw new Error('analysis_persistence_conflict');
  }
  return existing;
}
