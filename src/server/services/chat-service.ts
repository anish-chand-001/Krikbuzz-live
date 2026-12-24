import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, withTransaction, type DbClient } from '@/database';
import {
  adminAuditLogs,
  chatMessages,
  chatModerationRecords,
  matchEvents,
  matches,
  outboxEvents,
  users,
} from '@/database/schema';
import { evaluateRuleBasedModeration } from './moderation-service';
import { resolveMatchByIdOrPublicId } from './match-management-service';

export const postChatSchema = z
  .object({
    text: z.string().min(1, 'Message text is required').max(600),
    idempotencyKey: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const reportChatSchema = z
  .object({
    reason: z.string().trim().min(3).max(200),
  })
  .strict();

export class ChatError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'MODERATION_REJECTED' | 'CONFLICT' | 'VALIDATION_ERROR',
    public readonly status: 400 | 404 | 409 | 422,
    message: string
  ) {
    super(message);
    this.name = 'ChatError';
  }
}

export async function postChatMessage(params: {
  matchIdentifier: string;
  userId: string;
  displayName: string;
  text: string;
  idempotencyKey?: string;
}) {
  return withTransaction(async tx => {
    const match = await resolveMatchByIdOrPublicId(tx, params.matchIdentifier);
    if (!match) throw new ChatError('NOT_FOUND', 404, `Match ${params.matchIdentifier} not found`);

    // Load recent messages by this user in this match to detect duplicate spam
    const recent = await tx
      .select({ messageText: chatMessages.messageText })
      .from(chatMessages)
      .where(and(eq(chatMessages.matchId, match.id), eq(chatMessages.userId, params.userId)))
      .orderBy(desc(chatMessages.createdAt))
      .limit(5);

    const mod = evaluateRuleBasedModeration(
      params.text,
      recent.map(r => r.messageText)
    );

    if (mod.decision === 'rejected') {
      await tx.insert(chatModerationRecords).values({
        messageId: null,
        matchId: match.id,
        userId: params.userId,
        moderationProvider: 'rule_based_v1',
        decision: 'rejected',
        reason: mod.reason ?? 'policy_violation',
        metadata: { textLength: params.text.length },
      });
      throw new ChatError(
        'MODERATION_REJECTED',
        422,
        `Message rejected by moderation rules (${mod.reason ?? 'policy_violation'})`
      );
    }

    // Optional idempotent retry lookup
    if (params.idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.userId, params.userId),
            eq(chatMessages.idempotencyKey, params.idempotencyKey)
          )
        )
        .limit(1);
      if (existing) {
        return {
          id: existing.id,
          matchId: match.publicId,
          userId: existing.userId,
          displayName: params.displayName,
          text: existing.messageText,
          createdAt: existing.createdAt.toISOString(),
          deduplicated: true,
        };
      }
    }

    const [inserted] = await tx
      .insert(chatMessages)
      .values({
        matchId: match.id,
        userId: params.userId,
        messageText: mod.sanitizedText,
        moderationStatus: 'allowed',
        idempotencyKey: params.idempotencyKey ?? null,
      })
      .returning();

    await tx.insert(chatModerationRecords).values({
      messageId: inserted.id,
      matchId: match.id,
      userId: params.userId,
      moderationProvider: 'rule_based_v1',
      decision: 'allowed',
      reason: null,
      metadata: {},
    });

    // Persist chat event into canonical outbox if match has an active cycle
    if (match.currentCycleId) {
      const [seqRow] = await tx
        .update(matches)
        .set({ lastEventSequence: sql`${matches.lastEventSequence} + 1`, updatedAt: new Date() })
        .where(eq(matches.id, match.id))
        .returning({ sequence: matches.lastEventSequence });

      const [evt] = await tx
        .insert(matchEvents)
        .values({
          matchId: match.id,
          cycleId: match.currentCycleId,
          sequence: seqRow.sequence,
          eventType: 'chat.posted',
          aggregateType: 'chat_message',
          aggregateId: inserted.id,
          payload: {
            id: inserted.id,
            matchId: match.id,
            publicMatchId: match.publicId,
            userId: params.userId,
            displayName: params.displayName,
            text: inserted.messageText,
            createdAt: inserted.createdAt.toISOString(),
          },
        })
        .returning({ id: matchEvents.id });

      await tx.insert(outboxEvents).values({ eventId: evt.id, processingStatus: 'pending' });
    }

    return {
      id: inserted.id,
      matchId: match.publicId,
      userId: inserted.userId,
      displayName: params.displayName,
      text: inserted.messageText,
      createdAt: inserted.createdAt.toISOString(),
      deduplicated: false,
    };
  });
}

export async function getChatHistory(
  matchIdentifier: string,
  options?: { limit?: number; before?: string | null },
  client: DbClient = db
) {
  const match = await resolveMatchByIdOrPublicId(client, matchIdentifier);
  if (!match) throw new ChatError('NOT_FOUND', 404, `Match ${matchIdentifier} not found`);

  const limit = Math.min(Math.max(1, options?.limit ?? 50), 100);
  const beforeDate = options?.before ? new Date(options.before) : null;
  const whereClause =
    beforeDate && !Number.isNaN(beforeDate.getTime())
      ? and(eq(chatMessages.matchId, match.id), lt(chatMessages.createdAt, beforeDate))
      : eq(chatMessages.matchId, match.id);

  const rows = await client
    .select({
      id: chatMessages.id,
      userId: chatMessages.userId,
      displayName: users.name,
      text: chatMessages.messageText,
      createdAt: chatMessages.createdAt,
    })
    .from(chatMessages)
    .innerJoin(users, eq(users.id, chatMessages.userId))
    .where(whereClause)
    .orderBy(desc(chatMessages.createdAt))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];

  return {
    matchId: match.publicId,
    messages: page.map(r => ({ ...r, createdAt: r.createdAt.toISOString() })),
    nextCursor: hasMore && last ? last.createdAt.toISOString() : null,
    hasMore,
  };
}

export async function removeChatMessageByAdmin(params: {
  matchIdentifier: string;
  messageId: string;
  adminUserId: string;
  reason?: string;
}) {
  return withTransaction(async tx => {
    const match = await resolveMatchByIdOrPublicId(tx, params.matchIdentifier);
    if (!match) throw new ChatError('NOT_FOUND', 404, `Match ${params.matchIdentifier} not found`);

    const [deleted] = await tx
      .delete(chatMessages)
      .where(and(eq(chatMessages.id, params.messageId), eq(chatMessages.matchId, match.id)))
      .returning({ id: chatMessages.id, userId: chatMessages.userId });

    if (!deleted) throw new ChatError('NOT_FOUND', 404, 'Chat message not found');

    await tx.insert(chatModerationRecords).values({
      messageId: null,
      matchId: match.id,
      userId: deleted.userId,
      moderationProvider: 'admin_manual',
      decision: 'rejected',
      reason: params.reason ?? 'removed_by_admin',
      metadata: { removedBy: params.adminUserId, removedMessageId: deleted.id },
    });

    await tx.insert(adminAuditLogs).values({
      adminUserId: params.adminUserId,
      action: 'chat.message_removed',
      entityType: 'chat_message',
      entityId: deleted.id,
      metadata: { matchId: match.id, reason: params.reason ?? null },
    });

    return { removed: true, id: deleted.id };
  });
}

export async function reportChatMessage(params: {
  matchIdentifier: string;
  messageId: string;
  reporterUserId: string;
  reason: string;
}) {
  return withTransaction(async tx => {
    const match = await resolveMatchByIdOrPublicId(tx, params.matchIdentifier);
    if (!match) throw new ChatError('NOT_FOUND', 404, `Match ${params.matchIdentifier} not found`);

    const [msg] = await tx
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.id, params.messageId), eq(chatMessages.matchId, match.id)))
      .limit(1);
    if (!msg) throw new ChatError('NOT_FOUND', 404, 'Chat message not found');

    const [record] = await tx
      .insert(chatModerationRecords)
      .values({
        messageId: msg.id,
        matchId: match.id,
        userId: params.reporterUserId,
        moderationProvider: 'user_report',
        decision: 'allowed',
        reason: params.reason,
        metadata: { reportedBy: params.reporterUserId },
      })
      .returning({ id: chatModerationRecords.id, createdAt: chatModerationRecords.createdAt });

    return { reportId: record.id, createdAt: record.createdAt.toISOString() };
  });
}
