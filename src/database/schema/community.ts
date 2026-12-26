import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  numeric,
  jsonb,
  timestamp,
  unique,
  index,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { aiGenerationStatusEnum, moderationDecisionEnum } from './enums';
import { users } from './identity';
import { matchCycles, matches } from './match';
import { deliveries, innings } from './delivery';

/**
 * Accepted match-scoped fan chat messages.
 * Rejected (422) and unavailable (503) submissions are never inserted here.
 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    messageText: text('message_text').notNull(),
    moderationStatus: moderationDecisionEnum('moderation_status').notNull().default('allowed'),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchCreatedIdx: index('chat_messages_match_created_idx').on(t.matchId, t.createdAt, t.id),
    userIdempotencyUnique: unique('chat_messages_user_idempotency_unique').on(
      t.userId,
      t.idempotencyKey
    ),
    allowedOnly: check('chat_messages_allowed_only', sql`${t.moderationStatus} = 'allowed'`),
    textLength: check(
      'chat_messages_text_length',
      sql`char_length(trim(${t.messageText})) BETWEEN 1 AND 500`
    ),
  })
);

/**
 * Audit record of synchronous moderation calls (raw rejected text is NOT retained in V1).
 */
export const chatModerationRecords = pgTable(
  'chat_moderation_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: uuid('message_id').references(() => chatMessages.id, { onDelete: 'set null' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    moderationProvider: varchar('moderation_provider', { length: 80 }).notNull(),
    decision: moderationDecisionEnum('decision').notNull(),
    reason: varchar('reason', { length: 200 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    matchCreatedIdx: index('chat_moderation_match_created_idx').on(t.matchId, t.createdAt),
    userCreatedIdx: index('chat_moderation_user_created_idx').on(t.userId, t.createdAt),
  })
);

/**
 * Asynchronous AI commentary keyed to a committed delivery (never authoritative state).
 */
export const aiCommentary = pgTable(
  'ai_commentary',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    inningsId: uuid('innings_id').notNull().references(() => innings.id, { onDelete: 'restrict' }),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => deliveries.id, { onDelete: 'restrict' }),
    version: integer('version').notNull().default(1),
    provider: varchar('provider', { length: 80 }).notNull(),
    model: varchar('model', { length: 120 }).notNull(),
    commentaryText: text('commentary_text').notNull(),
    headline: varchar('headline', { length: 80 }).notNull().default('Match update'),
    batchStartSequence: integer('batch_start_sequence').notNull(),
    batchEndSequence: integer('batch_end_sequence').notNull(),
    category: varchar('category', { length: 32 }).notNull().default('general'),
    tone: varchar('tone', { length: 32 }).notNull().default('neutral'),
    language: varchar('language', { length: 16 }).notNull().default('en'),
    promptVersion: varchar('prompt_version', { length: 80 }).notNull().default('commentary.v1'),
    accountLabel: varchar('account_label', { length: 24 }).notNull().default('primary'),
    generationLatencyMs: integer('generation_latency_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    generationStatus: aiGenerationStatusEnum('generation_status').notNull().default('completed'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    deliveryVersionUnique: unique('ai_commentary_delivery_version_unique').on(
      t.deliveryId,
      t.version
    ),
    batchRangeUnique: unique('ai_commentary_batch_range_unique').on(
      t.inningsId,
      t.batchStartSequence,
      t.batchEndSequence,
      t.version
    ),
    cycleMatchFk: foreignKey({
      name: 'ai_commentary_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    deliveryCreatedIdx: index('ai_commentary_delivery_created_idx').on(t.deliveryId, t.createdAt),
    batchCreatedIdx: index('ai_commentary_batch_created_idx').on(t.matchId, t.batchEndSequence),
    versionPositive: check('ai_commentary_version_positive', sql`${t.version} >= 1`),
    batchRangeValid: check('ai_commentary_batch_range_valid', sql`${t.batchStartSequence} >= 1 AND ${t.batchEndSequence} >= ${t.batchStartSequence}`),
  })
);

/** Durable per-innings cursor: delivery ranges are owned once and survive worker restarts. */
export const commentaryBatchCursors = pgTable(
  'commentary_batch_cursors',
  {
    inningsId: uuid('innings_id').primaryKey().references(() => innings.id, { onDelete: 'restrict' }),
    matchId: uuid('match_id').notNull().references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    processedThroughSequence: integer('processed_through_sequence').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    cycleMatchFk: foreignKey({
      name: 'commentary_batch_cursors_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    matchIdx: index('commentary_batch_cursors_match_idx').on(t.matchId, t.processedThroughSequence),
    seqNonNeg: check('commentary_batch_cursors_seq_non_neg', sql`${t.processedThroughSequence} >= 0`),
  })
);

/** Startup-safe scan cursor for canonical innings/match transition events. */
export const commentaryLifecycleCursor = pgTable('commentary_lifecycle_cursor', {
  id: varchar('id', { length: 32 }).primaryKey().default('global'),
  scannedThrough: timestamp('scanned_through', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Ask the Match grounded Q&A request/response audit records.
 */
export const aiAskRequests = pgTable(
  'ai_ask_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    snapshotSequence: integer('snapshot_sequence').notNull(),
    question: text('question').notNull(),
    answer: text('answer'),
    provider: varchar('provider', { length: 80 }),
    model: varchar('model', { length: 120 }),
    requestStatus: aiGenerationStatusEnum('request_status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  t => ({
    cycleMatchFk: foreignKey({
      name: 'ai_ask_requests_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    matchCreatedIdx: index('ai_ask_requests_match_created_idx').on(t.matchId, t.createdAt),
    seqNonNeg: check('ai_ask_requests_seq_non_neg', sql`${t.snapshotSequence} >= 0`),
  })
);

/**
 * AI provider token/cost usage ledger (exact numeric, never float).
 */
export const aiUsageRecords = pgTable(
  'ai_usage_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    matchId: uuid('match_id').references(() => matches.id, { onDelete: 'set null' }),
    featureType: varchar('feature_type', { length: 60 }).notNull(),
    provider: varchar('provider', { length: 80 }).notNull(),
    model: varchar('model', { length: 120 }).notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    estimatedCost: numeric('estimated_cost', { precision: 12, scale: 6 }).notNull().default('0'),
    requestStatus: varchar('request_status', { length: 40 }).notNull(),
    requestCount: integer('request_count').notNull().default(1),
    retryCount: integer('retry_count').notNull().default(0),
    latencyMs: integer('latency_ms'),
    batchStartSequence: integer('batch_start_sequence'),
    batchEndSequence: integer('batch_end_sequence'),
    deliveryCount: integer('delivery_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    featureCreatedIdx: index('ai_usage_feature_created_idx').on(t.featureType, t.createdAt),
    tokensNonNeg: check(
      'ai_usage_tokens_non_neg',
      sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0`
    ),
    commentaryUsageNonNeg: check('ai_usage_commentary_non_neg', sql`${t.requestCount} >= 1 AND ${t.retryCount} >= 0 AND ${t.deliveryCount} >= 0`),
  })
);

export const aiMatchAnalyses = pgTable(
  'ai_match_analyses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    inningsId: uuid('innings_id').references(() => innings.id, { onDelete: 'restrict' }),
    analysisType: varchar('analysis_type', { length: 40 }).notNull(),
    snapshotSequence: integer('snapshot_sequence').notNull(),
    stateHash: varchar('state_hash', { length: 64 }).notNull(),
    triggerType: varchar('trigger_type', { length: 40 }).notNull().default('on_demand'),
    title: varchar('title', { length: 120 }).notNull(),
    summary: text('summary').notNull(),
    insightsJson: jsonb('insights_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    importance: varchar('importance', { length: 16 }).notNull().default('normal'),
    provider: varchar('provider', { length: 80 }).notNull(),
    model: varchar('model', { length: 120 }).notNull(),
    promptVersion: varchar('prompt_version', { length: 60 }).notNull().default('analyst.v1'),
    accountLabel: varchar('account_label', { length: 24 }).notNull().default('primary'),
    contextVersion: varchar('context_version', { length: 24 }).notNull().default('2.0'),
    sequenceStart: integer('sequence_start'),
    sequenceEnd: integer('sequence_end'),
    isStale: integer('is_stale').notNull().default(0),
    supersededById: uuid('superseded_by_id'),
    latencyMs: integer('latency_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    status: aiGenerationStatusEnum('status').notNull().default('completed'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    stateDedupeUnique: unique('ai_match_analyses_state_unique').on(
      t.matchId,
      t.cycleId,
      t.analysisType,
      t.stateHash
    ),
    cycleMatchFk: foreignKey({
      name: 'ai_match_analyses_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    matchTypeCreatedIdx: index('ai_match_analyses_match_type_created_idx').on(
      t.matchId,
      t.analysisType,
      t.createdAt
    ),
    matchSeqIdx: index('ai_match_analyses_match_seq_idx').on(t.matchId, t.snapshotSequence),
    seqNonNeg: check('ai_match_analyses_seq_non_neg', sql`${t.snapshotSequence} >= 0`),
    staleValid: check('ai_match_analyses_is_stale_valid', sql`${t.isStale} IN (0, 1)`),
    telemetryNonNeg: check(
      'ai_match_analyses_telemetry_non_neg',
      sql`(${t.latencyMs} IS NULL OR ${t.latencyMs} >= 0) AND (${t.inputTokens} IS NULL OR ${t.inputTokens} >= 0) AND (${t.outputTokens} IS NULL OR ${t.outputTokens} >= 0)`
    ),
    importanceValid: check(
      'ai_match_analyses_importance_valid',
      sql`${t.importance} IN ('low', 'normal', 'high')`
    ),
  })
);

/**
 * Multi-turn Ask the Match conversations strictly scoped to (user_id, match_id).
 */
export const aiAskConversations = pgTable(
  'ai_ask_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    title: varchar('title', { length: 120 }).notNull().default('Match Q&A'),
    preferredLanguage: varchar('preferred_language', { length: 32 }).default('auto'),
    lastEntityContext: jsonb('last_entity_context')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    messageCount: integer('message_count').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    cycleMatchFk: foreignKey({
      name: 'ai_ask_conversations_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    userMatchUpdatedIdx: index('ai_ask_conversations_user_match_updated_idx').on(
      t.userId,
      t.matchId,
      t.updatedAt
    ),
    msgCountNonNeg: check('ai_ask_conversations_msg_count_non_neg', sql`${t.messageCount} >= 0`),
  })
);

/**
 * Individual turns inside an Ask the Match conversation (user + assistant).
 */
export const aiAskMessages = pgTable(
  'ai_ask_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => aiAskConversations.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    role: varchar('role', { length: 16 }).notNull(),
    originalText: text('original_text').notNull(),
    normalizedText: text('normalized_text'),
    detectedLanguage: varchar('detected_language', { length: 24 }),
    detectedScript: varchar('detected_script', { length: 16 }),
    responseStyle: varchar('response_style', { length: 32 }),
    intent: varchar('intent', { length: 48 }),
    confidence: numeric('confidence', { precision: 4, scale: 3 }),
    entitiesJson: jsonb('entities_json').$type<Record<string, unknown>>().notNull().default({}),
    snapshotSequence: integer('snapshot_sequence'),
    groundingJson: jsonb('grounding_json').$type<Record<string, unknown>>().notNull().default({}),
    provider: varchar('provider', { length: 80 }),
    model: varchar('model', { length: 120 }),
    latencyMs: integer('latency_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    status: aiGenerationStatusEnum('status').notNull().default('completed'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    conversationCreatedIdx: index('ai_ask_messages_conv_created_idx').on(
      t.conversationId,
      t.createdAt
    ),
    userMatchCreatedIdx: index('ai_ask_messages_user_match_created_idx').on(
      t.userId,
      t.matchId,
      t.createdAt
    ),
    roleValid: check('ai_ask_messages_role_valid', sql`${t.role} IN ('user', 'assistant')`),
    textLengthValid: check(
      'ai_ask_messages_text_length',
      sql`char_length(trim(${t.originalText})) BETWEEN 1 AND 2000`
    ),
    seqNonNeg: check(
      'ai_ask_messages_seq_non_neg',
      sql`${t.snapshotSequence} IS NULL OR ${t.snapshotSequence} >= 0`
    ),
    telemetryNonNeg: check(
      'ai_ask_messages_telemetry_non_neg',
      sql`(${t.latencyMs} IS NULL OR ${t.latencyMs} >= 0) AND (${t.inputTokens} IS NULL OR ${t.inputTokens} >= 0) AND (${t.outputTokens} IS NULL OR ${t.outputTokens} >= 0)`
    ),
  })
);

/**
 * Metadata-only persistence for AI Voice Agent interactions.
 * Raw user audio is NEVER persisted in PostgreSQL to protect privacy and storage.
 */
export const aiVoiceInteractions = pgTable(
  'ai_voice_interactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'restrict' }),
    cycleId: uuid('cycle_id').notNull(),
    conversationId: uuid('conversation_id').references(() => aiAskConversations.id, {
      onDelete: 'restrict',
    }),
    askMessageId: uuid('ask_message_id').references(() => aiAskMessages.id, {
      onDelete: 'restrict',
    }),
    status: varchar('status', { length: 32 }).notNull().default('pending'),
    inputSource: varchar('input_source', { length: 24 }).notNull().default('audio'),
    audioMimeType: varchar('audio_mime_type', { length: 64 }),
    audioBytes: integer('audio_bytes'),
    audioDurationMs: integer('audio_duration_ms'),
    transcript: text('transcript'),
    editedTranscript: text('edited_transcript'),
    detectedLanguageCode: varchar('detected_language_code', { length: 24 }),
    preferredLanguage: varchar('preferred_language', { length: 32 }).default('auto'),
    answerText: text('answer_text'),
    responseStyle: varchar('response_style', { length: 32 }),
    intent: varchar('intent', { length: 48 }),
    snapshotSequence: integer('snapshot_sequence'),
    sttProvider: varchar('stt_provider', { length: 40 }),
    sttModel: varchar('stt_model', { length: 80 }),
    sttLatencyMs: integer('stt_latency_ms'),
    sttStatus: varchar('stt_status', { length: 32 }).notNull().default('pending'),
    ttsProvider: varchar('tts_provider', { length: 40 }),
    ttsModel: varchar('tts_model', { length: 80 }),
    ttsVoice: varchar('tts_voice', { length: 64 }),
    ttsLanguage: varchar('tts_language', { length: 24 }),
    ttsContainer: varchar('tts_container', { length: 16 }),
    ttsLatencyMs: integer('tts_latency_ms'),
    ttsAudioBytes: integer('tts_audio_bytes'),
    ttsStatus: varchar('tts_status', { length: 32 }).notNull().default('pending'),
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: varchar('error_message', { length: 240 }),
    idempotencyKey: varchar('idempotency_key', { length: 120 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    cycleMatchFk: foreignKey({
      name: 'ai_voice_interactions_cycle_match_fk',
      columns: [t.cycleId, t.matchId],
      foreignColumns: [matchCycles.id, matchCycles.matchId],
    }).onDelete('restrict'),
    userIdempotencyUnique: unique('ai_voice_interactions_user_idemp_unique').on(
      t.userId,
      t.idempotencyKey
    ),
    userMatchCreatedIdx: index('ai_voice_interactions_user_match_created_idx').on(
      t.userId,
      t.matchId,
      t.createdAt
    ),
    statusValid: check(
      'ai_voice_interactions_status_valid',
      sql`${t.status} IN ('pending', 'transcribing', 'thinking', 'synthesizing', 'completed', 'partial_text_only', 'failed', 'cancelled')`
    ),
    sourceValid: check(
      'ai_voice_interactions_source_valid',
      sql`${t.inputSource} IN ('audio', 'transcript_edit')`
    ),
    audioSizesNonNeg: check(
      'ai_voice_interactions_sizes_non_neg',
      sql`(${t.audioBytes} IS NULL OR ${t.audioBytes} >= 0) AND (${t.audioDurationMs} IS NULL OR ${t.audioDurationMs} >= 0) AND (${t.ttsAudioBytes} IS NULL OR ${t.ttsAudioBytes} >= 0) AND (${t.sttLatencyMs} IS NULL OR ${t.sttLatencyMs} >= 0) AND (${t.ttsLatencyMs} IS NULL OR ${t.ttsLatencyMs} >= 0) AND (${t.snapshotSequence} IS NULL OR ${t.snapshotSequence} >= 0)`
    ),
  })
);

export type ChatMessage = typeof chatMessages.$inferSelect;
export type ChatModerationRecord = typeof chatModerationRecords.$inferSelect;
export type AiCommentary = typeof aiCommentary.$inferSelect;
export type CommentaryBatchCursor = typeof commentaryBatchCursors.$inferSelect;
export type AiAskRequest = typeof aiAskRequests.$inferSelect;
export type AiUsageRecord = typeof aiUsageRecords.$inferSelect;
export type AiMatchAnalysis = typeof aiMatchAnalyses.$inferSelect;
export type AiAskConversation = typeof aiAskConversations.$inferSelect;
export type AiAskMessage = typeof aiAskMessages.$inferSelect;
export type AiVoiceInteraction = typeof aiVoiceInteractions.$inferSelect;
