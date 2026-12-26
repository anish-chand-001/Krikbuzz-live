import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { db, withTransaction, type DbClient } from '@/database';
import {
  aiAskConversations,
  aiAskMessages,
  aiAskRequests,
  type AiAskConversation,
  type AiAskMessage,
} from '@/database/schema';
import type { ConversationEntityContext } from '../schemas/ask.schema';

const CONVERSATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours rolling window

export async function getOwnedConversation(
  params: { conversationId: string; userId: string; matchId: string; allowExpired?: boolean },
  client: DbClient = db
): Promise<AiAskConversation | null> {
  const conditions = [
    eq(aiAskConversations.id, params.conversationId),
    eq(aiAskConversations.userId, params.userId),
    eq(aiAskConversations.matchId, params.matchId),
    isNull(aiAskConversations.deletedAt),
  ];
  const [row] = await client
    .select()
    .from(aiAskConversations)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function createConversation(
  params: {
    userId: string;
    matchId: string;
    cycleId: string;
    title: string;
    preferredLanguage: string;
  },
  client: DbClient = db
): Promise<AiAskConversation> {
  const expiresAt = new Date(Date.now() + CONVERSATION_TTL_MS);
  const [created] = await client
    .insert(aiAskConversations)
    .values({
      userId: params.userId,
      matchId: params.matchId,
      cycleId: params.cycleId,
      title: params.title.trim().slice(0, 120) || 'Match Q&A',
      preferredLanguage: params.preferredLanguage,
      lastEntityContext: {},
      messageCount: 0,
      expiresAt,
    })
    .returning();
  return created;
}

export async function updateOwnedConversation(
  params: {
    conversationId: string;
    userId: string;
    matchId: string;
    title?: string;
    preferredLanguage?: string;
  },
  client: DbClient = db
): Promise<AiAskConversation | null> {
  const setValues: Record<string, unknown> = { updatedAt: new Date() };
  if (params.title !== undefined) setValues.title = params.title.trim().slice(0, 120) || 'Match Q&A';
  if (params.preferredLanguage !== undefined) setValues.preferredLanguage = params.preferredLanguage;

  const [updated] = await client
    .update(aiAskConversations)
    .set(setValues)
    .where(
      and(
        eq(aiAskConversations.id, params.conversationId),
        eq(aiAskConversations.userId, params.userId),
        eq(aiAskConversations.matchId, params.matchId),
        isNull(aiAskConversations.deletedAt)
      )
    )
    .returning();
  return updated ?? null;
}

export async function softDeleteOwnedConversation(
  params: { conversationId: string; userId: string; matchId: string },
  client: DbClient = db
): Promise<boolean> {
  const [deleted] = await client
    .update(aiAskConversations)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(aiAskConversations.id, params.conversationId),
        eq(aiAskConversations.userId, params.userId),
        eq(aiAskConversations.matchId, params.matchId),
        isNull(aiAskConversations.deletedAt)
      )
    )
    .returning({ id: aiAskConversations.id });
  return Boolean(deleted);
}

export async function listUserConversations(
  params: { userId: string; matchId: string; limit?: number },
  client: DbClient = db
): Promise<AiAskConversation[]> {
  const safeLimit = Math.max(1, Math.min(params.limit ?? 20, 50));
  return client
    .select()
    .from(aiAskConversations)
    .where(
      and(
        eq(aiAskConversations.userId, params.userId),
        eq(aiAskConversations.matchId, params.matchId),
        isNull(aiAskConversations.deletedAt),
        gt(aiAskConversations.expiresAt, new Date())
      )
    )
    .orderBy(desc(aiAskConversations.updatedAt))
    .limit(safeLimit);
}

/**
 * Returns the latest page of messages (ordered chronologically asc for UI rendering)
 * with optional `before` ISO timestamp cursor to load older messages without hiding recent ones.
 */
export async function listConversationMessages(
  params: { conversationId: string; userId: string; matchId: string; limit?: number; before?: string },
  client: DbClient = db
): Promise<{ messages: AiAskMessage[]; hasMore: boolean; nextBefore: string | null }> {
  const safeLimit = Math.max(1, Math.min(params.limit ?? 50, 100));
  const conditions = [
    eq(aiAskMessages.conversationId, params.conversationId),
    eq(aiAskMessages.userId, params.userId),
    eq(aiAskMessages.matchId, params.matchId),
  ];
  if (params.before) {
    const dt = new Date(params.before);
    if (!Number.isNaN(dt.getTime())) {
      conditions.push(lt(aiAskMessages.createdAt, dt));
    }
  }
  const rows = await client
    .select()
    .from(aiAskMessages)
    .where(and(...conditions))
    .orderBy(desc(aiAskMessages.createdAt))
    .limit(safeLimit + 1);

  const hasMore = rows.length > safeLimit;
  const page = hasMore ? rows.slice(0, safeLimit) : rows;
  const chronological = page.reverse();
  const nextBefore = hasMore && chronological[0] ? chronological[0].createdAt.toISOString() : null;
  return { messages: chronological, hasMore, nextBefore };
}

export async function listRecentConversationHistory(
  params: { conversationId: string; userId: string; matchId: string; limit?: number },
  client: DbClient = db
): Promise<Array<{ role: string; text: string }>> {
  const rows = await client
    .select({ role: aiAskMessages.role, text: aiAskMessages.originalText })
    .from(aiAskMessages)
    .where(
      and(
        eq(aiAskMessages.conversationId, params.conversationId),
        eq(aiAskMessages.userId, params.userId),
        eq(aiAskMessages.matchId, params.matchId)
      )
    )
    .orderBy(desc(aiAskMessages.createdAt))
    .limit(Math.max(1, Math.min(params.limit ?? 8, 12)));
  return rows.reverse();
}

/**
 * Atomic transactional turn persistence with SQL-level `message_count + 2` increment.
 */
export async function persistAskTurn(
  params: {
    conversationId: string;
    userId: string;
    matchId: string;
    cycleId: string;
    snapshotSequence: number;
    originalQuestion: string;
    normalizedQuestion: string;
    detectedLanguage: string;
    detectedScript: string;
    responseStyle: string;
    intent: string;
    confidence: number;
    entitiesJson: Record<string, unknown>;
    answer: string;
    groundingJson: Record<string, unknown>;
    provider: string;
    model: string;
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    updatedEntityContext: ConversationEntityContext;
  },
  client?: DbClient
): Promise<{ assistantMessage: AiAskMessage }> {
  const exec = async (tx: DbClient) => {
    await tx.insert(aiAskMessages).values({
      conversationId: params.conversationId,
      userId: params.userId,
      matchId: params.matchId,
      role: 'user',
      originalText: params.originalQuestion,
      normalizedText: params.normalizedQuestion,
      detectedLanguage: params.detectedLanguage,
      detectedScript: params.detectedScript,
      responseStyle: params.responseStyle,
      intent: params.intent,
      confidence: params.confidence.toFixed(3),
      entitiesJson: params.entitiesJson,
      snapshotSequence: params.snapshotSequence,
      groundingJson: {},
      status: 'completed',
    });

    const [assistantMessage] = await tx
      .insert(aiAskMessages)
      .values({
        conversationId: params.conversationId,
        userId: params.userId,
        matchId: params.matchId,
        role: 'assistant',
        originalText: params.answer,
        normalizedText: null,
        detectedLanguage: params.detectedLanguage,
        detectedScript: params.detectedScript,
        responseStyle: params.responseStyle,
        intent: params.intent,
        confidence: params.confidence.toFixed(3),
        entitiesJson: params.entitiesJson,
        snapshotSequence: params.snapshotSequence,
        groundingJson: params.groundingJson,
        provider: params.provider,
        model: params.model,
        latencyMs: params.latencyMs,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        status: 'completed',
      })
      .returning();

    await tx
      .update(aiAskConversations)
      .set({
        lastEntityContext: params.updatedEntityContext as Record<string, unknown>,
        messageCount: sql`${aiAskConversations.messageCount} + 2`,
        expiresAt: new Date(Date.now() + CONVERSATION_TTL_MS),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiAskConversations.id, params.conversationId),
          eq(aiAskConversations.userId, params.userId)
        )
      );

    // Backward-compatible audit record in existing `ai_ask_requests` table
    await tx.insert(aiAskRequests).values({
      matchId: params.matchId,
      cycleId: params.cycleId,
      userId: params.userId,
      snapshotSequence: params.snapshotSequence,
      question: params.originalQuestion,
      answer: params.answer,
      provider: params.provider,
      model: params.model,
      requestStatus: 'completed',
      completedAt: new Date(),
    });

    return { assistantMessage };
  };

  if (client) return exec(client);
  return withTransaction(async tx => exec(tx));
}
