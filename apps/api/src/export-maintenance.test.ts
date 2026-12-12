import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'

const JWT_SECRET = 'dev-secret'

// Track DB operations in an in-memory relational mock for export/import & backfill tests
type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
let seq = 100
const executedSql: string[] = []

function resetTables() {
  seq = 100
  executedSql.length = 0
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
  // Drizzle pgTable stores name on Symbol(drizzle:Name)
  for (const sym of Object.getOwnPropertySymbols(t)) {
    if (sym.toString().includes('Name')) return t[sym]
  }
  return String(t)
}

vi.mock('@ay-armory/db', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('@ay-armory/db')

  const mockDb = {
    execute: vi.fn(async (query: any) => {
      // Extract raw SQL string from drizzle sql.raw()
      const raw = query?.queryChunks?.[0]?.value?.[0] ?? String(query)
      executedSql.push(raw)
      return []
    }),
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
            // Find target id from eq(table.id, val)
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
import { backfillLegacyCleaningMaintenance } from './migrate'

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('Export & Import with weapon maintenance', () => {
  beforeEach(() => resetTables())

  it('GET /export includes weaponMaintenanceSchedules and weaponMaintenanceLogs', async () => {
    tables.weapons.push({ id: 1, userId: 1, name: 'Glock 19', caliber: '9mm', type: 'handgun' })
    tables.weapon_maintenance_schedules.push({
      id: 10, weaponId: 1, userId: 1, name: 'Field Clean', afterFiring: true,
      intervalRounds: null, intervalDays: null, supersedesScheduleIds: [], sortOrder: 0,
    })
    tables.weapon_maintenance_logs.push({
      id: 20, weaponId: 1, userId: 1, scheduleId: 10, title: 'Field Clean',
      satisfiedScheduleIds: [10], performedAt: new Date('2026-02-01'), roundCountAtMaintenance: 200,
    })

    const res = await exportApp.request('/export', { headers: await authHeader() })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.version).toBe('1')
    expect(body.weaponMaintenanceSchedules).toHaveLength(1)
    expect(body.weaponMaintenanceLogs).toHaveLength(1)
  })

  it('POST /import remaps weaponId, scheduleId, supersedesScheduleIds, and satisfiedScheduleIds', async () => {
    const backup = {
      version: '1',
      mode: 'replace',
      weapons: [
        { id: 1, name: 'Glock 19', caliber: '9mm', type: 'handgun', initialRounds: 50 },
      ],
      weaponMaintenanceSchedules: [
        { id: 10, weaponId: 1, name: 'Field Clean', afterFiring: true, supersedesScheduleIds: [], sortOrder: 0 },
        { id: 11, weaponId: 1, name: 'Deep Clean', afterFiring: false, intervalRounds: 1000, supersedesScheduleIds: [10], sortOrder: 1 },
      ],
      weaponMaintenanceLogs: [
        {
          id: 50,
          weaponId: 1,
          scheduleId: 11,
          title: 'Deep Clean',
          satisfiedScheduleIds: [10, 11],
          performedAt: '2026-02-15T12:00:00Z',
          roundCountAtMaintenance: 500,
          note: 'Full clean',
        },
      ],
      weaponCleanings: [],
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
      body: JSON.stringify(backup),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.imported.weapons).toBe(1)
    expect(json.imported.weaponMaintenanceSchedules).toBe(2)
    expect(json.imported.weaponMaintenanceLogs).toBe(1)

    const newWeapon = tables.weapons[0]
    const newField = tables.weapon_maintenance_schedules.find(s => s.name === 'Field Clean')!
    const newDeep = tables.weapon_maintenance_schedules.find(s => s.name === 'Deep Clean')!
    const newLog = tables.weapon_maintenance_logs[0]

    expect(newField.weaponId).toBe(newWeapon.id)
    expect(newDeep.weaponId).toBe(newWeapon.id)
    // Remapped from old ID 10 -> newField.id
    expect(newDeep.supersedesScheduleIds).toEqual([newField.id])
    // Log remapped to new IDs
    expect(newLog.weaponId).toBe(newWeapon.id)
    expect(newLog.scheduleId).toBe(newDeep.id)
    expect(newLog.satisfiedScheduleIds).toEqual([newField.id, newDeep.id])
  })

  it('POST /import backfills legacy v1 backups without maintenance arrays', async () => {
    const legacyBackup = {
      version: '1',
      mode: 'replace',
      weapons: [
        {
          id: 5,
          name: 'CZ 75',
          caliber: '9mm',
          type: 'handgun',
          cleaningIntervalRounds: 500,
          cleaningIntervalDays: 90,
        },
      ],
      weaponCleanings: [
        {
          id: 77,
          weaponId: 5,
          cleanedAt: '2026-01-10T10:00:00Z',
          roundCountAtCleaning: 250,
          note: 'Old cleaning log',
        },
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
    const json = await res.json()
    expect(json.imported.weaponMaintenanceSchedules).toBe(1)
    expect(json.imported.weaponMaintenanceLogs).toBe(1)

    const newWeapon = tables.weapons[0]
    const sched = tables.weapon_maintenance_schedules[0]
    const log = tables.weapon_maintenance_logs[0]
    const legacyCleaning = tables.weapon_cleanings[0]

    expect(sched.weaponId).toBe(newWeapon.id)
    expect(sched.name).toBe('Cleaning')
    expect(sched.intervalRounds).toBe(500)
    expect(sched.intervalDays).toBe(90)

    expect(log.weaponId).toBe(newWeapon.id)
    expect(log.title).toBe('Cleaning')
    expect(log.scheduleId).toBe(sched.id)
    expect(log.satisfiedScheduleIds).toEqual([sched.id])
    expect(log.roundCountAtMaintenance).toBe(250)
    expect(log.note).toBe('Old cleaning log')
    expect(log.legacyCleaningId).toBe(legacyCleaning.id)
  })
})

describe('backfillLegacyCleaningMaintenance idempotency', () => {
  beforeEach(() => resetTables())

  it('uses idempotent NOT EXISTS guards on schedules and legacy_cleaning_id', async () => {
    await backfillLegacyCleaningMaintenance()
    await backfillLegacyCleaningMaintenance()

    expect(executedSql).toHaveLength(4)
    // Statement 1: backfill schedules only when weapon has no maintenance schedules yet
    expect(executedSql[0]).toContain('INSERT INTO "weapon_maintenance_schedules"')
    expect(executedSql[0]).toContain('NOT EXISTS')
    expect(executedSql[0]).toContain('weapon_maintenance_schedules')
    // Statement 2: backfill logs only when legacy_cleaning_id not yet present
    expect(executedSql[1]).toContain('INSERT INTO "weapon_maintenance_logs"')
    expect(executedSql[1]).toContain('NOT EXISTS')
    expect(executedSql[1]).toContain('legacy_cleaning_id')
  })
})
