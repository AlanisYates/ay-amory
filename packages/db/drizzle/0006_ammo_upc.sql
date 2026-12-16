ALTER TABLE "ammo_types" ADD COLUMN IF NOT EXISTS "upc" text;
ALTER TABLE "ammo_types" ADD COLUMN IF NOT EXISTS "box_size" integer;
CREATE UNIQUE INDEX IF NOT EXISTS "ammo_types_user_upc_unique" ON "ammo_types" ("user_id", "upc") WHERE "upc" IS NOT NULL;
