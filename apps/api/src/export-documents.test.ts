import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import { unzipSync, strFromU8 } from 'fflate'
import { setPhotoStorage, type PhotoStorage } from './photo-storage'
import { setDocumentStorage, type DocumentStorage } from './document-storage'

const JWT_SECRET = 'dev-secret'

const FAKE_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20])
const FAKE_THUMB = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c])
const FAKE_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x31, 0x32, 0x33])
const FAKE_EFT = new Uint8Array([0x45, 0x46, 0x54, 0x53, 0x00, 0x01, 0x02, 0x03])
const FAKE_JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
let seq = 500

function resetTables() {
  seq = 500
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
    'documents',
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
          p.orderBy = (..._args: any[]) => Promise.resolve(rows())
          return p
        }
        return {
          where: (cond: any) => {
            // Best-effort filtering for eq(table.id, value) patterns used by repos.
            const chunks = cond?.queryChunks ?? []
            const param = chunks.find((c: any) => c && typeof c === 'object' && 'value' in c)
            if (param && typeof param.value === 'number') {
              const filtered = rows().filter((r) => r.id === param.value || r.userId === param.value)
              const p = Promise.resolve(filtered) as any
              p.orderBy = (..._args: any[]) => Promise.resolve(filtered)
              return p
            }
            return res()
          },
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
          where: (cond: any) => {
            const chunks = cond?.queryChunks ?? []
            const param = chunks.find((c: any) => c && typeof c === 'object' && 'value' in c && typeof c.value === 'number')
            if (param) {
              for (const r of tables[name]) {
                if (r.id === param.value) Object.assign(r, patch)
              }
            } else {
              for (const r of tables[name]) Object.assign(r, patch)
            }
            return Promise.resolve([])
          },
        }),
      }
    }),
    delete: vi.fn((table: any) => {
      const name = getTableName(table)
      return {
        where: (cond: any) => {
          const chunks = cond?.queryChunks ?? []
          const param = chunks.find((c: any) => c && typeof c === 'object' && 'value' in c && typeof c.value === 'number')
          if (param) {
            tables[name] = (tables[name] ?? []).filter((r) => !(r.userId === param.value || r.id === param.value))
          } else {
            tables[name] = []
          }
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

describe('Full backup documents + purchase/NFA fields', () => {
  const photoStore = new Map<string, Uint8Array>()
  const docStore = new Map<string, Uint8Array>()
  const photoStorage: PhotoStorage = {
    async put(key, data) { photoStore.set(key, new Uint8Array(data)) },
    async get(key) { return photoStore.get(key) ?? null },
    async delete(key) { photoStore.delete(key) },
  }
  const docStorage: DocumentStorage = {
    async put(key, data) { docStore.set(key, new Uint8Array(data)) },
    async get(key) { return docStore.get(key) ?? null },
    async delete(key) { docStore.delete(key) },
  }

  let token: string

  beforeEach(async () => {
    resetTables()
    photoStore.clear()
    docStore.clear()
    setPhotoStorage(photoStorage)
    setDocumentStorage(docStorage)
    token = await sign({ sub: 1, email: 'u1@test.local', exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
  })

  it('round-trips purchase/NFA fields, documents, and remaps nfaTrustDocumentId', async () => {
    tables.weapons.push({
      id: 10, userId: 1, name: 'SBR', brand: 'Geissele', caliber: '5.56', type: 'rifle',
      serialNumber: 'WPN-1', notes: 'note', cleaningIntervalRounds: 500, cleaningIntervalDays: 90, initialRounds: 0,
      purchasedAt: new Date('2024-01-10T00:00:00Z'), vendor: 'Dealer A', purchasePriceCents: 200000,
      fflName: 'FFL A', fflTransferFeeCents: 5000, orderNumber: 'ORD-1',
      isNfa: true, nfaStatus: 'approved', nfaType: 'sbr', nfaFormType: 'form_1',
      nfaControlNumber: 'C-123', nfaSubmittedAt: new Date('2024-02-01T00:00:00Z'), nfaApprovedAt: new Date('2024-08-01T00:00:00Z'),
      nfaRegistrationType: 'trust', nfaTrustDocumentId: 101, nfaEngravingText: 'TRUST', nfaBarrelLength: '10.3', nfaOverallLength: '26.5',
      createdAt: new Date('2024-01-01T00:00:00Z'), updatedAt: new Date('2024-01-01T00:00:00Z'),
    })
    tables.weapon_accessories.push({
      id: 20, userId: 1, weaponId: 10, mounted: true, category: 'suppressor', name: 'Can', brand: 'SureFire', serialNumber: 'SUP-1',
      batteryType: null, notes: 'quiet',
      purchasedAt: new Date('2024-03-10T00:00:00Z'), vendor: 'Dealer B', purchasePriceCents: 120000,
      fflName: 'FFL B', fflTransferFeeCents: 7500, orderNumber: 'ORD-2',
      isNfa: true, nfaStatus: 'pending', nfaType: 'suppressor', nfaFormType: 'form_4',
      nfaControlNumber: 'C-456', nfaSubmittedAt: new Date('2024-03-15T00:00:00Z'), nfaApprovedAt: null,
      nfaRegistrationType: 'trust', nfaTrustDocumentId: 101, nfaEngravingText: null, nfaBarrelLength: null, nfaOverallLength: null,
      createdAt: new Date('2024-03-01T00:00:00Z'), updatedAt: new Date('2024-03-01T00:00:00Z'),
    })

    await docStorage.put('u1/trust.pdf', FAKE_PDF, 'application/pdf')
    await docStorage.put('u1/stamp.pdf', FAKE_PDF, 'application/pdf')
    await docStorage.put('u1/receipt.pdf', FAKE_PDF, 'application/pdf')
    await docStorage.put('u1/eft.bin', FAKE_EFT, 'application/octet-stream')

    tables.documents.push(
      { id: 100, userId: 1, entityType: 'weapon', entityId: 10, category: 'tax_stamp', title: 'Stamp', originalFilename: 'stamp.pdf', storageKey: 'u1/stamp.pdf', mimeType: 'application/pdf', sizeBytes: FAKE_PDF.byteLength, sha256: 'sha-stamp', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 101, userId: 1, entityType: 'user', entityId: 1, category: 'trust', title: 'Trust', originalFilename: 'trust.pdf', storageKey: 'u1/trust.pdf', mimeType: 'application/pdf', sizeBytes: FAKE_PDF.byteLength, sha256: 'sha-trust', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: 'family trust', createdAt: new Date(), updatedAt: new Date() },
      { id: 102, userId: 1, entityType: 'accessory', entityId: 20, category: 'receipt', title: 'Can Receipt', originalFilename: 'receipt.pdf', storageKey: 'u1/receipt.pdf', mimeType: 'application/pdf', sizeBytes: FAKE_PDF.byteLength, sha256: 'sha-receipt', documentDate: new Date('2024-03-10T00:00:00Z'), expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 103, userId: 1, entityType: 'user', entityId: 1, category: 'eft_fingerprints', title: 'EFT', originalFilename: 'prints.eft', storageKey: 'u1/eft.bin', mimeType: 'application/octet-stream', sizeBytes: FAKE_EFT.byteLength, sha256: 'sha-eft', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
    )

    const exportRes = await exportApp.request('/export/full', { headers: { Authorization: `Bearer ${token}` } })
    expect(exportRes.status).toBe(200)
    const zipBytes = new Uint8Array(await exportRes.arrayBuffer())
    const unzipped = unzipSync(zipBytes)
    const manifest = JSON.parse(strFromU8(unzipped['backup.json']))

    expect(manifest.documents).toHaveLength(4)
    expect(unzipped['documents/100.pdf']).toEqual(FAKE_PDF)
    expect(unzipped['documents/101.pdf']).toEqual(FAKE_PDF)
    expect(unzipped['documents/102.pdf']).toEqual(FAKE_PDF)
    expect(unzipped['documents/103.eft']).toEqual(FAKE_EFT)

    // wipe and restore
    resetTables()
    photoStore.clear()
    docStore.clear()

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
    expect(body.imported.documents).toBe(4)

    expect(tables.weapons).toHaveLength(1)
    expect(tables.weapon_accessories).toHaveLength(1)
    const w = tables.weapons[0]
    const a = tables.weapon_accessories[0]
    expect(w.vendor).toBe('Dealer A')
    expect(w.purchasePriceCents).toBe(200000)
    expect(w.fflName).toBe('FFL A')
    expect(w.fflTransferFeeCents).toBe(5000)
    expect(w.orderNumber).toBe('ORD-1')
    expect(w.isNfa).toBe(true)
    expect(w.nfaStatus).toBe('approved')
    expect(w.nfaType).toBe('sbr')
    expect(w.nfaFormType).toBe('form_1')
    expect(w.nfaControlNumber).toBe('C-123')
    expect(w.nfaRegistrationType).toBe('trust')
    expect(w.nfaEngravingText).toBe('TRUST')
    expect(w.nfaBarrelLength).toBe('10.3')
    expect(w.nfaOverallLength).toBe('26.5')

    expect(a.vendor).toBe('Dealer B')
    expect(a.purchasePriceCents).toBe(120000)
    expect(a.fflTransferFeeCents).toBe(7500)
    expect(a.isNfa).toBe(true)
    expect(a.nfaType).toBe('suppressor')
    expect(a.nfaFormType).toBe('form_4')

    const docs = tables.documents
    expect(docs).toHaveLength(4)
    const trust = docs.find((d) => d.category === 'trust')!
    const stamp = docs.find((d) => d.category === 'tax_stamp')!
    const receipt = docs.find((d) => d.category === 'receipt')!
    const eft = docs.find((d) => d.category === 'eft_fingerprints')!

    expect(stamp.entityType).toBe('weapon')
    expect(stamp.entityId).toBe(w.id)
    expect(receipt.entityType).toBe('accessory')
    expect(receipt.entityId).toBe(a.id)
    expect(trust.entityType).toBe('user')
    expect(trust.entityId).toBe(1)
    expect(eft.entityType).toBe('user')
    expect(eft.entityId).toBe(1)

    expect(docStore.get(stamp.storageKey)).toEqual(FAKE_PDF)
    expect(docStore.get(trust.storageKey)).toEqual(FAKE_PDF)
    expect(docStore.get(receipt.storageKey)).toEqual(FAKE_PDF)
    expect(docStore.get(eft.storageKey)).toEqual(FAKE_EFT)

    // remapped trust reference
    expect(w.nfaTrustDocumentId).toBe(trust.id)
    expect(a.nfaTrustDocumentId).toBe(trust.id)
  })

  it('exclude sensitive docs when includeSensitive=false', async () => {
    await docStorage.put('u1/stamp.pdf', FAKE_PDF, 'application/pdf')
    await docStorage.put('u1/receipt.pdf', FAKE_PDF, 'application/pdf')
    await docStorage.put('u1/trust.pdf', FAKE_PDF, 'application/pdf')
    await docStorage.put('u1/eft.bin', FAKE_EFT, 'application/octet-stream')
    await docStorage.put('u1/pass.jpg', FAKE_JPG, 'image/jpeg')

    tables.documents.push(
      { id: 1, userId: 1, entityType: 'weapon', entityId: 10, category: 'tax_stamp', title: 'Stamp', originalFilename: 'stamp.pdf', storageKey: 'u1/stamp.pdf', mimeType: 'application/pdf', sizeBytes: FAKE_PDF.byteLength, sha256: 's1', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 2, userId: 1, entityType: 'accessory', entityId: 20, category: 'receipt', title: 'Receipt', originalFilename: 'receipt.pdf', storageKey: 'u1/receipt.pdf', mimeType: 'application/pdf', sizeBytes: FAKE_PDF.byteLength, sha256: 's2', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 3, userId: 1, entityType: 'user', entityId: 1, category: 'trust', title: 'Trust', originalFilename: 'trust.pdf', storageKey: 'u1/trust.pdf', mimeType: 'application/pdf', sizeBytes: FAKE_PDF.byteLength, sha256: 's3', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 4, userId: 1, entityType: 'user', entityId: 1, category: 'eft_fingerprints', title: 'EFT', originalFilename: 'prints.eft', storageKey: 'u1/eft.bin', mimeType: 'application/octet-stream', sizeBytes: FAKE_EFT.byteLength, sha256: 's4', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 5, userId: 1, entityType: 'user', entityId: 1, category: 'passport_photo', title: 'Passport', originalFilename: 'pass.jpg', storageKey: 'u1/pass.jpg', mimeType: 'image/jpeg', sizeBytes: FAKE_JPG.byteLength, sha256: 's5', documentDate: null, expiresAt: null, showInRangeWallet: false, notes: null, createdAt: new Date(), updatedAt: new Date() },
    )

    const exportRes = await exportApp.request('/export/full?includeSensitive=false', { headers: { Authorization: `Bearer ${token}` } })
    expect(exportRes.status).toBe(200)
    const zipBytes = new Uint8Array(await exportRes.arrayBuffer())
    const unzipped = unzipSync(zipBytes)
    const manifest = JSON.parse(strFromU8(unzipped['backup.json']))

    const cats = manifest.documents.map((d: any) => d.category).sort()
    expect(cats).toEqual(['receipt', 'tax_stamp'])
    expect(Object.keys(unzipped).sort()).toEqual(['backup.json', 'documents/1.pdf', 'documents/2.pdf'].sort())
  })
})
