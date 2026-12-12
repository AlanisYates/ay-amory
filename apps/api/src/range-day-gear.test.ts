import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import type { RangeDayGearPlan } from '@ay-armory/db'

const JWT_SECRET = 'dev-secret'

type AmmoTypeRow = {
  id: number; userId: number; name: string; caliber: string
  grain: number | null; brand: string | null; description: string | null
  createdAt: Date; updatedAt: Date
}
type TransactionRow = {
  id: number; userId: number; type: string; note: string | null
  occurredAt: Date; price: number | null; vendor: string | null
  rangeDaySessionId: number | null; createdAt: Date
}
type EntryRow = {
  id: number; transactionId: number; ammoTypeId: number; quantity: number
  location: string; isBalancing: boolean; weaponId: number | null; createdAt: Date
}
type SessionRow = {
  id: number; userId: number; note: string | null
  startedAt: Date | null; endedAt: Date | null
  status: string; stagedBag: { ammoTypeId: number; quantity: number }[] | null
  rangeGear: RangeDayGearPlan | null
}
type RangeDayWeaponRow = { sessionId: number; weaponId: number }

const _ammoTypes: AmmoTypeRow[] = []
const _transactions: TransactionRow[] = []
const _entries: EntryRow[] = []
const _sessions: SessionRow[] = []
const _rangeDayWeapons: RangeDayWeaponRow[] = []

vi.mock('./ammo-repository', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('./ammo-repository')
  return {
    ...actual,
    ammoRepository: {
      createAmmoType: vi.fn(async (data: any) => {
        const now = new Date()
        const row: AmmoTypeRow = {
          id: _ammoTypes.length + 1, userId: data.userId, name: data.name, caliber: data.caliber,
          grain: data.grain ?? null, brand: data.brand ?? null, description: data.description ?? null,
          createdAt: now, updatedAt: now,
        }
        _ammoTypes.push(row)
        return row
      }),
      getInventory: vi.fn(async (userId: number) =>
        _ammoTypes.filter(t => t.userId === userId).map(type => {
          const balance = _entries
            .filter(e => e.ammoTypeId === type.id && e.location === 'storage' && !e.isBalancing)
            .reduce((sum, e) => sum + e.quantity, 0)
          return { ...type, balance }
        }),
      ),
      createTransactionWithEntries: vi.fn(async (data: any) => {
        const now = new Date()
        const tx: TransactionRow = {
          id: _transactions.length + 1,
          userId: data.userId,
          type: data.type,
          note: data.note ?? null,
          occurredAt: new Date(data.occurredAt),
          price: data.price ?? null,
          vendor: data.vendor ?? null,
          rangeDaySessionId: data.rangeDaySessionId ?? null,
          createdAt: now,
        }
        _transactions.push(tx)
        const entryRecords: EntryRow[] = data.entries.map((e: any, i: number) => ({
          id: _entries.length + i + 1,
          transactionId: tx.id,
          ammoTypeId: e.ammoTypeId,
          quantity: e.quantity,
          location: e.location,
          isBalancing: e.isBalancing,
          weaponId: e.weaponId ?? null,
          createdAt: now,
        }))
        _entries.push(...entryRecords)
        return { ...tx, entries: entryRecords }
      }),
      createRangeDaySession: vi.fn(async (data: {
        userId: number
        note?: string | null
        staged?: boolean
        stagedBag?: { ammoTypeId: number; quantity: number }[]
        rangeGear?: RangeDayGearPlan | null
      }) => {
        const row: SessionRow = {
          id: _sessions.length + 1,
          userId: data.userId,
          note: data.note ?? null,
          status: data.staged ? 'staged' : 'active',
          startedAt: data.staged ? null : new Date(),
          endedAt: null,
          stagedBag: data.staged ? (data.stagedBag ?? []) : null,
          rangeGear: data.rangeGear ?? null,
        }
        _sessions.push(row)
        return row
      }),
      getRangeDaySession: vi.fn(async (id: number, userId: number) =>
        _sessions.find(s => s.id === id && s.userId === userId) ?? null,
      ),
      listRangeDaySessions: vi.fn(async (userId: number) =>
        _sessions.filter(s => s.userId === userId),
      ),
      listRangeDaySessionsWithSummary: vi.fn(async (userId: number) => {
        const userSessions = _sessions.filter(s => s.userId === userId)
        const sessionIds = new Set(userSessions.map(s => s.id))
        return actual.attachRangeDaySummaries(
          userSessions as any,
          _rangeDayWeapons
            .filter(rw => sessionIds.has(rw.sessionId))
            .map(rw => ({ sessionId: rw.sessionId, id: rw.weaponId, name: `Weapon #${rw.weaponId}`, caliber: '9mm' })),
          [],
          [],
        )
      }),
      startStagedSession: vi.fn(async (id: number) => {
        const s = _sessions.find(x => x.id === id)!
        s.startedAt = new Date()
        s.status = 'active'
        s.stagedBag = null
        // Intentionally preserve s.rangeGear!
        return s
      }),
      updateStagedSession: vi.fn(async (id: number, data: {
        note?: string | null
        weapons?: number[]
        ammo?: { ammoTypeId: number; quantity: number }[]
        rangeGear?: RangeDayGearPlan | null
      }) => {
        const s = _sessions.find(x => x.id === id)!
        if (data.note !== undefined) s.note = data.note
        if (data.ammo !== undefined) s.stagedBag = data.ammo
        if (data.rangeGear !== undefined) s.rangeGear = data.rangeGear
        if (data.weapons !== undefined) {
          for (let i = _rangeDayWeapons.length - 1; i >= 0; i--) {
            if (_rangeDayWeapons[i].sessionId === id) _rangeDayWeapons.splice(i, 1)
          }
          for (const w of data.weapons) _rangeDayWeapons.push({ sessionId: id, weaponId: w })
        }
        return s
      }),
      updateRangeDayGear: vi.fn(async (id: number, rangeGear: RangeDayGearPlan | null) => {
        const s = _sessions.find(x => x.id === id)!
        s.rangeGear = rangeGear
        return s
      }),
      endRangeDaySession: vi.fn(async (id: number) => {
        const s = _sessions.find(x => x.id === id)!
        s.endedAt = new Date()
        s.status = 'ended'
        return s
      }),
      createRangeDayWeapons: vi.fn(async (sessionId: number, weaponIds: number[]) => {
        for (const weaponId of weaponIds) _rangeDayWeapons.push({ sessionId, weaponId })
      }),
      listRangeDayWeapons: vi.fn(async (sessionId: number) =>
        _rangeDayWeapons
          .filter(r => r.sessionId === sessionId)
          .map(r => ({ id: r.weaponId, userId: 1, name: `Weapon #${r.weaponId}`, caliber: '9mm', type: 'handgun' })),
      ),
      getBagContents: vi.fn(async (sessionId: number) => {
        const txIds = new Set(_transactions.filter(t => t.rangeDaySessionId === sessionId).map(t => t.id))
        const byType = new Map<number, { ammoTypeId: number; taken: number; acquired: number; inBag: number }>()
        for (const e of _entries) {
          if (!txIds.has(e.transactionId) || e.location !== 'bag' || e.isBalancing) continue
          const cur = byType.get(e.ammoTypeId) ?? { ammoTypeId: e.ammoTypeId, taken: 0, acquired: 0, inBag: 0 }
          cur.taken += e.quantity
          cur.inBag += e.quantity
          byType.set(e.ammoTypeId, cur)
        }
        return [...byType.values()]
      }),
      listRangeDayStrings: vi.fn(async () => []),
      getGunLoaded: vi.fn(async () => new Map<string, number>()),
      getLastLoadAt: vi.fn(async () => new Map<string, string>()),
    },
  }
})

import ammoApp from './ammo'

async function authHeader(userId = 1) {
  const token = await sign({ sub: userId, email: 'shooter@example.com' }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

function seedAmmo(quantity = 500) {
  const now = new Date()
  const ammoType: AmmoTypeRow = {
    id: 1, userId: 1, name: 'Blazer Brass 124gr', caliber: '9mm',
    grain: 124, brand: 'CCI', description: null, createdAt: now, updatedAt: now,
  }
  _ammoTypes.push(ammoType)
  _transactions.push({
    id: 1, userId: 1, type: 'acquisition', note: null, occurredAt: now,
    price: null, vendor: null, rangeDaySessionId: null, createdAt: now,
  })
  _entries.push({
    id: 1, transactionId: 1, ammoTypeId: 1, quantity,
    location: 'storage', isBalancing: false, weaponId: null, createdAt: now,
  })
}

const sampleGear: RangeDayGearPlan = {
  magazines: [
    { weaponId: 10, magazineId: 101, label: '17rd OEM', quantity: 3, packed: false },
    { weaponId: 10, magazineId: 102, label: '20rd Staccato', quantity: 2, packed: false },
  ],
  accessories: [
    { weaponId: 10, accessoryId: 201, name: 'Holosun 507Comp', category: 'optic', mounted: true, packed: true },
    { weaponId: 10, accessoryId: 202, name: 'Safariland 6390RDS', category: 'holster', mounted: false, packed: false },
  ],
  essentials: [
    { id: 'eyes', label: 'Eye protection', packed: false },
    { id: 'ears', label: 'Ear protection', packed: false },
    { id: 'targets', label: 'Targets', packed: false },
  ],
  packedWeaponIds: [],
  packedAmmoIds: [],
}

describe('Range Day Gear & Packing Checklist API', () => {
  beforeEach(() => {
    _ammoTypes.length = 0
    _transactions.length = 0
    _entries.length = 0
    _sessions.length = 0
    _rangeDayWeapons.length = 0
    seedAmmo(500)
  })

  it('creates a staged range day with rangeGear and returns it on list & detail endpoints', async () => {
    const res = await ammoApp.request('/range-days', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify({
        staged: true,
        note: 'Burro Canyon',
        weapons: [10],
        ammo: [{ ammoTypeId: 1, quantity: 200 }],
        rangeGear: sampleGear,
      }),
    })
    expect(res.status).toBe(201)
    const created = await res.json()
    expect(created.status).toBe('staged')
    expect(created.rangeGear).toEqual(sampleGear)

    const listRes = await ammoApp.request('/range-days', { headers: await authHeader() })
    expect(listRes.status).toBe(200)
    const list = await listRes.json()
    expect(list).toHaveLength(1)
    expect(list[0].rangeGear).toEqual(sampleGear)

    const detailRes = await ammoApp.request(`/range-days/${created.id}`, { headers: await authHeader() })
    expect(detailRes.status).toBe(200)
    const detail = await detailRes.json()
    expect(detail.rangeGear).toEqual(sampleGear)
  })

  it('creates an active (immediate start) range day with rangeGear and supports null when omitted', async () => {
    const withGear = await ammoApp.request('/range-days', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify({
        note: 'Quick session',
        weapons: [10],
        ammo: [{ ammoTypeId: 1, quantity: 100 }],
        rangeGear: sampleGear,
      }),
    })
    expect(withGear.status).toBe(201)
    const s1 = await withGear.json()
    expect(s1.status).toBe('active')
    expect(s1.rangeGear).toEqual(sampleGear)

    const withoutGear = await ammoApp.request('/range-days', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify({
        note: 'Legacy session',
        weapons: [10],
        ammo: [{ ammoTypeId: 1, quantity: 50 }],
      }),
    })
    expect(withoutGear.status).toBe(201)
    const s2 = await withoutGear.json()
    expect(s2.rangeGear).toBeNull()
  })

  it('persists checklist updates via PATCH /range-days/:id/gear and preserves rangeGear across /start', async () => {
    const createRes = await ammoApp.request('/range-days', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify({
        staged: true,
        note: 'Saturday match',
        weapons: [10],
        ammo: [{ ammoTypeId: 1, quantity: 250 }],
        rangeGear: sampleGear,
      }),
    })
    const created = await createRes.json()

    // Check off items on the staged checklist via PATCH /:id/gear
    const updatedGear: RangeDayGearPlan = {
      ...sampleGear,
      magazines: sampleGear.magazines.map(m => m.magazineId === 101 ? { ...m, packed: true } : m),
      accessories: sampleGear.accessories.map(a => a.accessoryId === 202 ? { ...a, packed: true } : a),
      essentials: sampleGear.essentials.map(e => e.id === 'eyes' ? { ...e, packed: true } : e),
      packedWeaponIds: [10],
      packedAmmoIds: [1],
    }

    const gearRes = await ammoApp.request(`/range-days/${created.id}/gear`, {
      method: 'PATCH',
      headers: await authHeader(),
      body: JSON.stringify({ rangeGear: updatedGear }),
    })
    expect(gearRes.status).toBe(200)
    const afterGear = await gearRes.json()
    expect(afterGear.rangeGear).toEqual(updatedGear)

    // Start the staged session: stagedBag is cleared, rangeGear MUST be preserved
    const startRes = await ammoApp.request(`/range-days/${created.id}/start`, {
      method: 'POST',
      headers: await authHeader(),
    })
    expect(startRes.status).toBe(200)
    const started = await startRes.json()
    expect(started.status).toBe('active')
    expect(started.stagedBag).toBeNull()
    expect(started.rangeGear).toEqual(updatedGear)

    // PATCH /:id/gear still works on an active session (e.g. pack-up updates)
    const activeGearUpdate: RangeDayGearPlan = {
      ...updatedGear,
      essentials: updatedGear.essentials.map(e => ({ ...e, packed: true })),
    }
    const activePatchRes = await ammoApp.request(`/range-days/${created.id}/gear`, {
      method: 'PATCH',
      headers: await authHeader(),
      body: JSON.stringify({ rangeGear: activeGearUpdate }),
    })
    expect(activePatchRes.status).toBe(200)
    expect((await activePatchRes.json()).rangeGear.essentials.every((e: any) => e.packed)).toBe(true)

    // End the session, then PATCH /:id/gear returns 409
    const endRes = await ammoApp.request(`/range-days/${created.id}/end`, {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify({}),
    })
    expect(endRes.status).toBe(200)

    const endedPatchRes = await ammoApp.request(`/range-days/${created.id}/gear`, {
      method: 'PATCH',
      headers: await authHeader(),
      body: JSON.stringify({ rangeGear: activeGearUpdate }),
    })
    expect(endedPatchRes.status).toBe(409)
  })

  it('allows updating rangeGear alone or alongside note/ammo/weapons on PATCH /range-days/:id', async () => {
    const createRes = await ammoApp.request('/range-days', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify({
        staged: true,
        note: 'Practice',
        weapons: [10],
        ammo: [{ ammoTypeId: 1, quantity: 100 }],
      }),
    })
    const created = await createRes.json()
    expect(created.rangeGear).toBeNull()

    // Update rangeGear alone
    const patchOnlyGear = await ammoApp.request(`/range-days/${created.id}`, {
      method: 'PATCH',
      headers: await authHeader(),
      body: JSON.stringify({ rangeGear: sampleGear }),
    })
    expect(patchOnlyGear.status).toBe(200)
    expect((await patchOnlyGear.json()).rangeGear).toEqual(sampleGear)

    // Reject malformed rangeGear
    const badRes = await ammoApp.request(`/range-days/${created.id}/gear`, {
      method: 'PATCH',
      headers: await authHeader(),
      body: JSON.stringify({ rangeGear: 'not-an-object' }),
    })
    expect(badRes.status).toBe(400)
  })
})
