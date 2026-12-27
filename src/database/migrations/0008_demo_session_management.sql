-- 0008_demo_session_management.sql
-- Strictly additive migration for production-safe Demo Session Management.
-- Zero destructive operations; preserves all existing matches, cycles, deliveries, predictions, chat, and AI history.

ALTER TABLE "matches"
  ADD COLUMN IF NOT EXISTS "is_demo" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "matches_source_demo_idx" ON "matches" USING btree ("source","is_demo");
--> statement-breakpoint
-- Explicitly classify only the seeded simulator 'demo' match; real provider matches and other matches stay false.
UPDATE "matches" SET "is_demo" = true WHERE "source" = 'simulator' AND "public_id" = 'demo';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'demo.session.created';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'demo.session.started';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'demo.session.stopping';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'demo.session.stopped';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'demo.session.completed';
--> statement-breakpoint
ALTER TYPE "public"."match_event_type" ADD VALUE IF NOT EXISTS 'demo.session.failed';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "demo_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"demo_slot" varchar(40) DEFAULT 'primary' NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"session_number" integer NOT NULL,
	"status" varchar(24) DEFAULT 'created' NOT NULL,
	"ownership_generation" bigint DEFAULT 0 NOT NULL,
	"started_by" uuid,
	"stopped_by" uuid,
	"idempotency_key" varchar(120),
	"failure_reason" varchar(240),
	"configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone,
	"stopped_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_sessions_slot_number_unique" UNIQUE("demo_slot","session_number"),
	CONSTRAINT "demo_sessions_started_by_idemp_unique" UNIQUE("started_by","idempotency_key"),
	CONSTRAINT "demo_sessions_number_positive" CHECK ("demo_sessions"."session_number" >= 1),
	CONSTRAINT "demo_sessions_gen_non_neg" CHECK ("demo_sessions"."ownership_generation" >= 0),
	CONSTRAINT "demo_sessions_status_valid" CHECK ("demo_sessions"."status" IN ('created', 'starting', 'running', 'stopping', 'stopped', 'completed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_stopped_by_users_id_fk" FOREIGN KEY ("stopped_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "demo_sessions_one_active_slot_idx" ON "demo_sessions" USING btree ("demo_slot") WHERE "demo_sessions"."status" IN ('created', 'starting', 'running', 'stopping');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "demo_sessions_slot_created_idx" ON "demo_sessions" USING btree ("demo_slot","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "demo_sessions_match_cycle_idx" ON "demo_sessions" USING btree ("match_id","cycle_id");
--> statement-breakpoint
ALTER TABLE "public"."demo_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE "public"."demo_sessions" FROM PUBLIC, anon, authenticated;
