CREATE TABLE IF NOT EXISTS "documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" integer NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"original_filename" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"document_date" timestamp,
	"expires_at" timestamp,
	"show_in_range_wallet" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "documents_user_entity_idx" ON "documents" USING btree ("user_id","entity_type","entity_id");
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "purchased_at" timestamp;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "vendor" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "purchase_price_cents" integer;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "ffl_name" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "ffl_transfer_fee_cents" integer;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "order_number" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "is_nfa" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_status" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_type" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_form_type" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_control_number" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_submitted_at" timestamp;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_approved_at" timestamp;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_registration_type" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_trust_document_id" integer;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_engraving_text" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_barrel_length" text;
--> statement-breakpoint
ALTER TABLE "weapons" ADD COLUMN IF NOT EXISTS "nfa_overall_length" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "purchased_at" timestamp;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "vendor" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "purchase_price_cents" integer;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "ffl_name" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "ffl_transfer_fee_cents" integer;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "order_number" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "is_nfa" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_status" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_type" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_form_type" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_control_number" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_submitted_at" timestamp;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_approved_at" timestamp;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_registration_type" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_trust_document_id" integer;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_engraving_text" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_barrel_length" text;
--> statement-breakpoint
ALTER TABLE "weapon_accessories" ADD COLUMN IF NOT EXISTS "nfa_overall_length" text;
