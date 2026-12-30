import {
  db,
  documents,
  weapons,
  weaponAccessories,
  ranges,
  type DocumentEntityType,
  type DocumentCategory,
} from '@ay-armory/db'
import { and, asc, desc, eq } from 'drizzle-orm'
import { getDocumentStorage } from './document-storage'

export type DocumentRow = typeof documents.$inferSelect

export const VALID_DOCUMENT_ENTITY_TYPES = new Set<DocumentEntityType>(['weapon', 'accessory', 'user', 'range'])
export const VALID_DOCUMENT_CATEGORIES = new Set<DocumentCategory>([
  'tax_stamp',
  'receipt',
  'ffl_transfer',
  'trust',
  'transport_5320',
  'permit',
  'eft_fingerprints',
  'passport_photo',
  'membership_card',
  'warranty',
  'manual',
  'other',
])

export function isDocumentEntityType(v: unknown): v is DocumentEntityType {
  return typeof v === 'string' && VALID_DOCUMENT_ENTITY_TYPES.has(v as DocumentEntityType)
}

export function isDocumentCategory(v: unknown): v is DocumentCategory {
  return typeof v === 'string' && VALID_DOCUMENT_CATEGORIES.has(v as DocumentCategory)
}

export type CreateDocumentInput = {
  userId: number
  entityType: DocumentEntityType
  entityId: number
  category: DocumentCategory
  title: string
  originalFilename: string
  storageKey: string
  mimeType: string
  sizeBytes: number
  sha256: string
  documentDate?: Date | null
  expiresAt?: Date | null
  showInRangeWallet?: boolean
  notes?: string | null
}

export type UpdateDocumentInput = {
  title?: string
  category?: DocumentCategory
  documentDate?: Date | null
  expiresAt?: Date | null
  showInRangeWallet?: boolean
  notes?: string | null
}

async function cleanupStorageKeys(rows: Pick<DocumentRow, 'storageKey'>[]): Promise<void> {
  const storage = getDocumentStorage()
  for (const row of rows) {
    await storage.delete(row.storageKey).catch((err) => {
      console.error('[documents] failed to delete storageKey:', row.storageKey, err)
    })
  }
}

export const documentsRepository = {
  async verifyEntityOwnership(userId: number, entityType: DocumentEntityType, entityId: number): Promise<boolean> {
    if (entityType === 'user') return entityId === userId
    if (entityType === 'weapon') {
      const [row] = await db
        .select({ id: weapons.id })
        .from(weapons)
        .where(and(eq(weapons.id, entityId), eq(weapons.userId, userId)))
      return Boolean(row)
    }
    if (entityType === 'accessory') {
      const [row] = await db
        .select({ id: weaponAccessories.id })
        .from(weaponAccessories)
        .where(and(eq(weaponAccessories.id, entityId), eq(weaponAccessories.userId, userId)))
      return Boolean(row)
    }
    if (entityType === 'range') {
      const [row] = await db
        .select({ id: ranges.id })
        .from(ranges)
        .where(and(eq(ranges.id, entityId), eq(ranges.userId, userId)))
      return Boolean(row)
    }
    return false
  },

  async listDocuments(userId: number, entityType: DocumentEntityType, entityId: number): Promise<DocumentRow[]> {
    return db
      .select()
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.entityType, entityType), eq(documents.entityId, entityId)))
      .orderBy(desc(documents.createdAt), desc(documents.id))
  },

  async listDocumentsForUser(userId: number): Promise<DocumentRow[]> {
    return db
      .select()
      .from(documents)
      .where(eq(documents.userId, userId))
      .orderBy(asc(documents.entityType), asc(documents.entityId), desc(documents.createdAt), desc(documents.id))
  },

  async getDocument(id: number, userId: number): Promise<DocumentRow | null> {
    const [row] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    return row ?? null
  },

  async createDocument(input: CreateDocumentInput): Promise<DocumentRow> {
    const now = new Date()
    const [created] = await db
      .insert(documents)
      .values({
        userId: input.userId,
        entityType: input.entityType,
        entityId: input.entityId,
        category: input.category,
        title: input.title,
        originalFilename: input.originalFilename,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
        documentDate: input.documentDate ?? null,
        expiresAt: input.expiresAt ?? null,
        showInRangeWallet: input.showInRangeWallet ?? false,
        notes: input.notes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    return created
  },

  async updateDocument(id: number, userId: number, patch: UpdateDocumentInput): Promise<DocumentRow | null> {
    const existing = await this.getDocument(id, userId)
    if (!existing) return null

    const updates: Partial<typeof documents.$inferInsert> = { updatedAt: new Date() }
    if (patch.title !== undefined) updates.title = patch.title
    if (patch.category !== undefined) updates.category = patch.category
    if (patch.documentDate !== undefined) updates.documentDate = patch.documentDate
    if (patch.expiresAt !== undefined) updates.expiresAt = patch.expiresAt
    if (patch.showInRangeWallet !== undefined) updates.showInRangeWallet = patch.showInRangeWallet
    if (patch.notes !== undefined) updates.notes = patch.notes

    const [updated] = await db
      .update(documents)
      .set(updates)
      .where(and(eq(documents.id, id), eq(documents.userId, userId)))
      .returning()

    return updated ?? null
  },

  async deleteDocument(id: number, userId: number): Promise<boolean> {
    const existing = await this.getDocument(id, userId)
    if (!existing) return false

    await db.delete(documents).where(and(eq(documents.id, id), eq(documents.userId, userId)))
    await cleanupStorageKeys([existing])
    return true
  },

  async deleteDocumentsForEntity(userId: number, entityType: DocumentEntityType, entityId: number): Promise<void> {
    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.entityType, entityType), eq(documents.entityId, entityId)))
    if (rows.length === 0) return

    await db
      .delete(documents)
      .where(and(eq(documents.userId, userId), eq(documents.entityType, entityType), eq(documents.entityId, entityId)))

    await cleanupStorageKeys(rows)
  },

  async deleteAllDocumentsForUser(userId: number): Promise<void> {
    const rows = await db.select().from(documents).where(eq(documents.userId, userId))
    if (rows.length === 0) return

    await db.delete(documents).where(eq(documents.userId, userId))
    await cleanupStorageKeys(rows)
  },
}
