-- 0006_ai_analyst_and_ask_match.sql
-- Additive migration for AI Cricket Analyst and Multilingual AI Ask the Match.
-- Zero destructive operations; preserves all existing tables, constraints, and RLS boundaries.

CREATE TABLE IF NOT EXISTS "ai_match_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"innings_id" uuid,
	"analysis_type" varchar(40) NOT NULL,
	"snapshot_sequence" integer NOT NULL,
	"state_hash" varchar(64) NOT NULL,
	"trigger_type" varchar(40) DEFAULT 'on_demand' NOT NULL,
	"title" varchar(120) NOT NULL,
	"summary" text NOT NULL,
	"insights_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"importance" varchar(16) DEFAULT 'normal' NOT NULL,
	"provider" varchar(80) NOT NULL,
	"model" varchar(120) NOT NULL,
	"prompt_version" varchar(60) DEFAULT 'analyst.v1' NOT NULL,
	"account_label" varchar(24) DEFAULT 'primary' NOT NULL,
	"latency_ms" integer,
	"input_tokens" integer,
	"output_tokens" integer,
	"status" "ai_generation_status" DEFAULT 'completed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_match_analyses_state_unique" UNIQUE("match_id","cycle_id","analysis_type","state_hash"),
	CONSTRAINT "ai_match_analyses_seq_non_neg" CHECK ("ai_match_analyses"."snapshot_sequence" >= 0),
	CONSTRAINT "ai_match_analyses_importance_valid" CHECK ("ai_match_analyses"."importance" IN ('low', 'normal', 'high'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_ask_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"title" varchar(120) DEFAULT 'Match Q&A' NOT NULL,
	"preferred_language" varchar(32) DEFAULT 'auto',
	"last_entity_context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"message_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_ask_conversations_msg_count_non_neg" CHECK ("ai_ask_conversations"."message_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_ask_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"role" varchar(16) NOT NULL,
	"original_text" text NOT NULL,
	"normalized_text" text,
	"detected_language" varchar(24),
	"detected_script" varchar(16),
	"response_style" varchar(32),
	"intent" varchar(48),
	"confidence" numeric(4, 3),
	"entities_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"snapshot_sequence" integer,
	"grounding_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"provider" varchar(80),
	"model" varchar(120),
	"latency_ms" integer,
	"input_tokens" integer,
	"output_tokens" integer,
	"status" "ai_generation_status" DEFAULT 'completed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_ask_messages_role_valid" CHECK ("ai_ask_messages"."role" IN ('user', 'assistant')),
	CONSTRAINT "ai_ask_messages_text_length" CHECK (char_length(trim("ai_ask_messages"."original_text")) BETWEEN 1 AND 2000),
	CONSTRAINT "ai_ask_messages_seq_non_neg" CHECK ("ai_ask_messages"."snapshot_sequence" IS NULL OR "ai_ask_messages"."snapshot_sequence" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_match_analyses" ADD CONSTRAINT "ai_match_analyses_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_match_analyses" ADD CONSTRAINT "ai_match_analyses_innings_id_innings_id_fk" FOREIGN KEY ("innings_id") REFERENCES "public"."innings"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_match_analyses" ADD CONSTRAINT "ai_match_analyses_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_match_analyses_match_type_created_idx" ON "ai_match_analyses" USING btree ("match_id","analysis_type","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_match_analyses_match_seq_idx" ON "ai_match_analyses" USING btree ("match_id","snapshot_sequence");
--> statement-breakpoint
ALTER TABLE "ai_ask_conversations" ADD CONSTRAINT "ai_ask_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_ask_conversations" ADD CONSTRAINT "ai_ask_conversations_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_ask_conversations" ADD CONSTRAINT "ai_ask_conversations_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_ask_conversations_user_match_updated_idx" ON "ai_ask_conversations" USING btree ("user_id","match_id","updated_at");
--> statement-breakpoint
ALTER TABLE "ai_ask_messages" ADD CONSTRAINT "ai_ask_messages_conversation_id_ai_ask_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_ask_conversations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_ask_messages" ADD CONSTRAINT "ai_ask_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_ask_messages" ADD CONSTRAINT "ai_ask_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_ask_messages_conv_created_idx" ON "ai_ask_messages" USING btree ("conversation_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_ask_messages_user_match_created_idx" ON "ai_ask_messages" USING btree ("user_id","match_id","created_at");
--> statement-breakpoint
ALTER TABLE "public"."ai_match_analyses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."ai_ask_conversations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."ai_ask_messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE
  "public"."ai_match_analyses",
  "public"."ai_ask_conversations",
  "public"."ai_ask_messages"
FROM PUBLIC, anon, authenticated;
