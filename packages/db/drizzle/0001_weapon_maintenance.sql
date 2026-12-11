CREATE TABLE IF NOT EXISTS "weapon_maintenance_schedules" (
	"id" serial PRIMARY KEY NOT NULL,
	"weapon_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"after_firing" boolean DEFAULT false NOT NULL,
	"interval_rounds" integer,
	"interval_days" integer,
	"instructions" text,
	"baseline_rounds" integer,
	"baseline_at" timestamp,
	"supersedes_schedule_ids" json DEFAULT '[]'::json NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "weapon_maintenance_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"weapon_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"schedule_id" integer,
	"title" text NOT NULL,
	"satisfied_schedule_ids" json DEFAULT '[]'::json NOT NULL,
	"performed_at" timestamp NOT NULL,
	"round_count_at_maintenance" integer NOT NULL,
	"note" text,
	"legacy_cleaning_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
