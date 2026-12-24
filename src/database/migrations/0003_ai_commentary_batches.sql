CREATE TABLE "commentary_batch_cursors" (
	"innings_id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"processed_through_sequence" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commentary_batch_cursors_seq_non_neg" CHECK ("commentary_batch_cursors"."processed_through_sequence" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "innings_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "headline" varchar(80) DEFAULT 'Match update' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "batch_start_sequence" integer;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD COLUMN "batch_end_sequence" integer;--> statement-breakpoint
UPDATE "ai_commentary" c SET "innings_id" = d."innings_id" FROM "deliveries" d WHERE d."id" = c."delivery_id";--> statement-breakpoint
UPDATE "ai_commentary" c SET "batch_start_sequence" = e."sequence"::integer, "batch_end_sequence" = e."sequence"::integer FROM "match_events" e WHERE e."aggregate_id" = c."delivery_id" AND e."match_id" = c."match_id" AND e."event_type" = 'delivery.recorded';--> statement-breakpoint
ALTER TABLE "ai_commentary" ALTER COLUMN "innings_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ALTER COLUMN "batch_start_sequence" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_commentary" ALTER COLUMN "batch_end_sequence" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD COLUMN "request_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD COLUMN "batch_start_sequence" integer;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD COLUMN "batch_end_sequence" integer;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD COLUMN "delivery_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commentary_batch_cursors" ADD CONSTRAINT "commentary_batch_cursors_innings_id_innings_id_fk" FOREIGN KEY ("innings_id") REFERENCES "public"."innings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commentary_batch_cursors" ADD CONSTRAINT "commentary_batch_cursors_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commentary_batch_cursors" ADD CONSTRAINT "commentary_batch_cursors_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commentary_batch_cursors_match_idx" ON "commentary_batch_cursors" USING btree ("match_id","processed_through_sequence");--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD CONSTRAINT "ai_commentary_innings_id_innings_id_fk" FOREIGN KEY ("innings_id") REFERENCES "public"."innings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_commentary_batch_created_idx" ON "ai_commentary" USING btree ("match_id","batch_end_sequence");--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD CONSTRAINT "ai_commentary_batch_range_unique" UNIQUE("innings_id","batch_start_sequence","batch_end_sequence","version");--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD CONSTRAINT "ai_commentary_batch_range_valid" CHECK ("ai_commentary"."batch_start_sequence" >= 1 AND "ai_commentary"."batch_end_sequence" >= "ai_commentary"."batch_start_sequence");--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD CONSTRAINT "ai_usage_commentary_non_neg" CHECK ("ai_usage_records"."request_count" >= 1 AND "ai_usage_records"."retry_count" >= 0 AND "ai_usage_records"."delivery_count" >= 0);
