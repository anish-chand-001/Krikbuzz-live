CREATE TABLE "commentary_lifecycle_cursor" (
	"id" varchar(32) PRIMARY KEY DEFAULT 'global' NOT NULL,
	"scanned_through" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
INSERT INTO "commentary_lifecycle_cursor" ("id", "scanned_through") VALUES ('global', now()) ON CONFLICT ("id") DO NOTHING;
