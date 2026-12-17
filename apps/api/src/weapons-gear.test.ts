import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import type { WeaponMagazine, WeaponAccessory } from './weapons-repository'

const JWT_SECRET = 'dev-secret'

let nextMagId = 1
let nextAccId = 1

const store = {
  weapons: new Map<number, any>(),
  magazines: new Map<number, WeaponMagazine>(),
  accessories: new Map<number, WeaponAccessory>(),
}

function resetStore() {
  nextMagId = 1
  nextAccId = 1
  store.weapons.clear()
  store.magazines.clear()
  store.accessories.clear()

  const now = new Date('2026-01-01T00:00:00Z')
  store.weapons.set(1, {
    id: 1, userId: 1, name: 'Glock 19', caliber: '9mm', type: 'handgun',
    serialNumber: null, notes: null, cleaningIntervalRounds: null, cleaningIntervalDays: null,
    initialRounds: 0, createdAt: now, updatedAt: now,
  })
  store.weapons.set(2, {
    id: 2, userId: 1, name: 'AR-15', caliber: '5.56', type: 'rifle',
    serialNumber: null, notes: null, cleaningIntervalRounds: null, cleaningIntervalDays: null,
    initialRounds: 0, createdAt: now, updatedAt: now,
  })
  store.weapons.set(3, {
    id: 3, userId: 2, name: 'Other User Pistol', caliber: '9mm', type: 'handgun',
    serialNumber: null, notes: null, cleaningIntervalRounds: null, cleaningIntervalDays: null,
    initialRounds: 0, createdAt: now, updatedAt: now,
  })
}

vi.mock('./weapons-repository', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('./weapons-repository')
  return {
    ...actual,
    weaponsRepository: {
      getWeapon: vi.fn(async (id: number, userId: number) => {
        const w = store.weapons.get(id)
        return w && w.userId === userId ? w : null
      }),
      getGearSummary: vi.fn(async (userId: number) => {
        const magazinesByWeaponId: Record<number, WeaponMagazine[]> = {}
        const accessoriesByWeaponId: Record<number, WeaponAccessory[]> = {}
        const unassignedAccessories: WeaponAccessory[] = []
        for (const w of store.weapons.values()) {
          if (w.userId === userId) {
            magazinesByWeaponId[w.id] = []
            accessoriesByWeaponId[w.id] = []
          }
        }
        for (const m of store.magazines.values()) {
          if (m.userId === userId) {
            if (!magazinesByWeaponId[m.weaponId]) magazinesByWeaponId[m.weaponId] = []
            magazinesByWeaponId[m.weaponId].push(m)
          }
        }
        for (const a of store.accessories.values()) {
          if (a.userId !== userId) continue
          if (a.weaponId == null) unassignedAccessories.push(a)
          else {
            if (!accessoriesByWeaponId[a.weaponId]) accessoriesByWeaponId[a.weaponId] = []
            accessoriesByWeaponId[a.weaponId].push(a)
          }
        }
        return { magazinesByWeaponId, accessoriesByWeaponId, unassignedAccessories }
      }),
      listMagazines: vi.fn(async (weaponId: number, userId: number) =>
        [...store.magazines.values()].filter(m => m.weaponId === weaponId && m.userId === userId),
      ),
      createMagazine: vi.fn(async (data: any) => {
        const now = new Date()
        const row: WeaponMagazine = {
          id: nextMagId++,
          weaponId: data.weaponId,
          userId: data.userId,
          quantity: data.quantity,
          capacity: data.capacity ?? null,
          brand: data.brand ?? null,
          notes: data.notes ?? null,
          createdAt: now,
          updatedAt: now,
        }
        store.magazines.set(row.id, row)
        return row
      }),
      updateMagazine: vi.fn(async (magId: number, weaponId: number, userId: number, patch: any) => {
        const existing = store.magazines.get(magId)
        if (!existing || existing.weaponId !== weaponId || existing.userId !== userId) return null
        const updated = { ...existing, ...patch, updatedAt: new Date() }
        store.magazines.set(magId, updated)
        return updated
      }),
      deleteMagazine: vi.fn(async (magId: number, weaponId: number, userId: number) => {
        const existing = store.magazines.get(magId)
        if (existing && existing.weaponId === weaponId && existing.userId === userId) {
          store.magazines.delete(magId)
        }
      }),
      listAllAccessories: vi.fn(async (userId: number) =>
        [...store.accessories.values()].filter(a => a.userId === userId),
      ),
      listWeaponAccessories: vi.fn(async (weaponId: number, userId: number) =>
        [...store.accessories.values()].filter(a => a.weaponId === weaponId && a.userId === userId),
      ),
      getAccessory: vi.fn(async (accessoryId: number, userId: number) => {
        const a = store.accessories.get(accessoryId)
        return a && a.userId === userId ? a : null
      }),
      createAccessory: vi.fn(async (data: any) => {
        const now = new Date()
        const row = {
          id: nextAccId++,
          userId: data.userId,
          weaponId: data.weaponId ?? null,
          mounted: data.weaponId != null ? (data.mounted ?? true) : false,
          category: data.category,
          name: data.name,
          brand: data.brand ?? null,
          serialNumber: data.serialNumber ?? null,
          batteryType: data.batteryType ?? null,
          notes: data.notes ?? null,
          createdAt: now,
          updatedAt: now,
        }
        store.accessories.set(row.id, row as WeaponAccessory)
        return row
      }),
      updateAccessory: vi.fn(async (accessoryId: number, userId: number, patch: any) => {
        const existing = store.accessories.get(accessoryId)
        if (!existing || existing.userId !== userId) return null
        const updated = { ...existing, ...patch, updatedAt: new Date() }
        store.accessories.set(accessoryId, updated)
        return updated
      }),
      deleteAccessory: vi.fn(async (accessoryId: number, userId: number) => {
        const existing = store.accessories.get(accessoryId)
        if (existing && existing.userId === userId) {
          store.accessories.delete(accessoryId)
        }
      }),
    },
  }
})

import weaponsApp from './weapons'

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('Weapon Magazines API', () => {
  beforeEach(() => resetStore())

  it('creates, lists, updates, and deletes magazines for a weapon', async () => {
    const headers = await authHeader(1)

    const createRes = await weaponsApp.request('/1/magazines', {
      method: 'POST',
      headers,
      body: JSON.stringify({ quantity: 4, capacity: 15, brand: ' OEM ', notes: 'Carry mags' }),
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json()
    expect(created).toMatchObject({
      weaponId: 1,
      userId: 1,
      quantity: 4,
      capacity: 15,
      brand: 'OEM',
      notes: 'Carry mags',
    })

    const listRes = await weaponsApp.request('/1/magazines', { headers })
    expect(listRes.status).toBe(200)
    const list = await listRes.json()
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(created.id)

    const patchRes = await weaponsApp.request(`/1/magazines/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ quantity: 6, capacity: null, notes: '+2 basepad' }),
    })
    expect(patchRes.status).toBe(200)
    const updated = await patchRes.json()
    expect(updated.quantity).toBe(6)
    expect(updated.capacity).toBeNull()
    expect(updated.notes).toBe('+2 basepad')

    const delRes = await weaponsApp.request(`/1/magazines/${created.id}`, {
      method: 'DELETE',
      headers,
    })
    expect(delRes.status).toBe(204)

    const afterList = await (await weaponsApp.request('/1/magazines', { headers })).json()
    expect(afterList).toHaveLength(0)
  })

  it('validates magazine quantity and capacity and enforces weapon ownership', async () => {
    const headers = await authHeader(1)

    // Invalid quantity values
    for (const badQty of [0, -2, 1.5, null, '', 'abc']) {
      const res = await weaponsApp.request('/1/magazines', {
        method: 'POST',
        headers,
        body: JSON.stringify({ quantity: badQty }),
      })
      expect(res.status).toBe(400)
    }

    // Invalid capacity values
    for (const badCap of [0, -10, 15.5, 'big']) {
      const res = await weaponsApp.request('/1/magazines', {
        method: 'POST',
        headers,
        body: JSON.stringify({ quantity: 2, capacity: badCap }),
      })
      expect(res.status).toBe(400)
    }

    // Another user's weapon returns 404
    const otherRes = await weaponsApp.request('/3/magazines', {
      method: 'POST',
      headers,
      body: JSON.stringify({ quantity: 2, capacity: 15 }),
    })
    expect(otherRes.status).toBe(404)
  })
})

describe('Weapon Accessories API & Gear Summary', () => {
  beforeEach(() => resetStore())

  it('creates assigned & unassigned accessories, reassigns between weapons and Safe, and deletes', async () => {
    const headers = await authHeader(1)

    // Create mounted optic on weapon 1
    const c1 = await weaponsApp.request('/accessories', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        weaponId: 1,
        category: 'OPTIC',
        name: 'Holosun 507C X2',
        brand: 'Holosun',
        batteryType: 'CR1632',
        notes: 'Zeroed @ 15 yds',
      }),
    })
    expect(c1.status).toBe(201)
    const optic = await c1.json()
    expect(optic).toMatchObject({
      weaponId: 1,
      mounted: true,
      category: 'optic',
      name: 'Holosun 507C X2',
      brand: 'Holosun',
      batteryType: 'CR1632',
    })

    // Unmount optic (still assigned to weapon 1 in rotation) then re-mount
    const unmountRes = await weaponsApp.request(`/accessories/${optic.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ mounted: false }),
    })
    expect(unmountRes.status).toBe(200)
    expect(await unmountRes.json()).toMatchObject({ weaponId: 1, mounted: false })

    const remountRes = await weaponsApp.request(`/accessories/${optic.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ mounted: true }),
    })
    expect(remountRes.status).toBe(200)
    expect(await remountRes.json()).toMatchObject({ weaponId: 1, mounted: true })

    // Create unassigned holster in Safe
    const c2 = await weaponsApp.request('/accessories', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        category: 'holster',
        name: 'Tenicor Certum3',
        brand: 'Tenicor',
      }),
    })
    expect(c2.status).toBe(201)
    const holster = await c2.json()
    expect(holster.weaponId).toBeNull()

    // GET /weapons/accessories returns both (and is not shadowed by /:id)
    const allRes = await weaponsApp.request('/accessories', { headers })
    expect(allRes.status).toBe(200)
    expect(await allRes.json()).toHaveLength(2)

    // GET /weapons/1/accessories returns only the optic
    const w1Res = await weaponsApp.request('/1/accessories', { headers })
    expect(w1Res.status).toBe(200)
    const w1Accs = await w1Res.json()
    expect(w1Accs).toHaveLength(1)
    expect(w1Accs[0].id).toBe(optic.id)

    // Move optic from weapon 1 -> weapon 2
    const moveRes = await weaponsApp.request(`/accessories/${optic.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ weaponId: 2 }),
    })
    expect(moveRes.status).toBe(200)
    expect((await moveRes.json()).weaponId).toBe(2)

    // Unassign optic -> Safe (weaponId: null)
    const unassignRes = await weaponsApp.request(`/accessories/${optic.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ weaponId: null }),
    })
    expect(unassignRes.status).toBe(200)
    expect((await unassignRes.json()).weaponId).toBeNull()

    // Attach holster from Safe -> weapon 1
    const attachRes = await weaponsApp.request(`/accessories/${holster.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ weaponId: 1 }),
    })
    expect(attachRes.status).toBe(200)
    expect((await attachRes.json()).weaponId).toBe(1)

    // Delete optic
    const delRes = await weaponsApp.request(`/accessories/${optic.id}`, {
      method: 'DELETE',
      headers,
    })
    expect(delRes.status).toBe(204)

    const remaining = await (await weaponsApp.request('/accessories', { headers })).json()
    expect(remaining).toHaveLength(1)
    expect(remaining[0].id).toBe(holster.id)
  })

  it('validates accessory fields and prevents cross-user weapon assignment', async () => {
    const headers = await authHeader(1)

    // Missing name
    const noName = await weaponsApp.request('/accessories', {
      method: 'POST',
      headers,
      body: JSON.stringify({ category: 'optic', name: '   ' }),
    })
    expect(noName.status).toBe(400)

    // Invalid category
    const badCat = await weaponsApp.request('/accessories', {
      method: 'POST',
      headers,
      body: JSON.stringify({ category: 'laser-beam', name: 'Bad Cat' }),
    })
    expect(badCat.status).toBe(400)

    // Assign to another user's weapon -> 404
    const foreignWeapon = await weaponsApp.request('/accessories', {
      method: 'POST',
      headers,
      body: JSON.stringify({ category: 'light', name: 'SureFire X300U-B', weaponId: 3 }),
    })
    expect(foreignWeapon.status).toBe(404)
  })

  it('GET /gear-summary returns magazinesByWeaponId, accessoriesByWeaponId, and unassignedAccessories', async () => {
    const h1 = await authHeader(1)
    const h2 = await authHeader(2, 'other@example.com')

    await weaponsApp.request('/1/magazines', {
      method: 'POST',
      headers: h1,
      body: JSON.stringify({ quantity: 4, capacity: 15, brand: 'OEM' }),
    })
    await weaponsApp.request('/accessories', {
      method: 'POST',
      headers: h1,
      body: JSON.stringify({ weaponId: 1, category: 'optic', name: 'Holosun 507C' }),
    })
    await weaponsApp.request('/accessories', {
      method: 'POST',
      headers: h1,
      body: JSON.stringify({ weaponId: null, category: 'light', name: 'SureFire X300U-B', batteryType: 'CR123A' }),
    })
    // User 2 data should not leak into user 1's summary
    await weaponsApp.request('/3/magazines', {
      method: 'POST',
      headers: h2,
      body: JSON.stringify({ quantity: 10, capacity: 17, brand: 'User2' }),
    })
    await weaponsApp.request('/accessories', {
      method: 'POST',
      headers: h2,
      body: JSON.stringify({ weaponId: null, category: 'sling', name: 'User2 Sling' }),
    })

    const res = await weaponsApp.request('/gear-summary', { headers: h1 })
    expect(res.status).toBe(200)
    const summary = await res.json()

    expect(summary.magazinesByWeaponId[1]).toHaveLength(1)
    expect(summary.magazinesByWeaponId[1][0].quantity).toBe(4)
    expect(summary.magazinesByWeaponId[2]).toEqual([])
    expect(summary.magazinesByWeaponId[3]).toBeUndefined()

    expect(summary.accessoriesByWeaponId[1]).toHaveLength(1)
    expect(summary.accessoriesByWeaponId[1][0].name).toBe('Holosun 507C')
    expect(summary.accessoriesByWeaponId[2]).toEqual([])

    expect(summary.unassignedAccessories).toHaveLength(1)
    expect(summary.unassignedAccessories[0].name).toBe('SureFire X300U-B')
  })
})
