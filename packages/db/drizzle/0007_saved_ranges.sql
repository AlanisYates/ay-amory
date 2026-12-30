CREATE TABLE IF NOT EXISTS "ranges" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"phone" text,
	"environment" text DEFAULT 'indoor' NOT NULL,
	"is_home" boolean DEFAULT false NOT NULL,
	"rule_tags" json DEFAULT '[]'::json NOT NULL,
	"caliber_limits" text,
	"booking_url" text,
	"hours" text,
	"notes" text,
	"has_membership" boolean DEFAULT false NOT NULL,
	"membership_tier" text,
	"member_id" text,
	"barcode_value" text,
	"barcode_format" text DEFAULT 'code39' NOT NULL,
	"billing_cycle" text,
	"membership_cost_cents" integer,
	"auto_renew" boolean DEFAULT false NOT NULL,
	"renewal_date" timestamp,
	"waiver_expires_at" timestamp,
	"perks" text,
	"card_photo_document_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ranges_user_idx" ON "ranges" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE "range_day_sessions" ADD COLUMN IF NOT EXISTS "range_id" integer;
