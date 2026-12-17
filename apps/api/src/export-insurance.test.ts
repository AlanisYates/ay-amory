import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import { unzipSync, strFromU8 } from 'fflate'
import { setPhotoStorage, type PhotoStorage } from './photo-storage'
import { setDocumentStorage, type DocumentStorage } from './document-storage'

const JWT_SECRET = 'dev-secret'
const FAKE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
])
const FAKE_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
const FAKE_EFT = new Uint8Array([0x31, 0x2e, 0x30, 0x30, 0x31, 0x3a, 0x39, 0x39])

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}

function resetTables() {
  for (const name of ['weapons', 'weapon_accessories', 'documents', 'photos']) {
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
        return { where: () => res() }
      },
    })),
  }
  return { ...actual, db: mockDb }
})

import exportApp from './export'

class MemoryStorage implements PhotoStorage, DocumentStorage {
  blobs = new Map<string, Uint8Array>()
  async put(key: string, data: Uint8Array) { this.blobs.set(key, new Uint8Array(data)) }
  async get(key: string) { return this.blobs.get(key) ?? null }
  async delete(key: string) { this.blobs.delete(key) }
}

describe('GET /export/insurance', () => {
  let token: string
  let photoMem: MemoryStorage
  let docMem: MemoryStorage

  beforeEach(async () => {
    resetTables()
    photoMem = new MemoryStorage()
    docMem = new MemoryStorage()
    setPhotoStorage(photoMem)
    setDocumentStorage(docMem)
    token = await sign({ sub: 1, email: 'test@example.com' }, JWT_SECRET)
  })

  it('builds valuation CSV with totals, includes receipts/stamps/photos, and excludes sensitive vault files', async () => {
    tables.weapons.push({
      id: 10,
      userId: 1,
      name: 'MK18 10.3" SBR',
      brand: 'Daniel Defense',
      type: 'rifle',
      caliber: '5.56 NATO',
      serialNumber: 'DDM4-084921',
      purchasedAt: new Date('2025-09-14T00:00:00Z'),
      vendor: 'Primary Arms',
      purchasePriceCents: 189900,
      fflName: 'Athena Gun Club',
      fflTransferFeeCents: 3500,
      orderNumber: 'PA-99412',
      isNfa: true,
      nfaStatus: 'approved',
      nfaType: 'sbr',
      nfaFormType: 'form_1',
      nfaControlNumber: '2026-0419827',
      notes: 'Primary rifle',
    })
    tables.weapon_accessories.push({
      id: 20,
      userId: 1,
      weaponId: 10,
      category: 'suppressor',
      name: 'SureFire RC2',
      brand: 'SureFire',
      serialNumber: 'RC2-77214',
      purchasedAt: new Date('2025-10-01T00:00:00Z'),
      vendor: 'Silencer Shop',
      purchasePriceCents: 109900,
      fflName: null,
      fflTransferFeeCents: null,
      orderNumber: 'SS-123',
      isNfa: true,
      nfaStatus: 'approved',
      nfaType: 'suppressor',
      nfaFormType: 'form_4',
      nfaControlNumber: '2025-0983112',
      notes: null,
    })

    await docMem.put('u1/receipt.pdf', FAKE_PDF)
    await docMem.put('u1/stamp.pdf', FAKE_PDF)
    await docMem.put('u1/prints.eft', FAKE_EFT)
    await docMem.put('u1/trust.pdf', FAKE_PDF)
    await docMem.put('u1/passport.jpg', FAKE_WEBP)
    await docMem.put('u1/ltc.pdf', FAKE_PDF)

    tables.documents.push(
      { id: 1, userId: 1, entityType: 'weapon', entityId: 10, category: 'receipt', originalFilename: 'pa-receipt.pdf', storageKey: 'u1/receipt.pdf' },
      { id: 2, userId: 1, entityType: 'weapon', entityId: 10, category: 'tax_stamp', originalFilename: 'form1.pdf', storageKey: 'u1/stamp.pdf' },
      { id: 3, userId: 1, entityType: 'user', entityId: 1, category: 'eft_fingerprints', originalFilename: 'prints.eft', storageKey: 'u1/prints.eft' },
      { id: 4, userId: 1, entityType: 'user', entityId: 1, category: 'trust', originalFilename: 'trust.pdf', storageKey: 'u1/trust.pdf' },
      { id: 5, userId: 1, entityType: 'user', entityId: 1, category: 'passport_photo', originalFilename: 'passport.jpg', storageKey: 'u1/passport.jpg' },
      { id: 6, userId: 1, entityType: 'user', entityId: 1, category: 'permit', originalFilename: 'ltc.pdf', storageKey: 'u1/ltc.pdf' },
    )

    await photoMem.put('u1/w10.webp', FAKE_WEBP)
    tables.photos.push({
      id: 1,
      userId: 1,
      entityType: 'weapon',
      entityId: 10,
      storageKey: 'u1/w10.webp',
      mimeType: 'image/webp',
      isPrimary: true,
      sortOrder: 0,
    })

    const res = await exportApp.request('/export/insurance', {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/zip')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')

    const unzipped = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const names = Object.keys(unzipped)

    expect(names).toContain('inventory-valuation.csv')
    expect(names).toContain('receipts/pa-receipt.pdf')
    expect(names).toContain('stamps/form1.pdf')
    expect(names).toContain('photos/weapon-10.webp')

    // Sensitive vault categories must never leak into insurance pack
    expect(names.some((n) => n.includes('prints.eft'))).toBe(false)
    expect(names.some((n) => n.includes('trust.pdf'))).toBe(false)
    expect(names.some((n) => n.includes('passport.jpg'))).toBe(false)
    expect(names.some((n) => n.includes('ltc.pdf'))).toBe(false)

    const csv = strFromU8(unzipped['inventory-valuation.csv'])
    expect(csv).toContain('DDM4-084921')
    expect(csv).toContain('2025-09-14')
    expect(csv).toContain('Primary Arms')
    expect(csv).toContain('1899.00')
    expect(csv).toContain('35.00')
    expect(csv).toContain('1934.00')
    expect(csv).toContain('TOTAL')
    expect(csv).toContain('2998.00') // 1899 + 1099
    expect(csv).toContain('3033.00') // 1934 + 1099
  })
})
