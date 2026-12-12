import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'

const JWT_SECRET = 'dev-secret'

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
const deleteOrder: string[] = []
let seq = 100

function resetTables() {
  seq = 100
  deleteOrder.length = 0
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
        return {
          where: () => Promise.resolve(rows()),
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
              const target = tables[name].find(r => r.id === param.value)
              if (target) Object.assign(target, patch)
            }
            return Promise.resolve([])
          },
        }),
      }
    }),
    delete: vi.fn((table: any) => {
      const name = getTableName(table)
      return {
        where: () => {
          deleteOrder.push(name)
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

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('Export & Import with weapon magazines and accessories', () => {
  beforeEach(() => resetTables())

  it('GET /export includes weaponMagazines and weaponAccessories', async () => {
    tables.weapons.push({ id: 1, userId: 1, name: 'Glock 19', caliber: '9mm', type: 'handgun' })
    tables.weapon_magazines.push({
      id: 10, weaponId: 1, userId: 1, quantity: 4, capacity: 15, brand: 'OEM', notes: 'Carry',
    })
    tables.weapon_accessories.push(
      { id: 20, userId: 1, weaponId: 1, category: 'optic', name: 'Holosun 507C', brand: 'Holosun', batteryType: 'CR1632' },
      { id: 21, userId: 1, weaponId: null, category: 'holster', name: 'Tenicor Certum3', brand: 'Tenicor', batteryType: null },
    )

    const res = await exportApp.request('/export', { headers: await authHeader() })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.version).toBe('1')
    expect(body.weaponMagazines).toHaveLength(1)
    expect(body.weaponAccessories).toHaveLength(2)
  })

  it('POST /import round-trips magazines & accessories, remaps weaponId, preserves null, and deletes in FK order on replace', async () => {
    tables.weapons.push({ id: 999, userId: 1, name: 'Old Gun', caliber: '9mm', type: 'handgun' })
    tables.weapon_magazines.push({ id: 998, weaponId: 999, userId: 1, quantity: 1 })
    tables.weapon_accessories.push({ id: 997, weaponId: 999, userId: 1, category: 'optic', name: 'Old Optic' })

    const backup = {
      version: '1',
      mode: 'replace',
      weapons: [
        { id: 5, name: 'Glock 19', caliber: '9mm', type: 'handgun', initialRounds: 0 },
      ],
      weaponMagazines: [
        { id: 10, weaponId: 5, quantity: 4, capacity: 15, brand: 'OEM', notes: 'Carry mags' },
        { id: 11, weaponId: 5, quantity: 2, capacity: 17, brand: 'Mec-Gar', notes: null },
      ],
      weaponAccessories: [
        { id: 20, weaponId: 5, category: 'optic', name: 'Holosun 507C X2', brand: 'Holosun', batteryType: 'CR1632', notes: 'Zeroed @ 15 yds' },
        { id: 21, weaponId: null, category: 'light', name: 'SureFire X300U-B', brand: 'SureFire', batteryType: 'CR123A', notes: 'In safe' },
      ],
    }

    const res = await exportApp.request('/import', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify(backup),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.imported.weapons).toBe(1)
    expect(body.imported.weaponMagazines).toBe(2)
    expect(body.imported.weaponAccessories).toBe(2)

    // Verify FK-safe delete order in replace mode: magazines & accessories deleted BEFORE weapons
    const idxMags = deleteOrder.indexOf('weapon_magazines')
    const idxAccs = deleteOrder.indexOf('weapon_accessories')
    const idxWeapons = deleteOrder.indexOf('weapons')
    expect(idxMags).toBeGreaterThanOrEqual(0)
    expect(idxAccs).toBeGreaterThanOrEqual(0)
    expect(idxWeapons).toBeGreaterThan(idxMags)
    expect(idxWeapons).toBeGreaterThan(idxAccs)

    // Verify remapped weaponId
    expect(tables.weapons).toHaveLength(1)
    const newWeaponId = tables.weapons[0].id
    expect(newWeaponId).not.toBe(5)

    expect(tables.weapon_magazines).toHaveLength(2)
    expect(tables.weapon_magazines.every(m => m.weaponId === newWeaponId)).toBe(true)

    expect(tables.weapon_accessories).toHaveLength(2)
    const mounted = tables.weapon_accessories.find(a => a.name === 'Holosun 507C X2')
    const safeItem = tables.weapon_accessories.find(a => a.name === 'SureFire X300U-B')
    expect(mounted?.weaponId).toBe(newWeaponId)
    expect(safeItem?.weaponId).toBeNull()
  })

  it('POST /import remains backward-compatible with legacy v1 backups omitting magazines & accessories', async () => {
    const legacyBackup = {
      version: '1',
      mode: 'merge',
      weapons: [
        { id: 1, name: 'CZ P-10C', caliber: '9mm', type: 'handgun' },
      ],
      ammoTypes: [],
      ammoTransactions: [],
      ammoLedgerEntries: [],
      rangeDaySessions: [],
      rangeDayWeapons: [],
      rangeDayStrings: [],
    }

    const res = await exportApp.request('/import', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify(legacyBackup),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.imported.weapons).toBe(1)
    expect(body.imported.weaponMagazines).toBe(0)
    expect(body.imported.weaponAccessories).toBe(0)
    expect(tables.weapon_magazines).toHaveLength(0)
    expect(tables.weapon_accessories).toHaveLength(0)
  })

  it('round-trips rangeDaySessions.rangeGear on export & import with ID remapping and stays compatible with legacy sessions', async () => {
    const backup = {
      version: '1',
      mode: 'replace',
      weapons: [
        { id: 5, name: 'Staccato P', caliber: '9mm', type: 'handgun', initialRounds: 0 },
      ],
      ammoTypes: [
        { id: 7, name: 'Blazer Brass 124gr', caliber: '9mm', grain: 124, brand: 'CCI' },
      ],
      weaponMagazines: [
        { id: 10, weaponId: 5, quantity: 4, capacity: 17, brand: 'OEM', notes: null },
      ],
      weaponAccessories: [
        { id: 20, weaponId: 5, mounted: false, category: 'holster', name: 'Safariland 6390RDS', brand: 'Safariland' },
        { id: 21, weaponId: null, mounted: false, category: 'other', name: 'Shot Timer', brand: 'CED' },
      ],
      rangeDaySessions: [
        {
          id: 30,
          note: 'Match prep',
          status: 'staged',
          startedAt: null,
          endedAt: null,
          stagedBag: [{ ammoTypeId: 7, quantity: 200 }],
          rangeGear: {
            magazines: [{ weaponId: 5, magazineId: 10, label: '17rd OEM', quantity: 3, packed: true }],
            accessories: [
              { weaponId: 5, accessoryId: 20, name: 'Safariland 6390RDS', category: 'holster', mounted: false, packed: true },
              { weaponId: null, accessoryId: 21, name: 'Shot Timer', category: 'other', mounted: false, packed: false },
            ],
            essentials: [
              { id: 'eyes', label: 'Eye protection', packed: true },
              { id: 'ears', label: 'Ear protection', packed: false },
            ],
            packedWeaponIds: [5],
            packedAmmoIds: [7],
          },
        },
        {
          id: 31,
          note: 'Legacy session without rangeGear',
          startedAt: '2026-01-10T10:00:00.000Z',
          endedAt: '2026-01-10T12:00:00.000Z',
        },
      ],
    }

    const importRes = await exportApp.request('/import', {
      method: 'POST',
      headers: await authHeader(),
      body: JSON.stringify(backup),
    })
    expect(importRes.status).toBe(200)

    const newWeaponId = tables.weapons[0].id
    const newAmmoTypeId = tables.ammo_types[0].id
    const newMagId = tables.weapon_magazines[0].id
    const newHolsterId = tables.weapon_accessories.find(a => a.name === 'Safariland 6390RDS')!.id
    const newTimerId = tables.weapon_accessories.find(a => a.name === 'Shot Timer')!.id

    expect(newWeaponId).not.toBe(5)
    expect(newAmmoTypeId).not.toBe(7)

    const stagedSession = tables.range_day_sessions.find(s => s.note === 'Match prep')
    expect(stagedSession?.status).toBe('staged')
    expect(stagedSession?.startedAt).toBeNull()
    expect(stagedSession?.stagedBag).toEqual([{ ammoTypeId: newAmmoTypeId, quantity: 200 }])
    expect(stagedSession?.rangeGear).toEqual({
      magazines: [{ weaponId: newWeaponId, magazineId: newMagId, label: '17rd OEM', quantity: 3, packed: true }],
      accessories: [
        { weaponId: newWeaponId, accessoryId: newHolsterId, name: 'Safariland 6390RDS', category: 'holster', mounted: false, packed: true },
        { weaponId: null, accessoryId: newTimerId, name: 'Shot Timer', category: 'other', mounted: false, packed: false },
      ],
      essentials: [
        { id: 'eyes', label: 'Eye protection', packed: true },
        { id: 'ears', label: 'Ear protection', packed: false },
      ],
      packedWeaponIds: [newWeaponId],
      packedAmmoIds: [newAmmoTypeId],
    })

    const legacySession = tables.range_day_sessions.find(s => s.note === 'Legacy session without rangeGear')
    expect(legacySession?.rangeGear).toBeNull()

    // Export also preserves rangeGear
    const exportRes = await exportApp.request('/export', { headers: await authHeader() })
    expect(exportRes.status).toBe(200)
    const exported = await exportRes.json()
    const exportedStaged = exported.rangeDaySessions.find((s: any) => s.note === 'Match prep')
    expect(exportedStaged.rangeGear).toEqual(stagedSession?.rangeGear)
  })
})
