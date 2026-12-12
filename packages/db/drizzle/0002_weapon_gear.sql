CREATE TABLE IF NOT EXISTS "weapon_magazines" (
	"id" serial PRIMARY KEY NOT NULL,
	"weapon_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"capacity" integer,
	"brand" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "weapon_accessories" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"weapon_id" integer,
	"mounted" boolean DEFAULT true NOT NULL,
	"category" text NOT NULL,
	"name" text NOT NULL,
	"brand" text,
	"serial_number" text,
	"battery_type" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
