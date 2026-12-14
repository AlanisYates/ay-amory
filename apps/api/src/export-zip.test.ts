import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { setPhotoStorage, type PhotoStorage } from './photo-storage'

const JWT_SECRET = 'dev-secret'

const FAKE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
])
const FAKE_THUMB = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
])

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
let seq = 200

function resetTables() {
  seq = 200
  for (const name of [
    'weapons',
    'weapon_cleanings',
    'weapon_maintenance_schedules',
    'weapon_maintenance_logs',
    'weapon_magazines',
    'weapon_accessories',
    'ammo_types',
    'ammo_transactions',
    'ammo_ledger_entries',
    'range_day_sessions',
    'range_day_weapons',
    'range_day_strings',
    'photos',
  ]) {
    tables[name] = []
  }
}

function getTableName(t: any): string {
  for (const sym of Object.getOwnPropertySymbols(t)) {
    if (sym.toString().includes('Name')) return t[sym]
  }
  return String(t)
}

vi.mock('@ay-armory/db', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('@ay-armory/db')

  const mockDb = {
    select: vi.fn(() => ({
      from: (table: any) => {
        const name = getTableName(table)
        const rows = () => [...(tables[name] ?? [])]
        const res = () => {
          const p = Promise.resolve(rows()) as any
          p.orderBy = () => Promise.resolve(rows())
          return p
        }
        return {
          where: () => res(),
        }
      },
    })),
    insert: vi.fn((table: any) => {
      const name = getTableName(table)
      return {
        values: (val: Row) => {
          const row = { id: seq++, ...val }
          tables[name].push(row)
          const p = Promise.resolve([row]) as any
          p.returning = () => Promise.resolve([row])
          return p
        },
      }
    }),
    update: vi.fn((table: any) => {
      const name = getTableName(table)
      return {
        set: (patch: Row) => ({
          where: () => {
            for (const r of tables[name]) Object.assign(r, patch)
            return Promise.resolve([])
          },
        }),
      }
    }),
    delete: vi.fn((table: any) => {
      const name = getTableName(table)
      return {
        where: () => {
          tables[name] = []
          return Promise.resolve([])
        },
      }
    }),
  }

  return {
    ...actual,
    db: mockDb,
    runMigrations: vi.fn(async () => {}),
  }
})

import exportApp from './export'

describe('Full .zip backup & restore', () => {
  const memStore = new Map<string, Uint8Array>()
  const mockStorage: PhotoStorage = {
    async put(key, data) { memStore.set(key, new Uint8Array(data)) },
    async get(key) { return memStore.get(key) ?? null },
    async delete(key) { memStore.delete(key) },
  }

  let token: string

  beforeEach(async () => {
    resetTables()
    memStore.clear()
    setPhotoStorage(mockStorage)
    token = await sign({ sub: 1, email: 'u1@test.local', exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
  })

  it('exports a valid .zip with backup.json + photos/*.webp and restores with remapped IDs', async () => {
    // Seed weapon, accessory, range day, and 3 photos
    tables.weapons.push({ id: 10, userId: 1, name: 'Glock 19', brand: 'Glock', caliber: '9mm', type: 'handgun', initialRounds: 0 })
    tables.weapon_accessories.push({ id: 20, userId: 1, weaponId: 10, mounted: true, category: 'optic', name: 'RMR' })
    tables.range_day_sessions.push({ id: 30, userId: 1, note: 'Saturday drills', status: 'ended', startedAt: new Date(), endedAt: new Date() })

    await mockStorage.put('u1/w10.webp', FAKE_WEBP, 'image/webp')
    await mockStorage.put('u1/w10_thumb.webp', FAKE_THUMB, 'image/webp')
    await mockStorage.put('u1/a20.webp', FAKE_WEBP, 'image/webp')
    await mockStorage.put('u1/a20_thumb.webp', FAKE_THUMB, 'image/webp')
    await mockStorage.put('u1/r30.webp', FAKE_WEBP, 'image/webp')
    await mockStorage.put('u1/r30_thumb.webp', FAKE_THUMB, 'image/webp')

    tables.photos.push(
      { id: 1, userId: 1, entityType: 'weapon', entityId: 10, storageKey: 'u1/w10.webp', thumbKey: 'u1/w10_thumb.webp', isPrimary: true, sortOrder: 0, caption: 'G19 profile', mimeType: 'image/webp', sizeBytes: FAKE_WEBP.byteLength, width: 1600, height: 1200, createdAt: new Date() },
      { id: 2, userId: 1, entityType: 'accessory', entityId: 20, storageKey: 'u1/a20.webp', thumbKey: 'u1/a20_thumb.webp', isPrimary: true, sortOrder: 0, caption: 'RMR dot', mimeType: 'image/webp', sizeBytes: FAKE_WEBP.byteLength, width: 800, height: 600, createdAt: new Date() },
      { id: 3, userId: 1, entityType: 'range_day', entityId: 30, storageKey: 'u1/r30.webp', thumbKey: 'u1/r30_thumb.webp', isPrimary: true, sortOrder: 0, caption: '15yd target', mimeType: 'image/webp', sizeBytes: FAKE_WEBP.byteLength, width: 1600, height: 1200, createdAt: new Date() },
    )

    // 1. Export full .zip
    const exportRes = await exportApp.request('/export/full', {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('content-type')).toBe('application/zip')

    const zipBytes = new Uint8Array(await exportRes.arrayBuffer())
    const unzipped = unzipSync(zipBytes)
    expect(unzipped['backup.json']).toBeDefined()
    expect(unzipped['photos/1.webp']).toEqual(FAKE_WEBP)
    expect(unzipped['photos/1_thumb.webp']).toEqual(FAKE_THUMB)
    expect(unzipped['photos/2.webp']).toEqual(FAKE_WEBP)
    expect(unzipped['photos/3.webp']).toEqual(FAKE_WEBP)

    const manifest = JSON.parse(strFromU8(unzipped['backup.json']))
    expect(manifest.version).toBe('1')
    expect(manifest.photos).toHaveLength(3)

    // 2. Wipe DB + storage to simulate restoring into a fresh account (replace mode)
    resetTables()
    memStore.clear()
    // Put an old orphan photo that replace mode should clean up
    await mockStorage.put('u1/old.webp', FAKE_WEBP, 'image/webp')
    await mockStorage.put('u1/old_thumb.webp', FAKE_THUMB, 'image/webp')
    tables.photos.push({ id: 999, userId: 1, entityType: 'weapon', entityId: 999, storageKey: 'u1/old.webp', thumbKey: 'u1/old_thumb.webp', isPrimary: true, sortOrder: 0, caption: null, mimeType: 'image/webp', sizeBytes: 16, width: null, height: null, createdAt: new Date() })

    const form = new FormData()
    form.set('mode', 'replace')
    form.set('file', new File([zipBytes], 'backup.zip', { type: 'application/zip' }))

    const importRes = await exportApp.request('/import/full', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    })
    expect(importRes.status).toBe(200)
    const body = await importRes.json()
    expect(body.imported.weapons).toBe(1)
    expect(body.imported.weaponAccessories).toBe(1)
    expect(body.imported.rangeDaySessions).toBe(1)
    expect(body.imported.photos).toBe(3)

    // Old photo file cleaned up
    expect(memStore.has('u1/old.webp')).toBe(false)

    // New photos point to the remapped entity IDs
    const newWeaponId = tables.weapons[0].id
    const newAccId = tables.weapon_accessories[0].id
    const newSessionId = tables.range_day_sessions[0].id

    expect(tables.photos).toHaveLength(3)
    const wPhoto = tables.photos.find((p) => p.entityType === 'weapon')!
    const aPhoto = tables.photos.find((p) => p.entityType === 'accessory')!
    const rPhoto = tables.photos.find((p) => p.entityType === 'range_day')!

    expect(wPhoto.entityId).toBe(newWeaponId)
    expect(aPhoto.entityId).toBe(newAccId)
    expect(rPhoto.entityId).toBe(newSessionId)
    expect(memStore.get(wPhoto.storageKey)).toEqual(FAKE_WEBP)
    expect(memStore.get(wPhoto.thumbKey)).toEqual(FAKE_THUMB)
  })

  it('rejects zip archives with path traversal entries', async () => {
    const badZip = zipSync({
      'backup.json': strToU8(JSON.stringify({ version: '1' })),
      '../evil.webp': FAKE_WEBP,
    })
    const form = new FormData()
    form.set('mode', 'merge')
    form.set('file', new File([badZip], 'evil.zip', { type: 'application/zip' }))

    const res = await exportApp.request('/import/full', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    })
    expect(res.status).toBe(400)
  })
})
