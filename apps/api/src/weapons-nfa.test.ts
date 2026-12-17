import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'

const JWT_SECRET = 'dev-secret'

let weapons: any[] = []
let accessories: any[] = []
let documents: any[] = []
let wSeq = 1
let aSeq = 1

vi.mock('./weapons-repository', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('./weapons-repository')
  return {
    ...actual,
    weaponsRepository: {
      listWeapons: vi.fn(async (userId: number) => weapons.filter(w => w.userId === userId)),
      createWeapon: vi.fn(async (data: any) => {
        const row = { id: wSeq++, createdAt: new Date(), updatedAt: new Date(), ...data }
        weapons.push(row)
        return row
      }),
      getWeapon: vi.fn(async (id: number, userId: number) => weapons.find(w => w.id === id && w.userId === userId) ?? null),
      updateWeapon: vi.fn(async (id: number, userId: number, data: any) => {
        const w = weapons.find(x => x.id === id && x.userId === userId)
        if (!w) return null
        Object.assign(w, data, { updatedAt: new Date() })
        return w
      }),
      deleteWeapon: vi.fn(async () => {}),
      getWeaponFiringTotals: vi.fn(async () => []),
      getMaintenanceSummary: vi.fn(async () => ({})),
      getGearSummary: vi.fn(async () => ({ magazinesByWeaponId: {}, accessoriesByWeaponId: {}, unassignedAccessories: [] })),
      listAllAccessories: vi.fn(async (userId: number) => accessories.filter(a => a.userId === userId)),
      createAccessory: vi.fn(async (data: any) => {
        const row = { id: aSeq++, createdAt: new Date(), updatedAt: new Date(), ...data }
        accessories.push(row)
        return row
      }),
      getAccessory: vi.fn(async (id: number, userId: number) => accessories.find(a => a.id === id && a.userId === userId) ?? null),
      updateAccessory: vi.fn(async (id: number, userId: number, data: any) => {
        const a = accessories.find(x => x.id === id && x.userId === userId)
        if (!a) return null
        Object.assign(a, data, { updatedAt: new Date() })
        return a
      }),
      deleteAccessory: vi.fn(async () => {}),
      listMagazines: vi.fn(async () => []),
      listWeaponAccessories: vi.fn(async () => []),
      getWeaponFiringHistory: vi.fn(async () => null),
      getWeaponMaintenance: vi.fn(async () => ({ schedules: [], logs: [] })),
      listCleanings: vi.fn(async () => []),
    },
  }
})

vi.mock('./documents-repository', () => ({
  documentsRepository: {
    getDocument: vi.fn(async (id: number, userId: number) => documents.find(d => d.id === id && d.userId === userId) ?? null),
  },
}))

import weaponsApp from './weapons'

async function authHeader(userId = 1) {
  const token = await sign({ sub: userId, email: `u${userId}@test.local`, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256')
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('Weapon/accessory purchase + NFA fields', () => {
  beforeEach(() => {
    weapons = []
    accessories = []
    documents = [{ id: 55, userId: 1, title: 'Trust' }]
    wSeq = 1
    aSeq = 1
  })

  it('creates and updates weapon with purchase/NFA fields and validates enums/trust ownership', async () => {
    const headers = await authHeader(1)
    const create = await weaponsApp.request('/', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'SBR',
        caliber: '5.56',
        type: 'rifle',
        purchasedAt: '2026-01-02T00:00:00.000Z',
        vendor: 'Dealer',
        purchasePriceCents: 150000,
        fflName: 'My FFL',
        fflTransferFeeCents: 3500,
        orderNumber: 'ORD-1',
        isNfa: true,
        nfaStatus: 'approved',
        nfaType: 'sbr',
        nfaFormType: 'form_1',
        nfaControlNumber: 'C123',
        nfaSubmittedAt: '2026-01-01T00:00:00.000Z',
        nfaApprovedAt: '2026-02-01T00:00:00.000Z',
        nfaRegistrationType: 'trust',
        nfaTrustDocumentId: 55,
        nfaEngravingText: 'MY TRUST',
        nfaBarrelLength: '10.3',
        nfaOverallLength: '26.5',
      }),
    })
    expect(create.status).toBe(201)
    const weapon = await create.json()
    expect(weapon.vendor).toBe('Dealer')
    expect(weapon.purchasePriceCents).toBe(150000)
    expect(weapon.isNfa).toBe(true)
    expect(weapon.nfaType).toBe('sbr')
    expect(weapon.nfaTrustDocumentId).toBe(55)

    const patch = await weaponsApp.request(`/${weapon.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ nfaStatus: 'pending', nfaTrustDocumentId: null }),
    })
    expect(patch.status).toBe(200)
    const updated = await patch.json()
    expect(updated.nfaStatus).toBe('pending')
    expect(updated.nfaTrustDocumentId).toBeNull()

    const badEnum = await weaponsApp.request(`/${weapon.id}`, { method: 'PATCH', headers, body: JSON.stringify({ nfaType: 'laser' }) })
    expect(badEnum.status).toBe(400)

    const badTrust = await weaponsApp.request(`/${weapon.id}`, { method: 'PATCH', headers, body: JSON.stringify({ nfaTrustDocumentId: 999 }) })
    expect(badTrust.status).toBe(400)
  })

  it('creates and updates accessory with purchase/NFA fields', async () => {
    const headers = await authHeader(1)
    // weapon 1 exists for accessory assignment path? createAccessory route checks getWeapon when weaponId provided; mock returns null
    const create = await weaponsApp.request('/accessories', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        category: 'suppressor',
        name: 'Rugged Obsidian',
        isNfa: true,
        nfaType: 'suppressor',
        nfaStatus: 'pending',
        nfaFormType: 'form_4',
        nfaRegistrationType: 'individual',
        purchasePriceCents: 90000,
      }),
    })
    expect(create.status).toBe(201)
    const acc = await create.json()
    expect(acc.isNfa).toBe(true)
    expect(acc.nfaType).toBe('suppressor')
    expect(acc.purchasePriceCents).toBe(90000)

    const patch = await weaponsApp.request(`/accessories/${acc.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ nfaStatus: 'approved', nfaApprovedAt: '2026-03-01T00:00:00.000Z' }),
    })
    expect(patch.status).toBe(200)
    const updated = await patch.json()
    expect(updated.nfaStatus).toBe('approved')
  })
})
