import { and, desc, eq } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
import { aiVoiceInteractions, type AiVoiceInteraction } from '@/database/schema';

export async function createVoiceInteraction(
  values: {
    userId: string;
    matchId: string;
    cycleId: string;
    conversationId?: string | null;
    inputSource: 'audio' | 'transcript_edit';
    audioMimeType?: string | null;
    audioBytes?: number | null;
    audioDurationMs?: number | null;
    preferredLanguage?: string;
    idempotencyKey?: string | null;
    status?: string;
  },
  client: DbClient = db
): Promise<AiVoiceInteraction> {
  const [row] = await client
    .insert(aiVoiceInteractions)
    .values({
      userId: values.userId,
      matchId: values.matchId,
      cycleId: values.cycleId,
      conversationId: values.conversationId ?? null,
      inputSource: values.inputSource,
      audioMimeType: values.audioMimeType ?? null,
      audioBytes: values.audioBytes ?? null,
      audioDurationMs: values.audioDurationMs ?? null,
      preferredLanguage: values.preferredLanguage ?? 'auto',
      idempotencyKey: values.idempotencyKey ?? null,
      status: values.status ?? 'transcribing',
      sttStatus: values.inputSource === 'transcript_edit' ? 'skipped' : 'pending',
      ttsStatus: 'pending',
    })
    .returning();
  return row;
}

export async function findVoiceByIdempotencyKey(
  params: { userId: string; idempotencyKey: string },
  client: DbClient = db
): Promise<AiVoiceInteraction | null> {
  const [row] = await client
    .select()
    .from(aiVoiceInteractions)
    .where(
      and(
        eq(aiVoiceInteractions.userId, params.userId),
        eq(aiVoiceInteractions.idempotencyKey, params.idempotencyKey)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function getOwnedVoiceInteraction(
  params: { interactionId: string; userId: string; matchId: string },
  client: DbClient = db
): Promise<AiVoiceInteraction | null> {
  const [row] = await client
    .select()
    .from(aiVoiceInteractions)
    .where(
      and(
        eq(aiVoiceInteractions.id, params.interactionId),
        eq(aiVoiceInteractions.userId, params.userId),
        eq(aiVoiceInteractions.matchId, params.matchId)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function updateVoiceInteraction(
  params: {
    interactionId: string;
    userId: string;
    patch: Partial<typeof aiVoiceInteractions.$inferInsert>;
  },
  client: DbClient = db
): Promise<AiVoiceInteraction | null> {
  const [row] = await client
    .update(aiVoiceInteractions)
    .set({ ...params.patch, updatedAt: new Date() })
    .where(
      and(
        eq(aiVoiceInteractions.id, params.interactionId),
        eq(aiVoiceInteractions.userId, params.userId)
      )
    )
    .returning();
  return row ?? null;
}

export async function listUserVoiceInteractions(
  params: { userId: string; matchId: string; limit?: number },
  client: DbClient = db
): Promise<AiVoiceInteraction[]> {
  const safeLimit = Math.max(1, Math.min(params.limit ?? 20, 50));
  return client
    .select()
    .from(aiVoiceInteractions)
    .where(
      and(
        eq(aiVoiceInteractions.userId, params.userId),
        eq(aiVoiceInteractions.matchId, params.matchId)
      )
    )
    .orderBy(desc(aiVoiceInteractions.createdAt))
    .limit(safeLimit);
}
