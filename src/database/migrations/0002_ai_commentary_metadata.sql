ALTER TABLE "ai_commentary" ADD COLUMN "category" varchar(32) DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "tone" varchar(32) DEFAULT 'neutral' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "language" varchar(16) DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "prompt_version" varchar(80) DEFAULT 'commentary.v1' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "account_label" varchar(24) DEFAULT 'primary' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "generation_latency_ms" integer;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "input_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "output_tokens" integer;