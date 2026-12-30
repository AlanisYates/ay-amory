import {
  db,
  ranges,
  documents,
  type RangeEnvironment,
  type RangeBarcodeFormat,
  type RangeBillingCycle,
} from '@ay-armory/db'
import { and, asc, desc, eq, ne } from 'drizzle-orm'
import { documentsRepository } from './documents-repository'

export type RangeRow = typeof ranges.$inferSelect

export const VALID_RANGE_ENVIRONMENTS = new Set<RangeEnvironment>(['indoor', 'outdoor', 'both'])
export const VALID_RANGE_BARCODE_FORMATS = new Set<RangeBarcodeFormat>(['code39', 'code128', 'qr'])
export const VALID_RANGE_BILLING_CYCLES = new Set<RangeBillingCycle>(['monthly', '6_month', 'annual', 'lifetime'])

export function isRangeEnvironment(v: unknown): v is RangeEnvironment {
  return typeof v === 'string' && VALID_RANGE_ENVIRONMENTS.has(v as RangeEnvironment)
}

export function isRangeBarcodeFormat(v: unknown): v is RangeBarcodeFormat {
  return typeof v === 'string' && VALID_RANGE_BARCODE_FORMATS.has(v as RangeBarcodeFormat)
}

export function isRangeBillingCycle(v: unknown): v is RangeBillingCycle {
  return typeof v === 'string' && VALID_RANGE_BILLING_CYCLES.has(v as RangeBillingCycle)
}

export type CreateRangeInput = {
  userId: number
  name: string
  address?: string | null
  phone?: string | null
  environment?: RangeEnvironment
  isHome?: boolean
  ruleTags?: string[]
  caliberLimits?: string | null
  bookingUrl?: string | null
  hours?: string | null
  notes?: string | null
  hasMembership?: boolean
  membershipTier?: string | null
  memberId?: string | null
  barcodeValue?: string | null
  barcodeFormat?: RangeBarcodeFormat
  billingCycle?: RangeBillingCycle | null
  membershipCostCents?: number | null
  autoRenew?: boolean
  renewalDate?: Date | null
  waiverExpiresAt?: Date | null
  perks?: string | null
  cardPhotoDocumentId?: number | null
}

export type UpdateRangeInput = Partial<Omit<CreateRangeInput, 'userId'>>

export const rangesRepository = {
  async listRanges(userId: number): Promise<RangeRow[]> {
    return db
      .select()
      .from(ranges)
      .where(eq(ranges.userId, userId))
      .orderBy(desc(ranges.isHome), asc(ranges.name), asc(ranges.id))
  },

  async getRange(id: number, userId: number): Promise<RangeRow | null> {
    const [row] = await db
      .select()
      .from(ranges)
      .where(and(eq(ranges.id, id), eq(ranges.userId, userId)))
    return row ?? null
  },

  async verifyDocumentOwnership(userId: number, documentId: number): Promise<boolean> {
    const [row] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    return Boolean(row)
  },

  async createRange(input: CreateRangeInput): Promise<RangeRow> {
    const now = new Date()
    if (input.isHome) {
      await db
        .update(ranges)
        .set({ isHome: false, updatedAt: now })
        .where(and(eq(ranges.userId, input.userId), eq(ranges.isHome, true)))
    }

    const [created] = await db
      .insert(ranges)
      .values({
        userId: input.userId,
        name: input.name,
        address: input.address ?? null,
        phone: input.phone ?? null,
        environment: input.environment ?? 'indoor',
        isHome: input.isHome ?? false,
        ruleTags: input.ruleTags ?? [],
        caliberLimits: input.caliberLimits ?? null,
        bookingUrl: input.bookingUrl ?? null,
        hours: input.hours ?? null,
        notes: input.notes ?? null,
        hasMembership: input.hasMembership ?? false,
        membershipTier: input.membershipTier ?? null,
        memberId: input.memberId ?? null,
        barcodeValue: input.barcodeValue ?? null,
        barcodeFormat: input.barcodeFormat ?? 'code39',
        billingCycle: input.billingCycle ?? null,
        membershipCostCents: input.membershipCostCents ?? null,
        autoRenew: input.autoRenew ?? false,
        renewalDate: input.renewalDate ?? null,
        waiverExpiresAt: input.waiverExpiresAt ?? null,
        perks: input.perks ?? null,
        cardPhotoDocumentId: input.cardPhotoDocumentId ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()

    return created
  },

  async updateRange(id: number, userId: number, patch: UpdateRangeInput): Promise<RangeRow | null> {
    const existing = await this.getRange(id, userId)
    if (!existing) return null

    const now = new Date()
    if (patch.isHome === true) {
      await db
        .update(ranges)
        .set({ isHome: false, updatedAt: now })
        .where(and(eq(ranges.userId, userId), eq(ranges.isHome, true), ne(ranges.id, id)))
    }

    const updates: Partial<typeof ranges.$inferInsert> = { updatedAt: now }
    if (patch.name !== undefined) updates.name = patch.name
    if (patch.address !== undefined) updates.address = patch.address
    if (patch.phone !== undefined) updates.phone = patch.phone
    if (patch.environment !== undefined) updates.environment = patch.environment
    if (patch.isHome !== undefined) updates.isHome = patch.isHome
    if (patch.ruleTags !== undefined) updates.ruleTags = patch.ruleTags
    if (patch.caliberLimits !== undefined) updates.caliberLimits = patch.caliberLimits
    if (patch.bookingUrl !== undefined) updates.bookingUrl = patch.bookingUrl
    if (patch.hours !== undefined) updates.hours = patch.hours
    if (patch.notes !== undefined) updates.notes = patch.notes
    if (patch.hasMembership !== undefined) updates.hasMembership = patch.hasMembership
    if (patch.membershipTier !== undefined) updates.membershipTier = patch.membershipTier
    if (patch.memberId !== undefined) updates.memberId = patch.memberId
    if (patch.barcodeValue !== undefined) updates.barcodeValue = patch.barcodeValue
    if (patch.barcodeFormat !== undefined) updates.barcodeFormat = patch.barcodeFormat
    if (patch.billingCycle !== undefined) updates.billingCycle = patch.billingCycle
    if (patch.membershipCostCents !== undefined) updates.membershipCostCents = patch.membershipCostCents
    if (patch.autoRenew !== undefined) updates.autoRenew = patch.autoRenew
    if (patch.renewalDate !== undefined) updates.renewalDate = patch.renewalDate
    if (patch.waiverExpiresAt !== undefined) updates.waiverExpiresAt = patch.waiverExpiresAt
    if (patch.perks !== undefined) updates.perks = patch.perks
    if (patch.cardPhotoDocumentId !== undefined) updates.cardPhotoDocumentId = patch.cardPhotoDocumentId

    const [updated] = await db
      .update(ranges)
      .set(updates)
      .where(and(eq(ranges.id, id), eq(ranges.userId, userId)))
      .returning()

    return updated ?? null
  },

  async deleteRange(id: number, userId: number): Promise<boolean> {
    const existing = await this.getRange(id, userId)
    if (!existing) return false

    await documentsRepository.deleteDocumentsForEntity(userId, 'range', id)
    await db.delete(ranges).where(and(eq(ranges.id, id), eq(ranges.userId, userId)))
    return true
  },
}
