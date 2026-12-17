import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync } from 'fflate'
import { sign } from 'hono/jwt'
import { createHash } from 'node:crypto'
import { setDocumentStorage, type DocumentStorage } from './document-storage'

const JWT_SECRET = 'dev-secret'

const FAKE_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a])
const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const FAKE_JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const FAKE_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
const FAKE_EFT = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05])

type DocRecord = {
  id: number
  userId: number
  entityType: 'weapon' | 'accessory' | 'user'
  entityId: number
  category: string
  title: string
  originalFilename: string
  storageKey: string
  mimeType: string
  sizeBytes: number
  sha256: string
  documentDate: Date | null
  expiresAt: Date | null
  showInRangeWallet: boolean
  notes: string | null
  createdAt: Date
  updatedAt: Date
}

let rows: DocRecord[] = []
let seq = 1
const ownedEntities = new Set<string>()

vi.mock('./documents-repository', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('./documents-repository')
  const { getDocumentStorage } = await import('./document-storage')
  return {
    ...actual,
    documentsRepository: {
      verifyEntityOwnership: vi.fn(async (userId: number, entityType: string, entityId: number) => {
        return ownedEntities.has(`${userId}:${entityType}:${entityId}`)
      }),
      listDocuments: vi.fn(async (userId: number, entityType: string, entityId: number) => {
        return rows.filter((r) => r.userId === userId && r.entityType === entityType && r.entityId === entityId)
      }),
      listDocumentsForUser: vi.fn(async (userId: number) => rows.filter((r) => r.userId === userId)),
      getDocument: vi.fn(async (id: number, userId: number) => rows.find((r) => r.id === id && r.userId === userId) ?? null),
      createDocument: vi.fn(async (input: any) => {
        const now = new Date()
        const row: DocRecord = {
          id: seq++,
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
        }
        rows.push(row)
        return row
      }),
      updateDocument: vi.fn(async (id: number, userId: number, patch: any) => {
        const row = rows.find((r) => r.id === id && r.userId === userId)
        if (!row) return null
        Object.assign(row, patch, { updatedAt: new Date() })
        return row
      }),
      deleteDocument: vi.fn(async (id: number, userId: number) => {
        const idx = rows.findIndex((r) => r.id === id && r.userId === userId)
        if (idx === -1) return false
        const [removed] = rows.splice(idx, 1)
        await getDocumentStorage().delete(removed.storageKey)
        return true
      }),
      deleteDocumentsForEntity: vi.fn(async (userId: number, entityType: string, entityId: number) => {
        const removed = rows.filter((r) => r.userId === userId && r.entityType === entityType && r.entityId === entityId)
        rows = rows.filter((r) => !(r.userId === userId && r.entityType === entityType && r.entityId === entityId))
        for (const r of removed) await getDocumentStorage().delete(r.storageKey)
      }),
      deleteAllDocumentsForUser: vi.fn(async () => {}),
    },
  }
})

import documentsApp from './documents'

describe('Documents API routes', () => {
  const memStore = new Map<string, Uint8Array>()
  const mockStorage: DocumentStorage = {
    async put(key, data) { memStore.set(key, new Uint8Array(data)) },
    async get(key) { return memStore.get(key) ?? null },
    async delete(key) { memStore.delete(key) },
  }

  let tokenUser1: string
  let tokenUser2: string

  beforeEach(async () => {
    rows = []
    seq = 1
    ownedEntities.clear()
    memStore.clear()
    setDocumentStorage(mockStorage)

    ownedEntities.add('1:weapon:10')
    ownedEntities.add('1:accessory:20')
    ownedEntities.add('1:user:1')
    ownedEntities.add('2:user:2')
    ownedEntities.add('2:weapon:99')

    tokenUser1 = await sign({ sub: 1, email: 'u1@test.local', exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
    tokenUser2 = await sign({ sub: 2, email: 'u2@test.local', exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
  })

  function form(overrides: Record<string, any> = {}) {
    const f = new FormData()
    f.set('entityType', overrides.entityType ?? 'weapon')
    f.set('entityId', String(overrides.entityId ?? 10))
    f.set('category', overrides.category ?? 'receipt')
    if (overrides.title !== undefined) f.set('title', overrides.title)
    const file = overrides.file ?? new File([FAKE_PDF], overrides.filename ?? 'receipt.pdf', { type: overrides.mime ?? 'application/pdf' })
    f.set('file', file)
    if (overrides.documentDate) f.set('documentDate', overrides.documentDate)
    if (overrides.expiresAt) f.set('expiresAt', overrides.expiresAt)
    if (overrides.showInRangeWallet !== undefined) f.set('showInRangeWallet', String(overrides.showInRangeWallet))
    if (overrides.notes) f.set('notes', overrides.notes)
    return f
  }

  it('uploads PDF/PNG/JPEG/WebP, stores original bytes and sha256, enforces ownership isolation', async () => {
    const up = await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ title: 'My Receipt' }) })
    expect(up.status).toBe(201)
    const doc = await up.json()
    expect(doc.title).toBe('My Receipt')
    expect(doc.mimeType).toBe('application/pdf')
    expect(doc.sha256).toBe(createHash('sha256').update(FAKE_PDF).digest('hex'))
    expect(memStore.get(doc.storageKey)).toEqual(FAKE_PDF)

    const png = await (await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ file: new File([FAKE_PNG], 'img.png', { type: 'image/png' }), category: 'other' }) })).json()
    expect(png.mimeType).toBe('image/png')
    const jpg = await (await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ file: new File([FAKE_JPG], 'img.jpg', { type: 'image/jpeg' }), category: 'other' }) })).json()
    expect(jpg.mimeType).toBe('image/jpeg')
    const webp = await (await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ file: new File([FAKE_WEBP], 'img.webp', { type: 'image/webp' }), category: 'other' }) })).json()
    expect(webp.mimeType).toBe('image/webp')

    // user2 cannot read user1 doc
    const u2Get = await documentsApp.request(`/${doc.id}`, { headers: { Authorization: `Bearer ${tokenUser2}` } })
    expect(u2Get.status).toBe(404)
    // user2 cannot attach to user1 entity
    const u2Attach = await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser2}` }, body: form({}) })
    expect(u2Attach.status).toBe(404)
  })

  it('allows .eft only for user + eft_fingerprints and forces range-wallet false for sensitive categories', async () => {
    const eft = await documentsApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: form({ entityType: 'user', entityId: 1, category: 'eft_fingerprints', filename: 'prints.EFT', file: new File([FAKE_EFT], 'prints.EFT', { type: 'application/octet-stream' }), showInRangeWallet: true }),
    })
    expect(eft.status).toBe(201)
    const eftDoc = await eft.json()
    expect(eftDoc.mimeType).toBe('application/octet-stream')
    expect(eftDoc.showInRangeWallet).toBe(false)

    // wrong entity type for eft
    const badEft = await documentsApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: form({ entityType: 'weapon', entityId: 10, category: 'eft_fingerprints', filename: 'prints.eft', file: new File([FAKE_EFT], 'prints.eft', { type: 'application/octet-stream' }) }),
    })
    expect(badEft.status).toBe(400)

    // passport photo also forced false
    const pp = await (await documentsApp.request('/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenUser1}` },
      body: form({ entityType: 'user', entityId: 1, category: 'passport_photo', file: new File([FAKE_JPG], 'me.jpg', { type: 'image/jpeg' }), showInRangeWallet: true }),
    })).json()
    expect(pp.showInRangeWallet).toBe(false)
  })

  it('rejects invalid mime and oversized files', async () => {
    const bad = await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ file: new File([new Uint8Array([1,2,3])], 'bad.bin', { type: 'application/octet-stream' }) }) })
    expect(bad.status).toBe(400)

    const big = new Uint8Array(25 * 1024 * 1024 + 1)
    big[0] = 0x25; big[1]=0x50; big[2]=0x44; big[3]=0x46; big[4]=0x2d
    const tooBig = await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ file: new File([big], 'big.pdf', { type: 'application/pdf' }) }) })
    expect(tooBig.status).toBe(413)
  })

  it('serves file with private no-store and correct disposition; supports download and zip', async () => {
    const up = await (await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ filename: 'stamp.pdf' }) })).json()
    const res = await documentsApp.request(`/${up.id}`, { headers: { Authorization: `Bearer ${tokenUser1}` } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-disposition')).toContain('inline;')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(FAKE_PDF)

    const dl = await documentsApp.request(`/${up.id}?download=1`, { headers: { Authorization: `Bearer ${tokenUser1}` } })
    expect(dl.headers.get('content-disposition')).toContain('attachment;')

    // add second doc and download zip
    await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ filename: 'receipt2.pdf', title: 'R2' }) })
    const zipRes = await documentsApp.request('/download?entityType=weapon&entityId=10', { headers: { Authorization: `Bearer ${tokenUser1}` } })
    expect(zipRes.status).toBe(200)
    expect(zipRes.headers.get('content-type')).toBe('application/zip')
    const unzipped = unzipSync(new Uint8Array(await zipRes.arrayBuffer()))
    const names = Object.keys(unzipped)
    expect(names).toContain('stamp.pdf')
    expect(names).toContain('receipt2.pdf')
  })

  it('PATCH updates metadata and enforces sensitive-category wallet false; DELETE removes', async () => {
    const up = await (await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ title: 'Old', showInRangeWallet: true }) })).json()
    expect(up.showInRangeWallet).toBe(true)

    const patched = await (await documentsApp.request(`/${up.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenUser1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New', notes: 'n', category: 'passport_photo', showInRangeWallet: true }),
    })).json()
    expect(patched.title).toBe('New')
    expect(patched.category).toBe('passport_photo')
    expect(patched.showInRangeWallet).toBe(false)

    const del = await documentsApp.request(`/${up.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokenUser1}` } })
    expect(del.status).toBe(204)
    const after = await documentsApp.request(`/${up.id}`, { headers: { Authorization: `Bearer ${tokenUser1}` } })
    expect(after.status).toBe(404)
  })

  it('defaults user entityId to self for upload/list/download and locks EFT category on PATCH', async () => {
    const fd = new FormData()
    fd.set('entityType', 'user')
    fd.set('category', 'eft_fingerprints')
    fd.set('showInRangeWallet', 'true')
    fd.set('file', new File([new Uint8Array([0x31, 0x2e, 0x30, 0x30, 0x31])], 'prints.eft', { type: 'application/octet-stream' }))

    const upRes = await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: fd })
    expect(upRes.status).toBe(201)
    const eftDoc = await upRes.json()
    expect(eftDoc.entityId).toBe(1)
    expect(eftDoc.showInRangeWallet).toBe(false)

    const badPatch = await documentsApp.request(`/${eftDoc.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenUser1}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'other', showInRangeWallet: true }),
    })
    expect(badPatch.status).toBe(400)

    const list = await (await documentsApp.request('/?entityType=user', { headers: { Authorization: `Bearer ${tokenUser1}` } })).json()
    expect(list).toHaveLength(1)
  })

  it('lists all documents across entities via GET /documents/all', async () => {
    await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ entityType: 'weapon', entityId: 10, category: 'tax_stamp', filename: 'sbr.pdf' }) })
    await documentsApp.request('/', { method: 'POST', headers: { Authorization: `Bearer ${tokenUser1}` }, body: form({ entityType: 'user', entityId: 1, category: 'trust', filename: 'trust.pdf' }) })
    const allRes = await documentsApp.request('/all', { headers: { Authorization: `Bearer ${tokenUser1}` } })
    expect(allRes.status).toBe(200)
    const all = await allRes.json()
    expect(all).toHaveLength(2)
  })
})
