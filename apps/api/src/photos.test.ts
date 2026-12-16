import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync } from 'fflate'
import { sign } from 'hono/jwt'
import { setPhotoStorage, type PhotoStorage } from './photo-storage'

const JWT_SECRET = 'dev-secret'

// Minimal valid WebP header (RIFF....WEBP)
const FAKE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
])
const FAKE_THUMB = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
])

type PhotoRecord = {
  id: number
  userId: number
  entityType: 'weapon' | 'accessory' | 'range_day'
  entityId: number
  storageKey: string
  thumbKey: string
  isPrimary: boolean
  sortOrder: number
  caption: string | null
  mimeType: string
  sizeBytes: number
  width: number | null
  height: number | null
  createdAt: Date
}

let photoRows: PhotoRecord[] = []
let seq = 1
const ownedEntities = new Set<string>() // `${userId}:${entityType}:${entityId}`

vi.mock('./photos-repository', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('./photos-repository')
  const { getPhotoStorage } = await import('./photo-storage')

  return {
    ...actual,
    photosRepository: {
      verifyEntityOwnership: vi.fn(async (userId: number, entityType: string, entityId: number) => {
        return ownedEntities.has(`${userId}:${entityType}:${entityId}`)
      }),
      listPhotos: vi.fn(async (userId: number, entityType: string, entityId: number) => {
        return photoRows
          .filter((p) => p.userId === userId && p.entityType === entityType && p.entityId === entityId)
          .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder || a.id - b.id)
      }),
      listPhotosForUser: vi.fn(async (userId: number) => {
        return photoRows.filter((p) => p.userId === userId)
      }),
      getPrimariesByEntityType: vi.fn(async (userId: number, entityType: string) => {
        const rows = photoRows
          .filter((p) => p.userId === userId && p.entityType === entityType)
          .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder || a.id - b.id)
        const out: Record<number, { photoId: number; count: number }> = {}
        for (const r of rows) {
          if (!out[r.entityId]) out[r.entityId] = { photoId: r.id, count: 1 }
          else out[r.entityId].count++
        }
        return out
      }),
      getPhoto: vi.fn(async (id: number, userId: number) => {
        return photoRows.find((p) => p.id === id && p.userId === userId) ?? null
      }),
      createPhoto: vi.fn(async (input: any) => {
        const existing = photoRows.filter(
          (p) => p.userId === input.userId && p.entityType === input.entityType && p.entityId === input.entityId,
        )
        const shouldBePrimary = input.isPrimary === true || existing.length === 0
        if (shouldBePrimary) {
          for (const e of existing) e.isPrimary = false
        }
        const row: PhotoRecord = {
          id: seq++,
          userId: input.userId,
          entityType: input.entityType,
          entityId: input.entityId,
          storageKey: input.storageKey,
          thumbKey: input.thumbKey,
          isPrimary: shouldBePrimary,
          sortOrder: input.sortOrder ?? existing.length,
          caption: input.caption ?? null,
          mimeType: input.mimeType ?? 'image/webp',
          sizeBytes: input.sizeBytes,
          width: input.width ?? null,
          height: input.height ?? null,
          createdAt: input.createdAt ?? new Date(),
        }
        photoRows.push(row)
        return row
      }),
      updatePhoto: vi.fn(async (id: number, userId: number, patch: any) => {
        const target = photoRows.find((p) => p.id === id && p.userId === userId)
        if (!target) return null
        if (patch.isPrimary === true) {
          for (const p of photoRows) {
            if (p.userId === userId && p.entityType === target.entityType && p.entityId === target.entityId) {
              p.isPrimary = false
            }
          }
        }
        Object.assign(target, patch)
        return target
      }),
      reorderPhotos: vi.fn(async (userId: number, entityType: string, entityId: number, photoIds: number[]) => {
        const subset = photoRows.filter(
          (p) => p.userId === userId && p.entityType === entityType && p.entityId === entityId,
        )
        photoIds.forEach((pid, idx) => {
          const found = subset.find((p) => p.id === pid)
          if (found) found.sortOrder = idx
        })
        return subset.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder || a.id - b.id)
      }),
      deletePhoto: vi.fn(async (id: number, userId: number) => {
        const idx = photoRows.findIndex((p) => p.id === id && p.userId === userId)
        if (idx === -1) return false
        const [removed] = photoRows.splice(idx, 1)
        if (removed.isPrimary) {
          const next = photoRows
            .filter((p) => p.userId === userId && p.entityType === removed.entityType && p.entityId === removed.entityId)
            .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)[0]
          if (next) next.isPrimary = true
        }
        await getPhotoStorage().delete(removed.storageKey)
        await getPhotoStorage().delete(removed.thumbKey)
        return true
      }),
      deletePhotosForEntity: vi.fn(async (userId: number, entityType: string, entityId: number) => {
        const removed = photoRows.filter((p) => p.userId === userId && p.entityType === entityType && p.entityId === entityId)
        photoRows = photoRows.filter((p) => !(p.userId === userId && p.entityType === entityType && p.entityId === entityId))
        for (const r of removed) {
          await getPhotoStorage().delete(r.storageKey)
          await getPhotoStorage().delete(r.thumbKey)
        }
      }),
      deleteAllPhotosForUser: vi.fn(async () => {}),
    },
  }
})

import photosApp from './photos'

describe('Photos API routes', () => {
  const memStore = new Map<string, Uint8Array>()
  const mockStorage: PhotoStorage = {
    async put(key, data) { memStore.set(key, new Uint8Array(data)) },
    async get(key) { return memStore.get(key) ?? null },
    async delete(key) { memStore.delete(key) },
  }

  let tokenUser1: string
  let tokenUser2: string

  beforeEach(async () => {
    photoRows = []
    seq = 1
    ownedEntities.clear()
    memStore.clear()
    setPhotoStorage(mockStorage)

    ownedEntities.add('1:weapon:10')
    ownedEntities.add('1:accessory:20')
    ownedEntities.add('1:range_day:30')
    ownedEntities.add('2:weapon:99')

    tokenUser1 = await sign({ sub: 1, email: 'u1@test.local', exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
    tokenUser2 = await sign({ sub: 2, email: 'u2@test.local', exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
  })

  function buildUploadForm(entityType: string, entityId: number, caption?: string) {
    const form = new FormData()
    form.set('entityType', entityType)
    form.set('entityId', String(entityId))
    form.set('file', new File([FAKE_WEBP], 'gun.webp', { type: 'image/webp' }))
    form.set('thumb', new File([FAKE_THUMB], 'gun_thumb.webp', { type: 'image/webp' }))
    form.set('width', '1600')
    form.set('height', '1200')
    if (caption) form.set('caption', caption)
    return form
  }

  it('uploads, serves full + thumb, and enforces strict user isolation', async () => {
    const upRes = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('weapon', 10, 'Glock 19'),
    })
    expect(upRes.status).toBe(201)
    const photo = await upRes.json()
    expect(photo.isPrimary).toBe(true)
    expect(photo.caption).toBe('Glock 19')
    expect(photo.mimeType).toBe('image/webp')
    expect(memStore.has(photo.storageKey)).toBe(true)
    expect(memStore.has(photo.thumbKey)).toBe(true)

    // Owner can fetch full & thumb
    const fullRes = await photosApp.request(`/${photo.id}`, {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(fullRes.status).toBe(200)
    expect(fullRes.headers.get('content-type')).toBe('image/webp')
    expect(new Uint8Array(await fullRes.arrayBuffer())).toEqual(FAKE_WEBP)

    const thumbRes = await photosApp.request(`/${photo.id}/thumb`, {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(thumbRes.status).toBe(200)
    expect(new Uint8Array(await thumbRes.arrayBuffer())).toEqual(FAKE_THUMB)

    // User 2 cannot read, patch, delete, or attach to User 1's weapon
    const u2Get = await photosApp.request(`/${photo.id}`, {
      headers: { Authorization: `Bearer ${tokenUser2}` },
    })
    expect(u2Get.status).toBe(404)

    const u2Patch = await photosApp.request(`/${photo.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenUser2}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ caption: 'hacked' }),
    })
    expect(u2Patch.status).toBe(404)

    const u2Attach = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser2}` },
      body: buildUploadForm('weapon', 10),
    })
    expect(u2Attach.status).toBe(404)
  })

  it('rejects non-image payloads via magic-byte check', async () => {
    const form = new FormData()
    form.set('entityType', 'weapon')
    form.set('entityId', '10')
    form.set('file', new File([new TextEncoder().encode('not-an-image')], 'evil.webp', { type: 'image/webp' }))

    const res = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: form,
    })
    expect(res.status).toBe(400)
  })

  it('supports set-primary, reorder, primaries summary, and primary auto-promotion on delete', async () => {
    const r1 = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('weapon', 10, 'First'),
    })
    const p1 = await r1.json()
    const r2 = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('weapon', 10, 'Second'),
    })
    const p2 = await r2.json()
    expect(p1.isPrimary).toBe(true)
    expect(p2.isPrimary).toBe(false)

    // Set p2 as primary
    const patchRes = await photosApp.request(`/${p2.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenUser1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isPrimary: true, caption: 'Hero shot' }),
    })
    expect(patchRes.status).toBe(200)
    const updatedP2 = await patchRes.json()
    expect(updatedP2.isPrimary).toBe(true)
    expect(updatedP2.caption).toBe('Hero shot')

    // Primaries summary reflects p2 with count 2
    const primRes = await photosApp.request('/primaries?entityType=weapon', {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(primRes.status).toBe(200)
    expect(await primRes.json()).toEqual({ '10': { photoId: p2.id, count: 2 } })

    // Reorder
    const reorderRes = await photosApp.request('/reorder', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenUser1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entityType: 'weapon', entityId: 10, photoIds: [p2.id, p1.id] }),
    })
    expect(reorderRes.status).toBe(200)

    // Delete primary (p2) -> p1 should auto-promote and files for p2 removed
    const delRes = await photosApp.request(`/${p2.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(delRes.status).toBe(204)
    expect(memStore.has(p2.storageKey)).toBe(false)
    expect(memStore.has(p2.thumbKey)).toBe(false)

    const listRes = await photosApp.request('/?entityType=weapon&entityId=10', {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    const remaining = await listRes.json()
    expect(remaining).toHaveLength(1)
    expect(remaining[0].id).toBe(p1.id)
    expect(remaining[0].isPrimary).toBe(true)
  })

  it('downloads all full-res photos for an entity as an ordered .zip archive', async () => {
    await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('range_day', 30, 'Baseline Target'),
    })
    await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('range_day', 30, 'String 1 (7 yd)'),
    })

    const res = await photosApp.request('/download?entityType=range_day&entityId=30', {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/zip')
    expect(res.headers.get('content-disposition')).toContain('range-day-30-photos.zip')

    const entries = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const names = Object.keys(entries).sort()
    expect(names).toEqual(['01_baseline-target.webp', '02_string-1-7-yd.webp'])
    expect(entries['01_baseline-target.webp'].byteLength).toBeGreaterThan(0)

    // Other user cannot download user 1's photos
    const otherRes = await photosApp.request('/download?entityType=range_day&entityId=30', {
      headers: { Authorization: `Bearer ${tokenUser2}` },
    })
    expect(otherRes.status).toBe(404)

    // Empty entity returns 404
    const emptyRes = await photosApp.request('/download?entityType=weapon&entityId=10', {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(emptyRes.status).toBe(404)

    // Invalid params return 400
    const badRes = await photosApp.request('/download?entityType=bogus&entityId=30', {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    })
    expect(badRes.status).toBe(400)
  })

  it('filters /download zip by photoIds and custom label for per-target archives', async () => {
    const r1 = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('range_day', 30, 'Target 1 · Baseline'),
    })
    const p1 = (await r1.json()) as { id: number }

    const r2 = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('range_day', 30, 'Target 2 · Baseline'),
    })
    const p2 = (await r2.json()) as { id: number }

    const r3 = await photosApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: buildUploadForm('range_day', 30, 'Target 2 · Sig P365 (10 rds)'),
    })
    const p3 = (await r3.json()) as { id: number }

    const res = await photosApp.request(
      `/download?entityType=range_day&entityId=30&photoIds=${p2.id},${p3.id}&label=target-2`,
      { headers: { Authorization: `Bearer ${tokenUser1}` } },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toContain('range-day-30-target-2-photos.zip')

    const entries = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const names = Object.keys(entries).sort()
    expect(names).toEqual([
      '01_target-2-baseline.webp',
      '02_target-2-sig-p365-10-rds.webp',
    ])
    expect(p1.id).toBeGreaterThan(0)

    // Invalid photoIds returns 400
    const badIds = await photosApp.request(
      '/download?entityType=range_day&entityId=30&photoIds=abc,-1',
      { headers: { Authorization: `Bearer ${tokenUser1}` } },
    )
    expect(badIds.status).toBe(400)
  })
})
