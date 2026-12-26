import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { db, withTransaction, type DbClient } from '@/database';
import {
  aiMatchAnalyses,
  matchEvents,
  matches,
  outboxEvents,
  type AiMatchAnalysis,
} from '@/database/schema';
import type {
  AnalystInsight,
  AnalystTrigger,
  AnalystType,
  PersistedAnalysisRecord,
} from '../schemas/analyst.schema';

function mapRow(row: AiMatchAnalysis, publicMatchId: string, cached: boolean): PersistedAnalysisRecord {
  const meta = row.metadataJson ?? {};
  const source =
    meta.fallbackUsed === true
      ? 'deterministic_fallback'
      : row.provider === 'deterministic'
        ? 'deterministic_only'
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
    isStale: row.isStale === 1,
    supersededById: row.supersededById ?? null,
    contextVersion: row.contextVersion,
    sequenceStart: row.sequenceStart ?? null,
    sequenceEnd: row.sequenceEnd ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function findAnalysisByStateHash(
  params: {
    matchId: string;
    cycleId: string;
    analysisType: AnalystType;
    stateHash: string;
    publicMatchId: string;
  },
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
  params: {
    matchId: string;
    publicMatchId: string;
    cycleId?: string | null;
    analysisType?: AnalystType;
  },
  client: DbClient = db
): Promise<PersistedAnalysisRecord | null> {
  const conditions = [
    eq(aiMatchAnalyses.matchId, params.matchId),
    eq(aiMatchAnalyses.status, 'completed'),
  ];
  if (params.cycleId) conditions.push(eq(aiMatchAnalyses.cycleId, params.cycleId));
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
  params: {
    matchId: string;
    publicMatchId: string;
    cycleId?: string | null;
    analysisType?: AnalystType;
    limit?: number;
  },
  client: DbClient = db
): Promise<PersistedAnalysisRecord[]> {
  const conditions = [
    eq(aiMatchAnalyses.matchId, params.matchId),
    eq(aiMatchAnalyses.status, 'completed'),
  ];
  if (params.cycleId) conditions.push(eq(aiMatchAnalyses.cycleId, params.cycleId));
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
    contextVersion?: string;
    sequenceStart?: number | null;
    sequenceEnd?: number | null;
    latencyMs: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    forceOverwrite?: boolean;
    publishEvent?: boolean;
  },
  client?: DbClient
): Promise<PersistedAnalysisRecord> {
  const runInTx = async (tx: DbClient) => {
    const values = {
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
      contextVersion: input.contextVersion ?? '2.0',
      sequenceStart: input.sequenceStart ?? input.snapshotSequence,
      sequenceEnd: input.sequenceEnd ?? input.snapshotSequence,
      isStale: 0,
      supersededById: null,
      latencyMs: input.latencyMs,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      status: 'completed' as const,
    };

    let row: AiMatchAnalysis | undefined;
    let createdNew = false;

    if (input.forceOverwrite) {
      const [upserted] = await tx
        .insert(aiMatchAnalyses)
        .values(values)
        .onConflictDoUpdate({
          target: [
            aiMatchAnalyses.matchId,
            aiMatchAnalyses.cycleId,
            aiMatchAnalyses.analysisType,
            aiMatchAnalyses.stateHash,
          ],
          set: {
            triggerType: values.triggerType,
            title: values.title,
            summary: values.summary,
            insightsJson: values.insightsJson,
            metadataJson: values.metadataJson,
            importance: values.importance,
            provider: values.provider,
            model: values.model,
            promptVersion: values.promptVersion,
            accountLabel: values.accountLabel,
            contextVersion: values.contextVersion,
            isStale: 0,
            supersededById: null,
            latencyMs: values.latencyMs,
            inputTokens: values.inputTokens,
            outputTokens: values.outputTokens,
            status: 'completed',
          },
        })
        .returning();
      row = upserted;
      createdNew = Boolean(upserted);
    } else {
      const [inserted] = await tx
        .insert(aiMatchAnalyses)
        .values(values)
        .onConflictDoNothing()
        .returning();
      if (inserted) {
        row = inserted;
        createdNew = true;
      }
    }

    if (!row) {
      const existing = await findAnalysisByStateHash(
        {
          matchId: input.matchId,
          cycleId: input.cycleId,
          analysisType: input.analysisType,
          stateHash: input.stateHash,
          publicMatchId: input.publicMatchId,
        },
        tx
      );
      if (!existing) throw new Error('analysis_persistence_conflict');
      return existing;
    }

    // Mark previously active analyses of the same (match, cycle, type) stale.
    const superseded = await tx
      .update(aiMatchAnalyses)
      .set({ isStale: 1, supersededById: row.id })
      .where(
        and(
          eq(aiMatchAnalyses.matchId, input.matchId),
          eq(aiMatchAnalyses.cycleId, input.cycleId),
          eq(aiMatchAnalyses.analysisType, input.analysisType),
          eq(aiMatchAnalyses.isStale, 0),
          ne(aiMatchAnalyses.id, row.id)
        )
      )
      .returning({ id: aiMatchAnalyses.id });

    // Publish public match-wide analyst event atomically via outbox when requested.
    if (createdNew && input.publishEvent !== false) {
      const [locked] = await tx
        .select({ id: matches.id, lastEventSequence: matches.lastEventSequence })
        .from(matches)
        .where(eq(matches.id, input.matchId))
        .for('update');
      if (locked) {
        const [seqRow] = await tx
          .update(matches)
          .set({ lastEventSequence: sql`${matches.lastEventSequence} + 1`, updatedAt: new Date() })
          .where(eq(matches.id, input.matchId))
          .returning({ sequence: matches.lastEventSequence });
        const [evt] = await tx
          .insert(matchEvents)
          .values({
            matchId: input.matchId,
            cycleId: input.cycleId,
            sequence: seqRow.sequence,
            eventType: superseded.length > 0 ? 'analyst.insight.updated' : 'analyst.insight.created',
            aggregateType: 'ai_match_analysis',
            aggregateId: row.id,
            payload: {
              publicMatchId: input.publicMatchId,
              analysisId: row.id,
              analysisType: row.analysisType,
              title: row.title,
              summary: row.summary,
              importance: row.importance,
              snapshotSequence: row.snapshotSequence,
              contextVersion: row.contextVersion,
              supersededIds: superseded.map(s => s.id),
              timestamp: row.createdAt.toISOString(),
            },
          })
          .returning({ id: matchEvents.id });
        await tx.insert(outboxEvents).values({ eventId: evt.id, processingStatus: 'pending' });
      }
    }

    return mapRow(row, input.publicMatchId, false);
  };

  if (client) {
    return runInTx(client);
  }
  return withTransaction(async tx => runInTx(tx));
}
