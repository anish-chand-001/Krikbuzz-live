CREATE TYPE "public"."account_status" AS ENUM('active', 'suspended', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."ai_generation_status" AS ENUM('pending', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."innings_status" AS ENUM('not_started', 'in_progress', 'completed', 'abandoned', 'declared');--> statement-breakpoint
CREATE TYPE "public"."match_event_type" AS ENUM('match.started', 'match.cycle.started', 'innings.started', 'delivery.recorded', 'over.completed', 'wicket.fallen', 'innings.completed', 'match.completed', 'prediction.settled', 'chat.posted', 'commentary.created');--> statement-breakpoint
CREATE TYPE "public"."match_format" AS ENUM('t10', 't20', 'odi', 't50', 'test');--> statement-breakpoint
CREATE TYPE "public"."match_result_type" AS ENUM('win_by_runs', 'win_by_wickets', 'tie', 'draw', 'no_result', 'abandoned', 'super_over');--> statement-breakpoint
CREATE TYPE "public"."match_source" AS ENUM('simulator', 'provider');--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('scheduled', 'ready', 'toss_completed', 'live', 'innings_break', 'super_over_pending', 'super_over_in_progress', 'interrupted', 'completed', 'abandoned', 'no_result');--> statement-breakpoint
CREATE TYPE "public"."moderation_decision" AS ENUM('allowed', 'rejected', 'unavailable');--> statement-breakpoint
CREATE TYPE "public"."outbox_status" AS ENUM('pending', 'processing', 'published', 'dead_letter');--> statement-breakpoint
CREATE TYPE "public"."player_role" AS ENUM('batter', 'bowler', 'all_rounder', 'wicket_keeper');--> statement-breakpoint
CREATE TYPE "public"."prediction_bucket" AS ENUM('0-5', '6-10', '11+');--> statement-breakpoint
CREATE TYPE "public"."prediction_result_type" AS ENUM('exact', 'adjacent', 'miss', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."prediction_round_status" AS ENUM('open', 'locked', 'settled', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."simulator_status" AS ENUM('idle', 'active', 'paused');--> statement-breakpoint
CREATE TYPE "public"."squad_selection_status" AS ENUM('playing_xi', 'substitute', 'bench');--> statement-breakpoint
CREATE TYPE "public"."toss_decision" AS ENUM('bat_first', 'field_first');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('fan', 'admin');--> statement-breakpoint
CREATE TYPE "public"."wicket_kind" AS ENUM('bowled', 'caught', 'caught_and_bowled', 'lbw', 'stumped', 'run_out', 'hit_wicket', 'obstructing_the_field', 'timed_out', 'retired_hurt', 'retired_out');--> statement-breakpoint
CREATE TYPE "public"."work_status" AS ENUM('pending', 'leased', 'completed', 'dead_letter');--> statement-breakpoint
CREATE TABLE "admin_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"action" varchar(100) NOT NULL,
	"entity_type" varchar(80) NOT NULL,
	"entity_id" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "user_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_role_unique" UNIQUE("user_id","role")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"email" varchar(254) NOT NULL,
	"normalized_email" varchar(254) NOT NULL,
	"password_hash" text NOT NULL,
	"avatar_url" text,
	"account_status" "account_status" DEFAULT 'active' NOT NULL,
	"email_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_normalized_email_unique" UNIQUE("normalized_email"),
	CONSTRAINT "users_name_not_blank" CHECK (char_length(trim("users"."name")) BETWEEN 1 AND 100),
	CONSTRAINT "users_normalized_email_lower" CHECK ("users"."normalized_email" = lower("users"."normalized_email"))
);
--> statement-breakpoint
CREATE TABLE "match_cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_number" integer NOT NULL,
	"cycle_status" "match_status" DEFAULT 'scheduled' NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_cycles_match_number_unique" UNIQUE("match_id","cycle_number"),
	CONSTRAINT "match_cycles_id_match_unique" UNIQUE("id","match_id"),
	CONSTRAINT "match_cycles_number_positive" CHECK ("match_cycles"."cycle_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "match_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"result_type" "match_result_type" NOT NULL,
	"winner_team_id" uuid,
	"winning_margin" integer,
	"result_description" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_results_match_cycle_unique" UNIQUE("match_id","cycle_id"),
	CONSTRAINT "match_results_margin_non_neg" CHECK ("match_results"."winning_margin" IS NULL OR "match_results"."winning_margin" >= 0)
);
--> statement-breakpoint
CREATE TABLE "match_squads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"selection_status" "squad_selection_status" DEFAULT 'playing_xi' NOT NULL,
	"is_captain" boolean DEFAULT false NOT NULL,
	"is_wicketkeeper" boolean DEFAULT false NOT NULL,
	"batting_order" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_squads_match_player_unique" UNIQUE("match_id","player_id"),
	CONSTRAINT "match_squads_batting_order_check" CHECK ("match_squads"."batting_order" IS NULL OR "match_squads"."batting_order" >= 1)
);
--> statement-breakpoint
CREATE TABLE "match_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"team_position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_teams_match_team_unique" UNIQUE("match_id","team_id"),
	CONSTRAINT "match_teams_match_pos_unique" UNIQUE("match_id","team_position"),
	CONSTRAINT "match_teams_position_check" CHECK ("match_teams"."team_position" IN (1, 2))
);
--> statement-breakpoint
CREATE TABLE "match_tosses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"winner_team_id" uuid NOT NULL,
	"decision" "toss_decision" NOT NULL,
	"conducted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_tosses_match_cycle_unique" UNIQUE("match_id","cycle_id")
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_id" text NOT NULL,
	"venue_id" uuid,
	"match_name" varchar(200) NOT NULL,
	"match_format" "match_format" DEFAULT 't20' NOT NULL,
	"source" "match_source" DEFAULT 'simulator' NOT NULL,
	"match_status" "match_status" DEFAULT 'scheduled' NOT NULL,
	"scheduled_start_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"current_cycle_id" uuid,
	"last_event_sequence" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matches_public_id_unique" UNIQUE("public_id"),
	CONSTRAINT "matches_last_seq_non_negative" CHECK ("matches"."last_event_sequence" >= 0),
	CONSTRAINT "matches_public_id_not_blank" CHECK (char_length(trim("matches"."public_id")) > 0)
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" varchar(150) NOT NULL,
	"team_id" uuid,
	"playing_role" "player_role" NOT NULL,
	"batting_style" varchar(50),
	"bowling_style" varchar(50),
	"jersey_number" integer,
	"profile_image_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "players_jersey_positive" CHECK ("players"."jersey_number" IS NULL OR "players"."jersey_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "simulator_states" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"desired_status" "simulator_status" DEFAULT 'idle' NOT NULL,
	"lease_owner" text,
	"ownership_generation" bigint DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"last_tick_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "simulator_states_gen_non_neg" CHECK ("simulator_states"."ownership_generation" >= 0)
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"short_name" varchar(10) NOT NULL,
	"team_type" varchar(40) DEFAULT 'club' NOT NULL,
	"logo_url" text,
	"color_primary" varchar(7),
	"color_secondary" varchar(7),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_short_name_unique" UNIQUE("short_name")
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"city" varchar(100),
	"country" varchar(100),
	"capacity" integer,
	"pitch_type" varchar(50),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venues_capacity_positive" CHECK ("venues"."capacity" IS NULL OR "venues"."capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"innings_id" uuid NOT NULL,
	"delivery_order" integer NOT NULL,
	"over_number" integer NOT NULL,
	"delivery_number" integer NOT NULL,
	"legal_ball_in_over" integer NOT NULL,
	"batter_id" uuid NOT NULL,
	"non_striker_id" uuid NOT NULL,
	"bowler_id" uuid NOT NULL,
	"runs_batter" integer DEFAULT 0 NOT NULL,
	"wides" integer DEFAULT 0 NOT NULL,
	"no_balls" integer DEFAULT 0 NOT NULL,
	"byes" integer DEFAULT 0 NOT NULL,
	"leg_byes" integer DEFAULT 0 NOT NULL,
	"penalty_runs" integer DEFAULT 0 NOT NULL,
	"total_runs" integer NOT NULL,
	"bowler_conceded_runs" integer NOT NULL,
	"is_legal" boolean NOT NULL,
	"is_free_hit" boolean DEFAULT false NOT NULL,
	"delivery_type" varchar(40) DEFAULT 'standard' NOT NULL,
	"idempotency_key" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliveries_innings_order_unique" UNIQUE("innings_id","delivery_order"),
	CONSTRAINT "deliveries_innings_over_pos_unique" UNIQUE("innings_id","over_number","delivery_number"),
	CONSTRAINT "deliveries_match_idempotency_unique" UNIQUE("match_id","idempotency_key"),
	CONSTRAINT "deliveries_order_positive" CHECK ("deliveries"."delivery_order" >= 1),
	CONSTRAINT "deliveries_over_positive" CHECK ("deliveries"."over_number" >= 1),
	CONSTRAINT "deliveries_num_positive" CHECK ("deliveries"."delivery_number" >= 1),
	CONSTRAINT "deliveries_legal_ball_range" CHECK ("deliveries"."legal_ball_in_over" BETWEEN 0 AND 6),
	CONSTRAINT "deliveries_distinct_players" CHECK ("deliveries"."batter_id" <> "deliveries"."non_striker_id" AND "deliveries"."bowler_id" <> "deliveries"."batter_id" AND "deliveries"."bowler_id" <> "deliveries"."non_striker_id"),
	CONSTRAINT "deliveries_runs_non_negative" CHECK ("deliveries"."runs_batter" >= 0 AND "deliveries"."wides" >= 0 AND "deliveries"."no_balls" IN (0, 1) AND "deliveries"."byes" >= 0 AND "deliveries"."leg_byes" >= 0 AND "deliveries"."penalty_runs" >= 0),
	CONSTRAINT "deliveries_total_runs_exact" CHECK ("deliveries"."total_runs" = "deliveries"."runs_batter" + "deliveries"."wides" + "deliveries"."no_balls" + "deliveries"."byes" + "deliveries"."leg_byes" + "deliveries"."penalty_runs"),
	CONSTRAINT "deliveries_bowler_conceded_exact" CHECK ("deliveries"."bowler_conceded_runs" = "deliveries"."runs_batter" + "deliveries"."wides" + "deliveries"."no_balls"),
	CONSTRAINT "deliveries_extras_mutual_exclusion" CHECK (NOT ("deliveries"."wides" > 0 AND "deliveries"."no_balls" > 0) AND NOT ("deliveries"."byes" > 0 AND "deliveries"."leg_byes" > 0)),
	CONSTRAINT "deliveries_wide_rules" CHECK ("deliveries"."wides" = 0 OR ("deliveries"."runs_batter" = 0 AND "deliveries"."byes" = 0 AND "deliveries"."leg_byes" = 0 AND "deliveries"."is_legal" = false)),
	CONSTRAINT "deliveries_no_ball_illegal" CHECK ("deliveries"."no_balls" = 0 OR "deliveries"."is_legal" = false),
	CONSTRAINT "deliveries_byes_exclude_bat" CHECK (("deliveries"."byes" = 0 AND "deliveries"."leg_byes" = 0) OR "deliveries"."runs_batter" = 0),
	CONSTRAINT "deliveries_no_ball_not_bat_and_byes" CHECK ("deliveries"."no_balls" = 0 OR NOT ("deliveries"."runs_batter" > 0 AND ("deliveries"."byes" > 0 OR "deliveries"."leg_byes" > 0)))
);
--> statement-breakpoint
CREATE TABLE "delivery_wickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"dismissed_player_id" uuid NOT NULL,
	"dismissal_type" "wicket_kind" NOT NULL,
	"fielder_id" uuid,
	"bowler_credited" boolean NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_wickets_delivery_unique" UNIQUE("delivery_id")
);
--> statement-breakpoint
CREATE TABLE "innings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"innings_number" integer NOT NULL,
	"batting_team_id" uuid NOT NULL,
	"bowling_team_id" uuid NOT NULL,
	"innings_status" "innings_status" DEFAULT 'not_started' NOT NULL,
	"total_runs" integer DEFAULT 0 NOT NULL,
	"total_wickets" integer DEFAULT 0 NOT NULL,
	"legal_balls" integer DEFAULT 0 NOT NULL,
	"extras_total" integer DEFAULT 0 NOT NULL,
	"target_runs" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "innings_cycle_number_unique" UNIQUE("cycle_id","innings_number"),
	CONSTRAINT "innings_id_cycle_match_unique" UNIQUE("id","cycle_id","match_id"),
	CONSTRAINT "innings_number_positive" CHECK ("innings"."innings_number" >= 1),
	CONSTRAINT "innings_different_teams" CHECK ("innings"."batting_team_id" <> "innings"."bowling_team_id"),
	CONSTRAINT "innings_non_negative_totals" CHECK ("innings"."total_runs" >= 0 AND "innings"."total_wickets" >= 0 AND "innings"."legal_balls" >= 0 AND "innings"."extras_total" >= 0),
	CONSTRAINT "innings_target_positive" CHECK ("innings"."target_runs" IS NULL OR "innings"."target_runs" >= 1)
);
--> statement-breakpoint
CREATE TABLE "data_correction_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid,
	"cycle_id" uuid,
	"entity_type" varchar(80) NOT NULL,
	"entity_id" uuid NOT NULL,
	"correction_type" varchar(80) NOT NULL,
	"previous_value" jsonb,
	"corrected_value" jsonb NOT NULL,
	"reason" text NOT NULL,
	"performed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "match_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"sequence" bigint NOT NULL,
	"event_type" "match_event_type" NOT NULL,
	"aggregate_type" varchar(60) NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_events_match_seq_unique" UNIQUE("match_id","sequence"),
	CONSTRAINT "match_events_seq_positive" CHECK ("match_events"."sequence" >= 1)
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"processing_status" "outbox_status" DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 20 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_events_event_unique" UNIQUE("event_id"),
	CONSTRAINT "outbox_events_attempts_non_neg" CHECK ("outbox_events"."attempt_count" >= 0 AND "outbox_events"."max_attempts" >= 1)
);
--> statement-breakpoint
CREATE TABLE "work_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_type" varchar(80) NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "work_status" DEFAULT 'pending' NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"lease_owner" text,
	"ownership_generation" bigint DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"last_error" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_items_dedupe_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "work_items_attempts_non_neg" CHECK ("work_items"."attempt_count" >= 0 AND "work_items"."max_attempts" >= 1 AND "work_items"."ownership_generation" >= 0)
);
--> statement-breakpoint
CREATE TABLE "match_leaderboard_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"total_points" integer DEFAULT 0 NOT NULL,
	"exact_count" integer DEFAULT 0 NOT NULL,
	"settled_count" integer DEFAULT 0 NOT NULL,
	"rank" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_leaderboard_match_cycle_user_unique" UNIQUE("match_id","cycle_id","user_id"),
	CONSTRAINT "match_leaderboard_valid_metrics" CHECK ("match_leaderboard_entries"."total_points" >= 0 AND "match_leaderboard_entries"."exact_count" >= 0 AND "match_leaderboard_entries"."settled_count" >= 0 AND "match_leaderboard_entries"."rank" >= 1)
);
--> statement-breakpoint
CREATE TABLE "points_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"source_type" varchar(50) NOT NULL,
	"source_id" uuid NOT NULL,
	"points_delta" integer NOT NULL,
	"reason" varchar(200) NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_ledger_idempotency_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "prediction_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prediction_id" uuid NOT NULL,
	"actual_bucket" "prediction_bucket",
	"awarded_points" integer NOT NULL,
	"result_type" "prediction_result_type" NOT NULL,
	"settled_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prediction_results_prediction_unique" UNIQUE("prediction_id"),
	CONSTRAINT "prediction_results_points_allowed" CHECK ("prediction_results"."awarded_points" IN (0, 3, 10))
);
--> statement-breakpoint
CREATE TABLE "prediction_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"innings_id" uuid NOT NULL,
	"over_number" integer NOT NULL,
	"lock_at" timestamp with time zone,
	"round_status" "prediction_round_status" DEFAULT 'open' NOT NULL,
	"actual_runs" integer,
	"actual_bucket" "prediction_bucket",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "prediction_rounds_innings_over_unique" UNIQUE("innings_id","over_number"),
	CONSTRAINT "prediction_rounds_over_positive" CHECK ("prediction_rounds"."over_number" >= 1),
	CONSTRAINT "prediction_rounds_actual_runs_non_neg" CHECK ("prediction_rounds"."actual_runs" IS NULL OR "prediction_rounds"."actual_runs" >= 0)
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prediction_round_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"predicted_bucket" "prediction_bucket" NOT NULL,
	"idempotency_key" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "predictions_round_user_unique" UNIQUE("prediction_round_id","user_id"),
	CONSTRAINT "predictions_idempotency_unique" UNIQUE("user_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "ai_ask_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"snapshot_sequence" integer NOT NULL,
	"question" text NOT NULL,
	"answer" text,
	"provider" varchar(80),
	"model" varchar(120),
	"request_status" "ai_generation_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "ai_ask_requests_seq_non_neg" CHECK ("ai_ask_requests"."snapshot_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_commentary" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"provider" varchar(80) NOT NULL,
	"model" varchar(120) NOT NULL,
	"commentary_text" text NOT NULL,
	"generation_status" "ai_generation_status" DEFAULT 'completed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_commentary_delivery_version_unique" UNIQUE("delivery_id","version"),
	CONSTRAINT "ai_commentary_version_positive" CHECK ("ai_commentary"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "ai_usage_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"match_id" uuid,
	"feature_type" varchar(60) NOT NULL,
	"provider" varchar(80) NOT NULL,
	"model" varchar(120) NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"estimated_cost" numeric(12, 6) DEFAULT '0' NOT NULL,
	"request_status" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_tokens_non_neg" CHECK ("ai_usage_records"."input_tokens" >= 0 AND "ai_usage_records"."output_tokens" >= 0)
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"message_text" text NOT NULL,
	"moderation_status" "moderation_decision" DEFAULT 'allowed' NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_user_idempotency_unique" UNIQUE("user_id","idempotency_key"),
	CONSTRAINT "chat_messages_allowed_only" CHECK ("chat_messages"."moderation_status" = 'allowed'),
	CONSTRAINT "chat_messages_text_length" CHECK (char_length(trim("chat_messages"."message_text")) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE "chat_moderation_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid,
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"moderation_provider" varchar(80) NOT NULL,
	"decision" "moderation_decision" NOT NULL,
	"reason" varchar(200),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_cycles" ADD CONSTRAINT "match_cycles_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_winner_team_id_teams_id_fk" FOREIGN KEY ("winner_team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_squads" ADD CONSTRAINT "match_squads_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_squads" ADD CONSTRAINT "match_squads_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_squads" ADD CONSTRAINT "match_squads_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_squads" ADD CONSTRAINT "match_squads_match_team_fk" FOREIGN KEY ("match_id","team_id") REFERENCES "public"."match_teams"("match_id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_teams" ADD CONSTRAINT "match_teams_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_teams" ADD CONSTRAINT "match_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_tosses" ADD CONSTRAINT "match_tosses_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_tosses" ADD CONSTRAINT "match_tosses_winner_team_id_teams_id_fk" FOREIGN KEY ("winner_team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_tosses" ADD CONSTRAINT "match_tosses_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_tosses" ADD CONSTRAINT "match_tosses_winner_team_fk" FOREIGN KEY ("match_id","winner_team_id") REFERENCES "public"."match_teams"("match_id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulator_states" ADD CONSTRAINT "simulator_states_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_batter_id_players_id_fk" FOREIGN KEY ("batter_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_non_striker_id_players_id_fk" FOREIGN KEY ("non_striker_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_bowler_id_players_id_fk" FOREIGN KEY ("bowler_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_innings_cycle_match_fk" FOREIGN KEY ("innings_id","cycle_id","match_id") REFERENCES "public"."innings"("id","cycle_id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_wickets" ADD CONSTRAINT "delivery_wickets_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_wickets" ADD CONSTRAINT "delivery_wickets_dismissed_player_id_players_id_fk" FOREIGN KEY ("dismissed_player_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_wickets" ADD CONSTRAINT "delivery_wickets_fielder_id_players_id_fk" FOREIGN KEY ("fielder_id") REFERENCES "public"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings" ADD CONSTRAINT "innings_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings" ADD CONSTRAINT "innings_batting_team_id_teams_id_fk" FOREIGN KEY ("batting_team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings" ADD CONSTRAINT "innings_bowling_team_id_teams_id_fk" FOREIGN KEY ("bowling_team_id") REFERENCES "public"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings" ADD CONSTRAINT "innings_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_correction_logs" ADD CONSTRAINT "data_correction_logs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_correction_logs" ADD CONSTRAINT "data_correction_logs_cycle_id_match_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."match_cycles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_correction_logs" ADD CONSTRAINT "data_correction_logs_performed_by_users_id_fk" FOREIGN KEY ("performed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_event_id_match_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."match_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_leaderboard_entries" ADD CONSTRAINT "match_leaderboard_entries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_leaderboard_entries" ADD CONSTRAINT "match_leaderboard_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_leaderboard_entries" ADD CONSTRAINT "match_leaderboard_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger" ADD CONSTRAINT "points_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger" ADD CONSTRAINT "points_ledger_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger" ADD CONSTRAINT "points_ledger_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prediction_results" ADD CONSTRAINT "prediction_results_prediction_id_predictions_id_fk" FOREIGN KEY ("prediction_id") REFERENCES "public"."predictions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prediction_rounds" ADD CONSTRAINT "prediction_rounds_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prediction_rounds" ADD CONSTRAINT "prediction_rounds_innings_cycle_match_fk" FOREIGN KEY ("innings_id","cycle_id","match_id") REFERENCES "public"."innings"("id","cycle_id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_prediction_round_id_prediction_rounds_id_fk" FOREIGN KEY ("prediction_round_id") REFERENCES "public"."prediction_rounds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ask_requests" ADD CONSTRAINT "ai_ask_requests_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ask_requests" ADD CONSTRAINT "ai_ask_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_ask_requests" ADD CONSTRAINT "ai_ask_requests_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD CONSTRAINT "ai_commentary_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD CONSTRAINT "ai_commentary_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_commentary" ADD CONSTRAINT "ai_commentary_cycle_match_fk" FOREIGN KEY ("cycle_id","match_id") REFERENCES "public"."match_cycles"("id","match_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD CONSTRAINT "ai_usage_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_records" ADD CONSTRAINT "ai_usage_records_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_moderation_records" ADD CONSTRAINT "chat_moderation_records_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_moderation_records" ADD CONSTRAINT "chat_moderation_records_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_moderation_records" ADD CONSTRAINT "chat_moderation_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_logs_admin_created_idx" ON "admin_audit_logs" USING btree ("admin_user_id","created_at");--> statement-breakpoint
CREATE INDEX "admin_audit_logs_entity_idx" ON "admin_audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "user_roles_user_idx" ON "user_roles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "matches_status_start_idx" ON "matches" USING btree ("match_status","scheduled_start_at");--> statement-breakpoint
CREATE INDEX "matches_venue_idx" ON "matches" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "players_full_name_idx" ON "players" USING btree ("full_name");--> statement-breakpoint
CREATE INDEX "players_team_idx" ON "players" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "teams_name_idx" ON "teams" USING btree ("name");--> statement-breakpoint
CREATE INDEX "venues_name_idx" ON "venues" USING btree ("name");--> statement-breakpoint
CREATE INDEX "deliveries_innings_over_idx" ON "deliveries" USING btree ("innings_id","over_number","delivery_number");--> statement-breakpoint
CREATE INDEX "deliveries_match_cycle_idx" ON "deliveries" USING btree ("match_id","cycle_id","created_at");--> statement-breakpoint
CREATE INDEX "deliveries_batter_idx" ON "deliveries" USING btree ("batter_id");--> statement-breakpoint
CREATE INDEX "deliveries_bowler_idx" ON "deliveries" USING btree ("bowler_id");--> statement-breakpoint
CREATE INDEX "delivery_wickets_dismissed_idx" ON "delivery_wickets" USING btree ("dismissed_player_id");--> statement-breakpoint
CREATE INDEX "data_correction_logs_entity_idx" ON "data_correction_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "data_correction_logs_match_cycle_idx" ON "data_correction_logs" USING btree ("match_id","cycle_id");--> statement-breakpoint
CREATE INDEX "match_events_match_type_seq_idx" ON "match_events" USING btree ("match_id","event_type","sequence");--> statement-breakpoint
CREATE INDEX "outbox_events_claim_idx" ON "outbox_events" USING btree ("processing_status","available_at");--> statement-breakpoint
CREATE INDEX "outbox_events_lease_idx" ON "outbox_events" USING btree ("processing_status","lease_expires_at");--> statement-breakpoint
CREATE INDEX "work_items_claim_idx" ON "work_items" USING btree ("status","available_at","priority");--> statement-breakpoint
CREATE INDEX "work_items_lease_idx" ON "work_items" USING btree ("status","lease_expires_at");--> statement-breakpoint
CREATE INDEX "match_leaderboard_rank_idx" ON "match_leaderboard_entries" USING btree ("match_id","cycle_id","rank");--> statement-breakpoint
CREATE INDEX "points_ledger_user_created_idx" ON "points_ledger" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "points_ledger_match_cycle_user_idx" ON "points_ledger" USING btree ("match_id","cycle_id","user_id");--> statement-breakpoint
CREATE INDEX "prediction_rounds_status_idx" ON "prediction_rounds" USING btree ("match_id","cycle_id","round_status");--> statement-breakpoint
CREATE INDEX "predictions_user_submitted_idx" ON "predictions" USING btree ("user_id","submitted_at");--> statement-breakpoint
CREATE INDEX "ai_ask_requests_match_created_idx" ON "ai_ask_requests" USING btree ("match_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_commentary_delivery_created_idx" ON "ai_commentary" USING btree ("delivery_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_feature_created_idx" ON "ai_usage_records" USING btree ("feature_type","created_at");--> statement-breakpoint
CREATE INDEX "chat_messages_match_created_idx" ON "chat_messages" USING btree ("match_id","created_at","id");--> statement-breakpoint
CREATE INDEX "chat_moderation_match_created_idx" ON "chat_moderation_records" USING btree ("match_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_moderation_user_created_idx" ON "chat_moderation_records" USING btree ("user_id","created_at");