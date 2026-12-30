import { db, runMigrations } from '@ay-armory/db'
import { sql } from 'drizzle-orm'

/**
 * Boot-time migration: versioned drizzle migrations first, then idempotent
 * healing for pre-migration databases (e.g. volumes created before the
 * staged-range-days columns existed). Each half logs and continues on error
 * so boot never crashes — the next restart retries.
 */
export async function runStartupMigrations(): Promise<void> {
  try {
    await runMigrations()
  } catch (err) {
    console.error('[migrate] versioned migrations failed (will retry on next boot):', err)
  }
  try {
    await ensureSchema()
  } catch (err) {
    console.error('[migrate] ensureSchema failed (will retry on next boot):', err)
  }
}

/**
 * Idempotent schema healing for hosts (e.g. OMV docker deploy) whose
 * postgres volume was created before the staged-range-days columns existed.
 * Local dev DBs got these via `drizzle-kit push`, but prod never ran it —
 * so POST /ammo/range-days with { staged: true } (startedAt=null, status,
 * staged_bag) 500s and GET /ammo/range-days can fail the same way.
 *
 * Safe to run on every boot: every statement is IF NOT EXISTS / guarded, and
 * the backfill only touches rows still carrying the fresh-column default.
 */
export async function ensureSchema(): Promise<void> {
  // New columns for the staged lifecycle. Existing rows (all started under the
  // old NOT NULL started_at) get the fresh default first, then backfilled below.
  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'staged'`))
  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ADD COLUMN IF NOT EXISTS staged_bag JSONB`))
  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ADD COLUMN IF NOT EXISTS range_gear JSONB`))
  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ALTER COLUMN started_at DROP NOT NULL`))

  // Backfill old rows that inherited status='staged' from the column default:
  // finished stays finished, everything else that clocked in is live.
  // Legit staged packs (started_at IS NULL, ended_at IS NULL) match neither.
  await db.execute(
    sql.raw(
      `UPDATE range_day_sessions SET status = 'ended' WHERE ended_at IS NOT NULL AND status = 'staged'`,
    ),
  )
  await db.execute(
    sql.raw(
      `UPDATE range_day_sessions SET status = 'active' WHERE ended_at IS NULL AND started_at IS NOT NULL AND status = 'staged'`,
    ),
  )

  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ALTER COLUMN status SET NOT NULL`))
  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ALTER COLUMN status SET DEFAULT 'staged'`))

  // Gun-location flow (load/shoot/return) needs this; harmless if present.
  await db.execute(sql.raw(`ALTER TABLE ammo_ledger_entries ADD COLUMN IF NOT EXISTS weapon_id INTEGER`))

  // Optional firearm brand/manufacturer on weapons (additive).
  await db.execute(sql.raw(`ALTER TABLE weapons ADD COLUMN IF NOT EXISTS brand TEXT`))

  // Tiered weapon maintenance schedules & logs (additive; legacy cleaning columns/table stay intact).
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "weapon_maintenance_schedules" (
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
    )`),
  )
  await db.execute(sql.raw(`ALTER TABLE weapon_maintenance_schedules ADD COLUMN IF NOT EXISTS baseline_rounds INTEGER`))
  await db.execute(sql.raw(`ALTER TABLE weapon_maintenance_schedules ADD COLUMN IF NOT EXISTS baseline_at TIMESTAMP`))
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "weapon_maintenance_logs" (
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
    )`),
  )

  // Weapon magazines & accessories (additive).
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "weapon_magazines" (
      "id" serial PRIMARY KEY NOT NULL,
      "weapon_id" integer NOT NULL,
      "user_id" integer NOT NULL,
      "quantity" integer DEFAULT 1 NOT NULL,
      "capacity" integer,
      "brand" text,
      "notes" text,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    )`),
  )
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "weapon_accessories" (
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
    )`),
  )
  await db.execute(sql.raw(`ALTER TABLE weapon_accessories ADD COLUMN IF NOT EXISTS mounted BOOLEAN DEFAULT true NOT NULL`))

  // Unified photos table (weapons, accessories, range days).
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "photos" (
      "id" serial PRIMARY KEY NOT NULL,
      "user_id" integer NOT NULL,
      "entity_type" text NOT NULL,
      "entity_id" integer NOT NULL,
      "storage_key" text NOT NULL,
      "thumb_key" text NOT NULL,
      "is_primary" boolean DEFAULT false NOT NULL,
      "sort_order" integer DEFAULT 0 NOT NULL,
      "caption" text,
      "mime_type" text DEFAULT 'image/webp' NOT NULL,
      "size_bytes" integer NOT NULL,
      "width" integer,
      "height" integer,
      "created_at" timestamp DEFAULT now() NOT NULL
    )`),
  )
  await db.execute(
    sql.raw(`CREATE INDEX IF NOT EXISTS "photos_user_entity_idx" ON "photos" USING btree ("user_id","entity_type","entity_id")`),
  )

  // Documents vault (original files, no lossy compression).
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "documents" (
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
    )`),
  )
  await db.execute(
    sql.raw(`CREATE INDEX IF NOT EXISTS "documents_user_entity_idx" ON "documents" USING btree ("user_id","entity_type","entity_id")`),
  )

  // Purchase/FFL + NFA columns on weapons and weapon_accessories.
  for (const table of ['weapons', 'weapon_accessories']) {
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS purchased_at TIMESTAMP`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS vendor TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS purchase_price_cents INTEGER`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ffl_name TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ffl_transfer_fee_cents INTEGER`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS order_number TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_nfa BOOLEAN DEFAULT false NOT NULL`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_status TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_type TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_form_type TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_control_number TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_submitted_at TIMESTAMP`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_approved_at TIMESTAMP`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_registration_type TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_trust_document_id INTEGER`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_engraving_text TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_barrel_length TEXT`))
    await db.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS nfa_overall_length TEXT`))
  }

  // Saved ranges & digital membership passes (Phase 2).
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS "ranges" (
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
    )`),
  )
  await db.execute(
    sql.raw(`CREATE INDEX IF NOT EXISTS "ranges_user_idx" ON "ranges" USING btree ("user_id")`),
  )
  await db.execute(sql.raw(`ALTER TABLE range_day_sessions ADD COLUMN IF NOT EXISTS range_id INTEGER`))

  // Foreign keys (kept out of the baseline migration file because the
  // migrator splits statements on semicolons; these run as single statements).
  for (const ddl of FK_CONSTRAINTS) {
    await db.execute(
      sql.raw(`DO $migrate$ BEGIN ${ddl}; EXCEPTION WHEN duplicate_object THEN NULL; END $migrate$;`),
    )
  }

  await backfillLegacyCleaningMaintenance()
}

/**
 * Idempotent backfill from legacy weapon cleaning intervals & weapon_cleanings
 * into weapon_maintenance_schedules & weapon_maintenance_logs.
 * Safe to run repeatedly on every boot.
 */
export async function backfillLegacyCleaningMaintenance(): Promise<void> {
  // 1. For any weapon with legacy cleaning intervals that has no maintenance schedules yet,
  //    create a "Cleaning" schedule copying those intervals.
  await db.execute(
    sql.raw(`
      INSERT INTO "weapon_maintenance_schedules" (
        "weapon_id", "user_id", "name", "after_firing",
        "interval_rounds", "interval_days", "instructions",
        "supersedes_schedule_ids", "sort_order", "created_at", "updated_at"
      )
      SELECT
        w.id, w.user_id, 'Cleaning', false,
        w.cleaning_interval_rounds, w.cleaning_interval_days, NULL,
        '[]'::json, 0, w.created_at, w.updated_at
      FROM "weapons" w
      WHERE (w.cleaning_interval_rounds IS NOT NULL OR w.cleaning_interval_days IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM "weapon_maintenance_schedules" s WHERE s.weapon_id = w.id
        )
    `),
  )

  // 2. For any legacy weapon_cleanings row not yet backfilled (checked via legacy_cleaning_id),
  //    insert a log with title='Cleaning', linking schedule_id and satisfied_schedule_ids to
  //    that weapon's "Cleaning" schedule if one exists.
  await db.execute(
    sql.raw(`
      INSERT INTO "weapon_maintenance_logs" (
        "weapon_id", "user_id", "schedule_id", "title",
        "satisfied_schedule_ids", "performed_at", "round_count_at_maintenance",
        "note", "legacy_cleaning_id", "created_at"
      )
      SELECT
        c.weapon_id,
        c.user_id,
        sched.id,
        'Cleaning',
        CASE WHEN sched.id IS NOT NULL THEN json_build_array(sched.id) ELSE '[]'::json END,
        c.cleaned_at,
        c.round_count_at_cleaning,
        c.note,
        c.id,
        c.created_at
      FROM "weapon_cleanings" c
      LEFT JOIN LATERAL (
        SELECT s.id
        FROM "weapon_maintenance_schedules" s
        WHERE s.weapon_id = c.weapon_id AND s.name = 'Cleaning'
        ORDER BY s.id ASC
        LIMIT 1
      ) sched ON TRUE
      WHERE NOT EXISTS (
        SELECT 1 FROM "weapon_maintenance_logs" l WHERE l.legacy_cleaning_id = c.id
      )
    `),
  )
}

const FK_CONSTRAINTS = [
  `ALTER TABLE "ammo_ledger_entries" ADD CONSTRAINT "ammo_ledger_entries_transaction_id_ammo_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."ammo_transactions"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "ammo_ledger_entries" ADD CONSTRAINT "ammo_ledger_entries_ammo_type_id_ammo_types_id_fk" FOREIGN KEY ("ammo_type_id") REFERENCES "public"."ammo_types"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "ammo_ledger_entries" ADD CONSTRAINT "ammo_ledger_entries_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "ammo_transactions" ADD CONSTRAINT "ammo_transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "ammo_transactions" ADD CONSTRAINT "ammo_transactions_range_day_session_id_range_day_sessions_id_fk" FOREIGN KEY ("range_day_session_id") REFERENCES "public"."range_day_sessions"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "ammo_types" ADD CONSTRAINT "ammo_types_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_sessions" ADD CONSTRAINT "range_day_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_strings" ADD CONSTRAINT "range_day_strings_session_id_range_day_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."range_day_sessions"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_strings" ADD CONSTRAINT "range_day_strings_transaction_id_ammo_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."ammo_transactions"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_strings" ADD CONSTRAINT "range_day_strings_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_strings" ADD CONSTRAINT "range_day_strings_ammo_type_id_ammo_types_id_fk" FOREIGN KEY ("ammo_type_id") REFERENCES "public"."ammo_types"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_weapons" ADD CONSTRAINT "range_day_weapons_session_id_range_day_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."range_day_sessions"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "range_day_weapons" ADD CONSTRAINT "range_day_weapons_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "weapon_cleanings" ADD CONSTRAINT "weapon_cleanings_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "weapon_cleanings" ADD CONSTRAINT "weapon_cleanings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "weapon_maintenance_schedules" ADD CONSTRAINT "weapon_maintenance_schedules_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "weapon_maintenance_schedules" ADD CONSTRAINT "weapon_maintenance_schedules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "weapon_maintenance_logs" ADD CONSTRAINT "weapon_maintenance_logs_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "weapon_maintenance_logs" ADD CONSTRAINT "weapon_maintenance_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "weapon_maintenance_logs" ADD CONSTRAINT "weapon_maintenance_logs_schedule_id_weapon_maintenance_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."weapon_maintenance_schedules"("id") ON DELETE set null ON UPDATE no action`,
  `ALTER TABLE "weapon_magazines" ADD CONSTRAINT "weapon_magazines_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "weapon_magazines" ADD CONSTRAINT "weapon_magazines_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "weapon_accessories" ADD CONSTRAINT "weapon_accessories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "weapon_accessories" ADD CONSTRAINT "weapon_accessories_weapon_id_weapons_id_fk" FOREIGN KEY ("weapon_id") REFERENCES "public"."weapons"("id") ON DELETE set null ON UPDATE no action`,
  `ALTER TABLE "weapons" ADD CONSTRAINT "weapons_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action`,
  `ALTER TABLE "photos" ADD CONSTRAINT "photos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "weapons" ADD CONSTRAINT "weapons_nfa_trust_document_id_documents_id_fk" FOREIGN KEY ("nfa_trust_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action`,
  `ALTER TABLE "weapon_accessories" ADD CONSTRAINT "weapon_accessories_nfa_trust_document_id_documents_id_fk" FOREIGN KEY ("nfa_trust_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action`,
  `ALTER TABLE "ranges" ADD CONSTRAINT "ranges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action`,
  `ALTER TABLE "ranges" ADD CONSTRAINT "ranges_card_photo_document_id_documents_id_fk" FOREIGN KEY ("card_photo_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action`,
  `ALTER TABLE "range_day_sessions" ADD CONSTRAINT "range_day_sessions_range_id_ranges_id_fk" FOREIGN KEY ("range_id") REFERENCES "public"."ranges"("id") ON DELETE set null ON UPDATE no action`,
]
