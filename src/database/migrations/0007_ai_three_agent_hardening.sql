-- 0007_ai_three_agent_hardening.sql
-- Strictly additive hardening for AI Cricket Analyst, Ask the Match, and AI Voice Agent.
-- Zero destructive operations; preserves all existing tables, constraints, and RLS boundaries.
-- Raw user audio is NEVER persisted in PostgreSQL (metadata only).

ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'analyst.insight.created';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'analyst.insight.updated';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'analyst.insight.stale';
--> statement-breakpoint
ALTER TABLE "ai_match_analyses"
  ADD COLUMN IF NOT EXISTS "context_version" varchar(24) DEFAULT '2.0' NOT NULL,
  ADD COLUMN IF NOT EXISTS "sequence_start" integer,
  ADD COLUMN IF NOT EXISTS "sequence_end" integer,
  ADD COLUMN IF NOT EXISTS "is_stale" integer DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS "superseded_by_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ai_match_analyses"
    ADD CONSTRAINT "ai_match_analyses_is_stale_valid" CHECK ("is_stale" IN (0, 1));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ai_match_analyses"
    ADD CONSTRAINT "ai_match_analyses_telemetry_non_neg"
    CHECK (
      ("latency_ms" IS NULL OR "latency_ms" >= 0) AND
      ("input_tokens" IS NULL OR "input_tokens" >= 0) AND
      ("output_tokens" IS NULL OR "output_tokens" >= 0)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "ai_ask_conversations"
  ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "ai_ask_messages"
    ADD CONSTRAINT "ai_ask_messages_telemetry_non_neg"
    CHECK (
      ("latency_ms" IS NULL OR "latency_ms" >= 0) AND
      ("input_tokens" IS NULL OR "input_tokens" >= 0) AND
      ("output_tokens" IS NULL OR "output_tokens" >= 0)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_voice_interactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"conversation_id" uuid,
	"ask_message_id" uuid,
	"status" varchar(32) DEFAULT 'pending' NOT NULL,
	"input_source" varchar(24) DEFAULT 'audio' NOT NULL,
	"audio_mime_type" varchar(64),
	"audio_bytes" integer,
	"audio_duration_ms" integer,
	"transcript" text,
	"edited_transcript" text,
	"detected_language_code" varchar(24),
	"preferred_language" varchar(32) DEFAULT 'auto',
	"answer_text" text,
	"response_style" varchar(32),
	"intent" varchar(48),
	"snapshot_sequence" integer,
	"stt_provider" varchar(40),
	"stt_model" varchar(80),
	"stt_latency_ms" integer,
	"stt_status" varchar(32) DEFAULT 'pending' NOT NULL,
	"tts_provider" varchar(40),
	"tts_model" varchar(80),
	"tts_voice" varchar(64),
	"tts_language" varchar(24),
	"tts_container" varchar(16),
	"tts_latency_ms" integer,
	"tts_audio_bytes" integer,
	"tts_status" varchar(32) DEFAULT 'pending' NOT NULL,
	"error_code" varchar(64),
	"error_message" varchar(240),
	"idempotency_key" varchar(120),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_voice_interactions_user_idemp_unique" UNIQUE("user_id","idempotency_key"),
	CONSTRAINT "ai_voice_interactions_status_valid" CHECK ("status" IN ('pending', 'transcribing', 'thinking', 'synthesizing', 'completed', 'partial_text_only', 'failed', 'cancelled')),
	CONSTRAINT "ai_voice_interactions_source_valid" CHECK ("input_source" IN ('audio', 'transcript_edit')),
	CONSTRAINT "ai_voice_interactions_sizes_non_neg" CHECK (
		("audio_bytes" IS NULL OR "audio_bytes" >= 0) AND
		("audio_duration_ms" IS NULL OR "audio_duration_ms" >= 0) AND
		("tts_audio_bytes" IS NULL OR "tts_audio_bytes" >= 0) AND
		("stt_latency_ms" IS NULL OR "stt_latency_ms" >= 0) AND
		("tts_latency_ms" IS NULL OR "tts_latency_ms" >= 0) AND
		("snapshot_sequence" IS NULL OR "snapshot_sequence" >= 0)
	)
);
--> statement-breakpoint
ALTER TABLE "ai_voice_interactions" ADD CONSTRAINT "ai_voice_interactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_voice_interactions" ADD CONSTRAINT "ai_voice_interactions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_voice_interactions" ADD CONSTRAINT "ai_voice_interactions_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_voice_interactions" ADD CONSTRAINT "ai_voice_interactions_conversation_id_ai_ask_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_ask_conversations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_voice_interactions" ADD CONSTRAINT "ai_voice_interactions_ask_message_id_ai_ask_messages_id_fk" FOREIGN KEY ("ask_message_id") REFERENCES "public"."ai_ask_messages"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_voice_interactions_user_match_created_idx" ON "ai_voice_interactions" USING btree ("user_id","match_id","created_at");
--> statement-breakpoint
ALTER TABLE "public"."ai_voice_interactions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE "public"."ai_voice_interactions" FROM PUBLIC, anon, authenticated;
