import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'

const JWT_SECRET = 'dev-secret'

type RangeRecord = Record<string, any>
let nextId = 1
const store: RangeRecord[] = []
const ownedDocIds = new Set<number>([101])

vi.mock('./ranges-repository', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('./ranges-repository')
  return {
    ...actual,
    rangesRepository: {
      listRanges: vi.fn(async (userId: number) =>
        store
          .filter((r) => r.userId === userId)
          .sort((a, b) => Number(b.isHome) - Number(a.isHome) || a.name.localeCompare(b.name) || a.id - b.id),
      ),
      getRange: vi.fn(async (id: number, userId: number) => store.find((r) => r.id === id && r.userId === userId) ?? null),
      verifyDocumentOwnership: vi.fn(async (_userId: number, docId: number) => ownedDocIds.has(docId)),
      createRange: vi.fn(async (input: any) => {
        if (input.isHome) {
          for (const r of store) if (r.userId === input.userId) r.isHome = false
        }
        const now = new Date()
        const row = {
          id: nextId++,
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
        }
        store.push(row)
        return row
      }),
      updateRange: vi.fn(async (id: number, userId: number, patch: any) => {
        const row = store.find((r) => r.id === id && r.userId === userId)
        if (!row) return null
        if (patch.isHome === true) {
          for (const r of store) if (r.userId === userId && r.id !== id) r.isHome = false
        }
        Object.assign(row, patch, { updatedAt: new Date() })
        return row
      }),
      deleteRange: vi.fn(async (id: number, userId: number) => {
        const idx = store.findIndex((r) => r.id === id && r.userId === userId)
        if (idx === -1) return false
        store.splice(idx, 1)
        return true
      }),
    },
  }
})

import app from './index'

async function tokenFor(sub = 1) {
  return sign({ sub, email: `u${sub}@test.com` }, JWT_SECRET)
}

describe('Saved Ranges & Membership Passes API', () => {
  beforeEach(() => {
    store.length = 0
    nextId = 1
  })

  it('creates, lists, updates, pins home range exclusively, and deletes ranges', async () => {
    const token = await tokenFor(1)

    const create1 = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Athena Gun Club',
        address: '10814 Katy Fwy, Houston, TX',
        phone: '(713) 461-5900',
        environment: 'indoor',
        isHome: true,
        ruleTags: ['no_steel_case', 'no_green_tip', 'nfa_allowed'],
        caliberLimits: 'Up to .308 Win, slugs only for shotgun',
        bookingUrl: 'https://athenagunclub.com/book',
        hours: 'Mon–Sun 10am–8pm',
        hasMembership: true,
        membershipTier: 'Executive',
        memberId: 'EX10226',
        barcodeFormat: 'code39',
        billingCycle: 'annual',
        membershipCostCents: 49900,
        autoRenew: true,
        renewalDate: '2027-01-15T00:00:00.000Z',
        waiverExpiresAt: '2027-02-01T00:00:00.000Z',
        perks: 'Free lane rentals + 2 guest passes/mo',
        cardPhotoDocumentId: 101,
      }),
    })
    expect(create1.status).toBe(201)
    const r1 = await create1.json()
    expect(r1.name).toBe('Athena Gun Club')
    expect(r1.isHome).toBe(true)
    expect(r1.memberId).toBe('EX10226')
    expect(r1.barcodeFormat).toBe('code39')
    expect(r1.ruleTags).toEqual(['no_steel_case', 'no_green_tip', 'nfa_allowed'])

    const create2 = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'American Shooting Centers',
        environment: 'outdoor',
        isHome: true,
        ruleTags: ['no_rapid_fire'],
      }),
    })
    expect(create2.status).toBe(201)
    const r2 = await create2.json()
    expect(r2.isHome).toBe(true)

    const listRes = await app.request('/ranges', {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(listRes.status).toBe(200)
    const listed = await listRes.json()
    expect(listed).toHaveLength(2)
    expect(listed[0].id).toBe(r2.id)
    expect(listed[0].isHome).toBe(true)
    expect(listed[1].id).toBe(r1.id)
    expect(listed[1].isHome).toBe(false)

    // Pin r1 back as home and update perks
    const patchRes = await app.request(`/ranges/${r1.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isHome: true, perks: 'Updated perks' }),
    })
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.isHome).toBe(true)
    expect(patched.perks).toBe('Updated perks')

    // Other user cannot read or delete user 1's range
    const otherToken = await tokenFor(2)
    const forbiddenGet = await app.request(`/ranges/${r1.id}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    })
    expect(forbiddenGet.status).toBe(404)

    const delRes = await app.request(`/ranges/${r2.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(delRes.status).toBe(204)
  })

  it('validates required fields, enums, bookingUrl, and document ownership', async () => {
    const token = await tokenFor(1)

    const missingName = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ environment: 'indoor' }),
    })
    expect(missingName.status).toBe(400)

    const badEnv = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', environment: 'underground' }),
    })
    expect(badEnv.status).toBe(400)

    const badBarcode = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', barcodeFormat: 'pdf417' }),
    })
    expect(badBarcode.status).toBe(400)

    const badUrl = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', bookingUrl: 'javascript:alert(1)' }),
    })
    expect(badUrl.status).toBe(400)

    const unownedDoc = await app.request('/ranges', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', cardPhotoDocumentId: 999 }),
    })
    expect(unownedDoc.status).toBe(400)
  })
})
