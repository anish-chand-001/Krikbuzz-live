import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { db, type DbClient } from '@/database';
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
  params: { conversationId: string; userId: string; matchId: string },
  client: DbClient = db
): Promise<AiAskConversation | null> {
  const [row] = await client
    .select()
    .from(aiAskConversations)
    .where(
      and(
        eq(aiAskConversations.id, params.conversationId),
        eq(aiAskConversations.userId, params.userId),
        eq(aiAskConversations.matchId, params.matchId)
      )
    )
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
      title: params.title.slice(0, 120),
      preferredLanguage: params.preferredLanguage,
      lastEntityContext: {},
      messageCount: 0,
      expiresAt,
    })
    .returning();
  return created;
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
        gt(aiAskConversations.expiresAt, new Date())
      )
    )
    .orderBy(desc(aiAskConversations.updatedAt))
    .limit(safeLimit);
}

export async function listConversationMessages(
  params: { conversationId: string; userId: string; matchId: string; limit?: number },
  client: DbClient = db
): Promise<AiAskMessage[]> {
  const safeLimit = Math.max(1, Math.min(params.limit ?? 50, 100));
  return client
    .select()
    .from(aiAskMessages)
    .where(
      and(
        eq(aiAskMessages.conversationId, params.conversationId),
        eq(aiAskMessages.userId, params.userId),
        eq(aiAskMessages.matchId, params.matchId)
      )
    )
    .orderBy(asc(aiAskMessages.createdAt))
    .limit(safeLimit);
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
    newMessageCount: number;
  },
  client: DbClient = db
): Promise<{ assistantMessage: AiAskMessage }> {
  await client.insert(aiAskMessages).values({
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

  const [assistantMessage] = await client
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

  await client
    .update(aiAskConversations)
    .set({
      lastEntityContext: params.updatedEntityContext as Record<string, unknown>,
      messageCount: params.newMessageCount,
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
  await client.insert(aiAskRequests).values({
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
}
