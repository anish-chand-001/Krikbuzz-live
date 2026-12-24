-- 0001_lock_public_api_access.sql
-- Additive security hardening migration for Krikbuzz Live (Supabase PostgreSQL).
-- Purpose:
--   1. Enable deny-by-default Row Level Security (RLS) on all 30 application tables
--      with zero permissive policies for anon/authenticated.
--   2. Revoke all direct table privileges from PUBLIC, anon, and authenticated so
--      PostgREST / Data API clients cannot access application data directly.
--   3. Prevent future tables created by `postgres` in schema `public` from
--      auto-granting privileges to anon/authenticated.
-- Security boundary:
--   All Krikbuzz Live access goes through trusted server-side Next.js APIs and
--   EC2 workers connecting as the database owner role (`postgres`, rolbypassrls=true).
--   No Supabase-managed schemas (auth, storage, realtime, vault, etc.) are modified.

ALTER TABLE "public"."admin_audit_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."ai_ask_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."ai_commentary" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."ai_usage_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."chat_messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."chat_moderation_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."data_correction_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."deliveries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."delivery_wickets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."innings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_cycles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_leaderboard_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_squads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_teams" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."match_tosses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."matches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."outbox_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."players" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."points_ledger" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."prediction_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."prediction_rounds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."predictions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."simulator_states" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."teams" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."user_roles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."venues" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."work_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE
  "public"."admin_audit_logs",
  "public"."ai_ask_requests",
  "public"."ai_commentary",
  "public"."ai_usage_records",
  "public"."chat_messages",
  "public"."chat_moderation_records",
  "public"."data_correction_logs",
  "public"."deliveries",
  "public"."delivery_wickets",
  "public"."innings",
  "public"."match_cycles",
  "public"."match_events",
  "public"."match_leaderboard_entries",
  "public"."match_results",
  "public"."match_squads",
  "public"."match_teams",
  "public"."match_tosses",
  "public"."matches",
  "public"."outbox_events",
  "public"."players",
  "public"."points_ledger",
  "public"."prediction_results",
  "public"."prediction_rounds",
  "public"."predictions",
  "public"."simulator_states",
  "public"."teams",
  "public"."user_roles",
  "public"."users",
  "public"."venues",
  "public"."work_items"
FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
