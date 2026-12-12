import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'

const JWT_SECRET = 'dev-secret'

type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
let seq = 100

function resetTables() {
  seq = 100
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

function extractNumbers(cond: any): number[] {
  const nums: number[] = []
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if ('value' in node && typeof node.value === 'number') {
      nums.push(node.value)
      return
    }
    if (Array.isArray(node.queryChunks)) {
      for (const ch of node.queryChunks) visit(ch)
    }
  }
  visit(cond)
  return nums
}

vi.mock('@ay-armory/db', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('@ay-armory/db')

  const mockDb = {
    select: vi.fn(() => ({
      from: (table: any) => {
        const name = getTableName(table)
        return {
          where: (cond: any) => {
            const rows = [...(tables[name] ?? [])]
            if (name === 'weapons') {
              const nums = extractNumbers(cond)
              if (nums.length === 2) {
                return Promise.resolve(rows.filter(r => r.id === nums[0] && r.userId === nums[1]))
              }
              if (nums.length === 1) {
                return Promise.resolve(rows.filter(r => r.userId === nums[0]))
              }
            }
            return Promise.resolve(rows)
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
            const nums = extractNumbers(cond)
            let updated: Row[] = []
            if (name === 'weapons' && nums.length >= 2) {
              const target = tables[name].find(r => r.id === nums[0] && r.userId === nums[1])
              if (target) {
                Object.assign(target, patch)
                updated = [target]
              }
            }
            const p = Promise.resolve(updated) as any
            p.returning = () => Promise.resolve(updated)
            return p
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

import weaponsApp from './weapons'
import exportApp from './export'

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('Weapon brand CRUD', () => {
  beforeEach(() => resetTables())

  it('creates a weapon with brand (trimmed), reads it back, updates brand, and clears brand to null', async () => {
    const headers = await authHeader(1)

    const createRes = await weaponsApp.request('/', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'G19 Gen 5',
        brand: '  Glock  ',
        caliber: '9mm',
        type: 'handgun',
      }),
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json()
    expect(created.brand).toBe('Glock')

    const listRes = await weaponsApp.request('/', { headers })
    expect(listRes.status).toBe(200)
    const list = await listRes.json()
    expect(list).toHaveLength(1)
    expect(list[0].brand).toBe('Glock')

    const getRes = await weaponsApp.request(`/${created.id}`, { headers })
    expect(getRes.status).toBe(200)
    expect((await getRes.json()).brand).toBe('Glock')

    const patchRes = await weaponsApp.request(`/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ brand: '  Shadow Systems  ' }),
    })
    expect(patchRes.status).toBe(200)
    expect((await patchRes.json()).brand).toBe('Shadow Systems')

    const clearRes = await weaponsApp.request(`/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ brand: '   ' }),
    })
    expect(clearRes.status).toBe(200)
    expect((await clearRes.json()).brand).toBeNull()
  })

  it('defaults brand to null when omitted on create', async () => {
    const headers = await authHeader(1)
    const res = await weaponsApp.request('/', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Custom Build AR',
        caliber: '5.56 NATO',
        type: 'rifle',
      }),
    })
    expect(res.status).toBe(201)
    const created = await res.json()
    expect(created.brand).toBeNull()
  })
})

describe('Export & Import weapon brand backwards compatibility', () => {
  beforeEach(() => resetTables())

  it('exports weapon brand and round-trips it on import', async () => {
    const headers = await authHeader(1)
    tables.weapons.push({
      id: 1,
      userId: 1,
      name: 'P365XL',
      brand: 'Sig Sauer',
      caliber: '9mm',
      type: 'handgun',
      serialNumber: 'SN123',
      notes: null,
      cleaningIntervalRounds: null,
      cleaningIntervalDays: null,
      initialRounds: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const expRes = await exportApp.request('/export', { headers })
    expect(expRes.status).toBe(200)
    const exported = await expRes.json()
    expect(exported.weapons).toHaveLength(1)
    expect(exported.weapons[0].brand).toBe('Sig Sauer')

    const impRes = await exportApp.request('/import', {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'replace', data: exported }),
    })
    expect(impRes.status).toBe(200)
    expect(tables.weapons).toHaveLength(1)
    expect(tables.weapons[0].brand).toBe('Sig Sauer')
  })

  it('imports legacy v1 backup without brand field cleanly as brand: null', async () => {
    const headers = await authHeader(1)
    const legacyBackup = {
      version: '1',
      weapons: [
        { id: 42, name: 'Glock 19', caliber: '9mm', type: 'handgun', initialRounds: 100 },
      ],
    }

    const impRes = await exportApp.request('/import', {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'replace', data: legacyBackup }),
    })
    expect(impRes.status).toBe(200)
    expect(tables.weapons).toHaveLength(1)
    expect(tables.weapons[0].name).toBe('Glock 19')
    expect(tables.weapons[0].brand).toBeNull()
  })
})
