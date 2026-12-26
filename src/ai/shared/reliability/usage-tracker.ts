/**
 * Shared usage tracking writer reusing existing `ai_usage_records` table.
 * Never logs secrets or full user prompts.
 */

import { db, type DbClient, type DbTx } from '@/database';
import { aiUsageRecords } from '@/database/schema';
import { logger } from '@/lib/logger';

export interface RecordAiUsageParams {
  userId?: string | null;
  matchId?: string | null;
  featureType: 'cricket_analyst' | 'ask_match' | 'voice_stt' | 'voice_tts';
  provider: string;
  model: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  requestStatus: string;
  latencyMs?: number | null;
  retryCount?: number;
}

export async function recordAiUsage(
  params: RecordAiUsageParams,
  client: DbClient | DbTx = db
): Promise<void> {
  try {
    await client.insert(aiUsageRecords).values({
      userId: params.userId ?? null,
      matchId: params.matchId ?? null,
      featureType: params.featureType,
      provider: params.provider,
      model: params.model,
      inputTokens: Math.max(0, params.inputTokens ?? 0),
      outputTokens: Math.max(0, params.outputTokens ?? 0),
      requestStatus: params.requestStatus.slice(0, 40),
      requestCount: 1,
      retryCount: Math.max(0, params.retryCount ?? 0),
      latencyMs: params.latencyMs ?? null,
      deliveryCount: 0,
    });
  } catch (err) {
    logger.warn(
      {
        featureType: params.featureType,
        requestStatus: params.requestStatus,
        error: err instanceof Error ? err.message : 'usage_write_failed',
      },
      'Failed to persist AI usage record'
    );
  }
}
