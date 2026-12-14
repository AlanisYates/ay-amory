import {
  db,
  photos,
  weapons,
  weaponAccessories,
  rangeDaySessions,
  type PhotoEntityType,
} from '@ay-armory/db'
import { and, asc, desc, eq } from 'drizzle-orm'
import { getPhotoStorage } from './photo-storage'

export type PhotoRow = typeof photos.$inferSelect

export const VALID_PHOTO_ENTITY_TYPES = new Set<PhotoEntityType>(['weapon', 'accessory', 'range_day'])

export function isPhotoEntityType(v: unknown): v is PhotoEntityType {
  return typeof v === 'string' && VALID_PHOTO_ENTITY_TYPES.has(v as PhotoEntityType)
}

export type CreatePhotoInput = {
  userId: number
  entityType: PhotoEntityType
  entityId: number
  storageKey: string
  thumbKey: string
  isPrimary?: boolean
  sortOrder?: number
  caption?: string | null
  mimeType?: string
  sizeBytes: number
  width?: number | null
  height?: number | null
  createdAt?: Date
}

export type PrimaryPhotoSummary = Record<number, { photoId: number; count: number }>

async function cleanupStorageKeys(rows: Pick<PhotoRow, 'storageKey' | 'thumbKey'>[]): Promise<void> {
  const storage = getPhotoStorage()
  for (const row of rows) {
    await Promise.all([
      storage.delete(row.storageKey).catch((err) => {
        console.error('[photos] failed to delete storageKey:', row.storageKey, err)
      }),
      storage.delete(row.thumbKey).catch((err) => {
        console.error('[photos] failed to delete thumbKey:', row.thumbKey, err)
      }),
    ])
  }
}

export const photosRepository = {
  async verifyEntityOwnership(userId: number, entityType: PhotoEntityType, entityId: number): Promise<boolean> {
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
    if (entityType === 'range_day') {
      const [row] = await db
        .select({ id: rangeDaySessions.id })
        .from(rangeDaySessions)
        .where(and(eq(rangeDaySessions.id, entityId), eq(rangeDaySessions.userId, userId)))
      return Boolean(row)
    }
    return false
  },

  async listPhotos(userId: number, entityType: PhotoEntityType, entityId: number): Promise<PhotoRow[]> {
    return db
      .select()
      .from(photos)
      .where(and(eq(photos.userId, userId), eq(photos.entityType, entityType), eq(photos.entityId, entityId)))
      .orderBy(desc(photos.isPrimary), asc(photos.sortOrder), asc(photos.createdAt), asc(photos.id))
  },

  async listPhotosForUser(userId: number): Promise<PhotoRow[]> {
    return db
      .select()
      .from(photos)
      .where(eq(photos.userId, userId))
      .orderBy(asc(photos.entityType), asc(photos.entityId), desc(photos.isPrimary), asc(photos.sortOrder), asc(photos.id))
  },

  async getPrimariesByEntityType(userId: number, entityType: PhotoEntityType): Promise<PrimaryPhotoSummary> {
    const rows = await db
      .select()
      .from(photos)
      .where(and(eq(photos.userId, userId), eq(photos.entityType, entityType)))
      .orderBy(desc(photos.isPrimary), asc(photos.sortOrder), asc(photos.createdAt), asc(photos.id))

    const summary: PrimaryPhotoSummary = {}
    for (const row of rows) {
      if (!summary[row.entityId]) {
        summary[row.entityId] = { photoId: row.id, count: 1 }
      } else {
        summary[row.entityId].count += 1
      }
    }
    return summary
  },

  async getPhoto(id: number, userId: number): Promise<PhotoRow | null> {
    const [row] = await db
      .select()
      .from(photos)
      .where(and(eq(photos.id, id), eq(photos.userId, userId)))
    return row ?? null
  },

  async createPhoto(input: CreatePhotoInput): Promise<PhotoRow> {
    const existing = await this.listPhotos(input.userId, input.entityType, input.entityId)
    const shouldBePrimary = input.isPrimary === true || existing.length === 0
    const nextSortOrder =
      input.sortOrder !== undefined
        ? input.sortOrder
        : existing.length > 0
          ? Math.max(...existing.map((p) => p.sortOrder)) + 1
          : 0

    if (shouldBePrimary && existing.some((p) => p.isPrimary)) {
      await db
        .update(photos)
        .set({ isPrimary: false })
        .where(
          and(
            eq(photos.userId, input.userId),
            eq(photos.entityType, input.entityType),
            eq(photos.entityId, input.entityId),
          ),
        )
    }

    const [created] = await db
      .insert(photos)
      .values({
        userId: input.userId,
        entityType: input.entityType,
        entityId: input.entityId,
        storageKey: input.storageKey,
        thumbKey: input.thumbKey,
        isPrimary: shouldBePrimary,
        sortOrder: nextSortOrder,
        caption: input.caption ?? null,
        mimeType: input.mimeType ?? 'image/webp',
        sizeBytes: input.sizeBytes,
        width: input.width ?? null,
        height: input.height ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .returning()

    return created
  },

  async updatePhoto(
    id: number,
    userId: number,
    patch: { caption?: string | null; isPrimary?: boolean; sortOrder?: number },
  ): Promise<PhotoRow | null> {
    const existing = await this.getPhoto(id, userId)
    if (!existing) return null

    if (patch.isPrimary === true) {
      await db
        .update(photos)
        .set({ isPrimary: false })
        .where(
          and(
            eq(photos.userId, userId),
            eq(photos.entityType, existing.entityType),
            eq(photos.entityId, existing.entityId),
          ),
        )
    }

    const updates: Partial<typeof photos.$inferInsert> = {}
    if (patch.caption !== undefined) updates.caption = patch.caption
    if (patch.isPrimary !== undefined) updates.isPrimary = patch.isPrimary
    if (patch.sortOrder !== undefined) updates.sortOrder = patch.sortOrder

    if (Object.keys(updates).length === 0) return existing

    const [updated] = await db
      .update(photos)
      .set(updates)
      .where(and(eq(photos.id, id), eq(photos.userId, userId)))
      .returning()

    return updated ?? null
  },

  async reorderPhotos(
    userId: number,
    entityType: PhotoEntityType,
    entityId: number,
    photoIds: number[],
  ): Promise<PhotoRow[]> {
    const existing = await this.listPhotos(userId, entityType, entityId)
    const existingById = new Map(existing.map((p) => [p.id, p]))
    const orderedIds = photoIds.filter((id) => existingById.has(id))
    const seen = new Set(orderedIds)
    for (const p of existing) {
      if (!seen.has(p.id)) orderedIds.push(p.id)
    }

    for (let i = 0; i < orderedIds.length; i++) {
      await db
        .update(photos)
        .set({ sortOrder: i })
        .where(and(eq(photos.id, orderedIds[i]), eq(photos.userId, userId)))
    }

    return this.listPhotos(userId, entityType, entityId)
  },

  async deletePhoto(id: number, userId: number): Promise<boolean> {
    const existing = await this.getPhoto(id, userId)
    if (!existing) return false

    await db.delete(photos).where(and(eq(photos.id, id), eq(photos.userId, userId)))

    if (existing.isPrimary) {
      const remaining = await this.listPhotos(userId, existing.entityType as PhotoEntityType, existing.entityId)
      if (remaining.length > 0 && !remaining.some((p) => p.isPrimary)) {
        await db
          .update(photos)
          .set({ isPrimary: true })
          .where(and(eq(photos.id, remaining[0].id), eq(photos.userId, userId)))
      }
    }

    await cleanupStorageKeys([existing])
    return true
  },

  async deletePhotosForEntity(userId: number, entityType: PhotoEntityType, entityId: number): Promise<void> {
    const rows = await db
      .select()
      .from(photos)
      .where(and(eq(photos.userId, userId), eq(photos.entityType, entityType), eq(photos.entityId, entityId)))
    if (rows.length === 0) return

    await db
      .delete(photos)
      .where(and(eq(photos.userId, userId), eq(photos.entityType, entityType), eq(photos.entityId, entityId)))

    await cleanupStorageKeys(rows)
  },

  async deleteAllPhotosForUser(userId: number): Promise<void> {
    const rows = await db.select().from(photos).where(eq(photos.userId, userId))
    if (rows.length === 0) return

    await db.delete(photos).where(eq(photos.userId, userId))
    await cleanupStorageKeys(rows)
  },
}
