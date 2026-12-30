import { pgTable, text, serial, timestamp, integer, boolean, json, index } from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  password: text('password').notNull(),
  firstName: text('first_name'),
  lastName: text('last_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const ammoTypes = pgTable('ammo_types', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  caliber: text('caliber').notNull(),
  grain: integer('grain'),
  brand: text('brand'),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export type RangeDayGearPlan = {
  magazines: {
    weaponId: number
    magazineId: number
    label: string       // snapshot e.g. "17rd OEM"
    quantity: number    // how many bringing
    packed: boolean
  }[]
  accessories: {
    weaponId: number | null
    accessoryId: number
    name: string        // snapshot e.g. "Safariland 6390RDS"
    category: string
    mounted: boolean
    packed: boolean
  }[]
  essentials: {
    id: string          // stable key e.g. "eyes", "ears", or custom slug
    label: string       // e.g. "Eye protection", "Ear protection", "Targets"
    packed: boolean
  }[]
  packedWeaponIds?: number[]
  packedAmmoIds?: number[]
}

export const rangeDaySessions = pgTable('range_day_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  rangeId: integer('range_id').references(() => ranges.id, { onDelete: 'set null' }),
  note: text('note'),
  // 'staged' = packed at home, clock not running; 'active' = live; 'ended' = done.
  status: text('status').default('staged').notNull(),
  // Null until the range day is actually started (see POST .../start).
  startedAt: timestamp('started_at'),
  endedAt: timestamp('ended_at'),
  // Ammo pack list while staged (cleared on start; live bag comes from entries).
  stagedBag: json('staged_bag').$type<{ ammoTypeId: number; quantity: number }[]>(),
  // Gear, magazines, accessories, essentials & packing checklist state (preserved across start).
  rangeGear: json('range_gear').$type<RangeDayGearPlan | null>(),
})

export const ammoTransactions = pgTable('ammo_transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  type: text('type').notNull(), // acquisition | expenditure | transfer | adjustment | range_day_start | range_day_end
  note: text('note'),
  rangeDaySessionId: integer('range_day_session_id').references(() => rangeDaySessions.id),
  occurredAt: timestamp('occurred_at').notNull(),
  price: integer('price'),
  vendor: text('vendor'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const ammoLedgerEntries = pgTable('ammo_ledger_entries', {
  id: serial('id').primaryKey(),
  transactionId: integer('transaction_id').notNull().references(() => ammoTransactions.id),
  ammoTypeId: integer('ammo_type_id').notNull().references(() => ammoTypes.id),
  weaponId: integer('weapon_id').references(() => weapons.id),
  quantity: integer('quantity').notNull(),
  location: text('location').notNull(), // storage | bag | equity | gun
  isBalancing: boolean('is_balancing').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const rangeDayWeapons = pgTable('range_day_weapons', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id').notNull().references(() => rangeDaySessions.id),
  weaponId: integer('weapon_id').notNull().references(() => weapons.id),
})

export const rangeDayStrings = pgTable('range_day_strings', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id').notNull().references(() => rangeDaySessions.id),
  transactionId: integer('transaction_id').notNull().references(() => ammoTransactions.id),
  weaponId: integer('weapon_id').notNull().references(() => weapons.id),
  ammoTypeId: integer('ammo_type_id').notNull().references(() => ammoTypes.id),
  rounds: integer('rounds').notNull(),
  occurredAt: timestamp('occurred_at').defaultNow().notNull(),
  note: text('note'),
})

export type DocumentEntityType = 'weapon' | 'accessory' | 'user' | 'range'
export type DocumentCategory =
  | 'tax_stamp'
  | 'receipt'
  | 'ffl_transfer'
  | 'trust'
  | 'transport_5320'
  | 'permit'
  | 'eft_fingerprints'
  | 'passport_photo'
  | 'membership_card'
  | 'warranty'
  | 'manual'
  | 'other'

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(), // 'weapon' | 'accessory' | 'user'
  entityId: integer('entity_id').notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  originalFilename: text('original_filename').notNull(),
  storageKey: text('storage_key').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  documentDate: timestamp('document_date'),
  expiresAt: timestamp('expires_at'),
  showInRangeWallet: boolean('show_in_range_wallet').default(false).notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('documents_user_entity_idx').on(table.userId, table.entityType, table.entityId),
])

export const weapons = pgTable('weapons', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  brand: text('brand'),
  caliber: text('caliber').notNull(),
  type: text('type').notNull(), // handgun | rifle | shotgun
  serialNumber: text('serial_number'),
  notes: text('notes'),
  cleaningIntervalRounds: integer('cleaning_interval_rounds'),
  cleaningIntervalDays: integer('cleaning_interval_days'),
  initialRounds: integer('initial_rounds').default(0).notNull(),
  // Purchase / FFL
  purchasedAt: timestamp('purchased_at'),
  vendor: text('vendor'),
  purchasePriceCents: integer('purchase_price_cents'),
  fflName: text('ffl_name'),
  fflTransferFeeCents: integer('ffl_transfer_fee_cents'),
  orderNumber: text('order_number'),
  // NFA
  isNfa: boolean('is_nfa').default(false).notNull(),
  nfaStatus: text('nfa_status'), // pending | approved
  nfaType: text('nfa_type'), // sbr | suppressor | sbs | aow | dd | mg
  nfaFormType: text('nfa_form_type'), // form_1 | form_4 | form_5
  nfaControlNumber: text('nfa_control_number'),
  nfaSubmittedAt: timestamp('nfa_submitted_at'),
  nfaApprovedAt: timestamp('nfa_approved_at'),
  nfaRegistrationType: text('nfa_registration_type'), // individual | trust
  nfaTrustDocumentId: integer('nfa_trust_document_id').references(() => documents.id, { onDelete: 'set null' }),
  nfaEngravingText: text('nfa_engraving_text'),
  nfaBarrelLength: text('nfa_barrel_length'),
  nfaOverallLength: text('nfa_overall_length'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const weaponCleanings = pgTable('weapon_cleanings', {
  id: serial('id').primaryKey(),
  weaponId: integer('weapon_id').notNull().references(() => weapons.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id),
  cleanedAt: timestamp('cleaned_at').notNull(),
  roundCountAtCleaning: integer('round_count_at_cleaning').notNull(),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const weaponMaintenanceSchedules = pgTable('weapon_maintenance_schedules', {
  id: serial('id').primaryKey(),
  weaponId: integer('weapon_id').notNull().references(() => weapons.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  afterFiring: boolean('after_firing').default(false).notNull(),
  intervalRounds: integer('interval_rounds'),
  intervalDays: integer('interval_days'),
  instructions: text('instructions'),
  baselineRounds: integer('baseline_rounds'),
  baselineAt: timestamp('baseline_at'),
  supersedesScheduleIds: json('supersedes_schedule_ids').$type<number[]>().default([]).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const weaponMaintenanceLogs = pgTable('weapon_maintenance_logs', {
  id: serial('id').primaryKey(),
  weaponId: integer('weapon_id').notNull().references(() => weapons.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id),
  scheduleId: integer('schedule_id').references(() => weaponMaintenanceSchedules.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  satisfiedScheduleIds: json('satisfied_schedule_ids').$type<number[]>().default([]).notNull(),
  performedAt: timestamp('performed_at').notNull(),
  roundCountAtMaintenance: integer('round_count_at_maintenance').notNull(),
  note: text('note'),
  legacyCleaningId: integer('legacy_cleaning_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const weaponMagazines = pgTable('weapon_magazines', {
  id: serial('id').primaryKey(),
  weaponId: integer('weapon_id').notNull().references(() => weapons.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id),
  quantity: integer('quantity').default(1).notNull(),
  capacity: integer('capacity'),
  brand: text('brand'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const weaponAccessories = pgTable('weapon_accessories', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  weaponId: integer('weapon_id').references(() => weapons.id, { onDelete: 'set null' }),
  mounted: boolean('mounted').default(true).notNull(),
  category: text('category').notNull(), // optic | holster | light | sling | suppressor | part | other
  name: text('name').notNull(),
  brand: text('brand'),
  serialNumber: text('serial_number'),
  batteryType: text('battery_type'),
  notes: text('notes'),
  // Purchase / FFL
  purchasedAt: timestamp('purchased_at'),
  vendor: text('vendor'),
  purchasePriceCents: integer('purchase_price_cents'),
  fflName: text('ffl_name'),
  fflTransferFeeCents: integer('ffl_transfer_fee_cents'),
  orderNumber: text('order_number'),
  // NFA
  isNfa: boolean('is_nfa').default(false).notNull(),
  nfaStatus: text('nfa_status'), // pending | approved
  nfaType: text('nfa_type'), // sbr | suppressor | sbs | aow | dd | mg
  nfaFormType: text('nfa_form_type'), // form_1 | form_4 | form_5
  nfaControlNumber: text('nfa_control_number'),
  nfaSubmittedAt: timestamp('nfa_submitted_at'),
  nfaApprovedAt: timestamp('nfa_approved_at'),
  nfaRegistrationType: text('nfa_registration_type'), // individual | trust
  nfaTrustDocumentId: integer('nfa_trust_document_id').references(() => documents.id, { onDelete: 'set null' }),
  nfaEngravingText: text('nfa_engraving_text'),
  nfaBarrelLength: text('nfa_barrel_length'),
  nfaOverallLength: text('nfa_overall_length'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export type RangeEnvironment = 'indoor' | 'outdoor' | 'both'
export type RangeBarcodeFormat = 'code39' | 'code128' | 'qr'
export type RangeBillingCycle = 'monthly' | '6_month' | 'annual' | 'lifetime'

export const ranges = pgTable('ranges', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  address: text('address'),
  phone: text('phone'),
  environment: text('environment').default('indoor').notNull(), // 'indoor' | 'outdoor' | 'both'
  isHome: boolean('is_home').default(false).notNull(),
  ruleTags: json('rule_tags').$type<string[]>().default([]).notNull(),
  caliberLimits: text('caliber_limits'),
  bookingUrl: text('booking_url'),
  hours: text('hours'),
  notes: text('notes'),
  // Membership & digital pass
  hasMembership: boolean('has_membership').default(false).notNull(),
  membershipTier: text('membership_tier'),
  memberId: text('member_id'),
  barcodeValue: text('barcode_value'),
  barcodeFormat: text('barcode_format').default('code39').notNull(), // 'code39' | 'code128' | 'qr'
  billingCycle: text('billing_cycle'), // 'monthly' | '6_month' | 'annual' | 'lifetime'
  membershipCostCents: integer('membership_cost_cents'),
  autoRenew: boolean('auto_renew').default(false).notNull(),
  renewalDate: timestamp('renewal_date'),
  waiverExpiresAt: timestamp('waiver_expires_at'),
  perks: text('perks'),
  cardPhotoDocumentId: integer('card_photo_document_id').references(() => documents.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('ranges_user_idx').on(table.userId),
])

export type PhotoEntityType = 'weapon' | 'accessory' | 'range_day'

export const photos = pgTable('photos', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(), // 'weapon' | 'accessory' | 'range_day'
  entityId: integer('entity_id').notNull(),
  storageKey: text('storage_key').notNull(),
  thumbKey: text('thumb_key').notNull(),
  isPrimary: boolean('is_primary').default(false).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  caption: text('caption'),
  mimeType: text('mime_type').default('image/webp').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  width: integer('width'),
  height: integer('height'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('photos_user_entity_idx').on(table.userId, table.entityType, table.entityId),
])
