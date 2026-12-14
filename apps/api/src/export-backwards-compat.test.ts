import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import { readFileSync } from 'node:fs'

const JWT_SECRET = 'dev-secret'

// In-memory relational mock for export/import. Mirrors the mocking approach used by the
// existing export-maintenance/export-gear suites so the real route handlers run unmodified.
type Row = Record<string, any>
const tables: Record<string, Row[]> = {}
let seq = 100

const TABLE_NAMES = [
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
]

function resetTables() {
  seq = 100
  for (const name of TABLE_NAMES) tables[name] = []
}

function getTableName(t: any): string {
  for (const sym of Object.getOwnPropertySymbols(t)) {
    if (sym.toString().includes('Name')) return t[sym]
  }
  return String(t)
}

vi.mock('@ay-armory/db', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('@ay-armory/db')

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
            const param = chunks.find(
              (c: any) => c && typeof c === 'object' && 'value' in c && typeof c.value === 'number',
            )
            if (param) {
              const target = tables[name].find((r) => r.id === param.value)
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

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

const FIXTURE_DIR = new URL('./fixtures/backups/', import.meta.url)

const FIXTURES = {
  baseline: 'v1-0000-baseline.json',
  maintenance: 'v1-0001-maintenance.json',
  gear: 'v1-0002-weapon-gear.json',
  rangeDayGear: 'v1-0003-range-day-gear.json',
} as const

function loadFixture(file: string): any {
  return JSON.parse(readFileSync(new URL(file, FIXTURE_DIR), 'utf8'))
}

async function importBackup(payload: any, mode: 'replace' | 'merge') {
  const res = await exportApp.request('/import', {
    method: 'POST',
    headers: await authHeader(),
    body: JSON.stringify({ ...payload, mode }),
  })
  const json = await res.json()
  return { res, json }
}

async function exportBackup() {
  const res = await exportApp.request('/export', { headers: await authHeader() })
  const json = await res.json()
  return { res, json }
}

function collectionCounts(backup: any) {
  return {
    version: backup.version,
    weapons: backup.weapons?.length ?? 0,
    weaponCleanings: backup.weaponCleanings?.length ?? 0,
    weaponMaintenanceSchedules: backup.weaponMaintenanceSchedules?.length ?? 0,
    weaponMaintenanceLogs: backup.weaponMaintenanceLogs?.length ?? 0,
    weaponMagazines: backup.weaponMagazines?.length ?? 0,
    weaponAccessories: backup.weaponAccessories?.length ?? 0,
    ammoTypes: backup.ammoTypes?.length ?? 0,
    ammoTransactions: backup.ammoTransactions?.length ?? 0,
    ammoLedgerEntries: backup.ammoLedgerEntries?.length ?? 0,
    rangeDaySessions: backup.rangeDaySessions?.length ?? 0,
    rangeDayWeapons: backup.rangeDayWeapons?.length ?? 0,
    rangeDayStrings: backup.rangeDayStrings?.length ?? 0,
  }
}

// Import in replace mode, export, then re-import the exported backup and confirm the
// second export is structurally identical (a clean round-trip).
async function expectCleanRoundTrip(payload: any) {
  const first = await importBackup(payload, 'replace')
  expect(first.res.status).toBe(200)

  const firstExport = await exportBackup()
  expect(firstExport.res.status).toBe(200)
  expect(firstExport.json.version).toBe('1')

  const second = await importBackup(firstExport.json, 'replace')
  expect(second.res.status).toBe(200)

  const secondExport = await exportBackup()
  expect(secondExport.res.status).toBe(200)
  expect(collectionCounts(secondExport.json)).toEqual(collectionCounts(firstExport.json))

  return { first, firstExport, second, secondExport }
}

const CURRENT_EXPORT_KEYS = [
  'version',
  'exportedAt',
  'weapons',
  'weaponCleanings',
  'weaponMaintenanceSchedules',
  'weaponMaintenanceLogs',
  'weaponMagazines',
  'weaponAccessories',
  'ammoTypes',
  'ammoTransactions',
  'ammoLedgerEntries',
  'rangeDaySessions',
  'rangeDayWeapons',
  'rangeDayStrings',
]

describe('Backup backwards compatibility: era fixtures', () => {
  beforeEach(() => resetTables())

  it('guards the current GET /export keys so new collections must ship with a fixture', async () => {
    const { res, json } = await exportBackup()
    expect(res.status).toBe(200)
    expect(Object.keys(json).sort()).toEqual([...CURRENT_EXPORT_KEYS].sort())
    expect(json.version).toBe('1')
  })

  it('every golden fixture uses only known keys and covers its historical era', () => {
    const eras: {
      file: string
      missing: string[]
    }[] = [
      {
        file: FIXTURES.baseline,
        missing: [
          'weaponMaintenanceSchedules',
          'weaponMaintenanceLogs',
          'weaponMagazines',
          'weaponAccessories',
        ],
      },
      {
        file: FIXTURES.maintenance,
        missing: ['weaponMagazines', 'weaponAccessories'],
      },
      { file: FIXTURES.gear, missing: [] },
      { file: FIXTURES.rangeDayGear, missing: [] },
    ]

    for (const era of eras) {
      const fixture = loadFixture(era.file)
      expect(fixture.version).toBe('1')
      const keys = Object.keys(fixture)
      const unknown = keys.filter((k) => !CURRENT_EXPORT_KEYS.includes(k))
      expect(unknown, `${era.file} uses unknown backup keys`).toEqual([])
      for (const missing of era.missing) {
        expect(keys, `${era.file} should predate ${missing}`).not.toContain(missing)
      }
    }

    // Every current collection (except version/exportedAt) is represented by at least one fixture.
    const allFixtureKeys = new Set(
      Object.values(FIXTURES).flatMap((file) => Object.keys(loadFixture(file))),
    )
    for (const key of CURRENT_EXPORT_KEYS) {
      expect(allFixtureKeys.has(key), `no golden fixture covers ${key}`).toBe(true)
    }
  })
})

describe('Baseline (0000) backups', () => {
  beforeEach(() => resetTables())

  it('replace: imports legacy cleaning intervals, cleanings, ammo & range days, backfills maintenance', async () => {
    const fixture = loadFixture(FIXTURES.baseline)
    const first = await importBackup(fixture, 'replace')
    expect(first.res.status).toBe(200)

    expect(first.json.imported).toMatchObject({
      weapons: 2,
      weaponCleanings: 2,
      weaponMaintenanceSchedules: 2,
      weaponMaintenanceLogs: 2,
      weaponMagazines: 0,
      weaponAccessories: 0,
      ammoTypes: 2,
      rangeDaySessions: 1,
      transactions: 1,
    })

    // Weapons are queryable via the live DB.
    expect(tables.weapons).toHaveLength(2)
    const glock = tables.weapons.find((w) => w.name === 'Glock 19')!
    const shotgun = tables.weapons.find((w) => w.name === 'Remington 870')!
    expect(glock.cleaningIntervalRounds).toBe(500)
    expect(glock.cleaningIntervalDays).toBe(90)

    // Legacy intervals became "Cleaning" maintenance schedules.
    const glockSchedule = tables.weapon_maintenance_schedules.find(
      (s) => s.weaponId === glock.id && s.name === 'Cleaning',
    )!
    expect(glockSchedule).toBeTruthy()
    expect(glockSchedule.intervalRounds).toBe(500)
    expect(glockSchedule.intervalDays).toBe(90)
    const shotgunSchedule = tables.weapon_maintenance_schedules.find(
      (s) => s.weaponId === shotgun.id && s.name === 'Cleaning',
    )!
    expect(shotgunSchedule.intervalRounds).toBeNull()
    expect(shotgunSchedule.intervalDays).toBe(180)

    // Legacy weapon_cleanings became maintenance logs linked back to the legacy row.
    expect(tables.weapon_cleanings).toHaveLength(2)
    expect(tables.weapon_maintenance_logs).toHaveLength(2)
    const legacyRow = tables.weapon_cleanings.find((c) => c.roundCountAtCleaning === 500)!
    const backfilledLog = tables.weapon_maintenance_logs.find(
      (l) => l.roundCountAtMaintenance === 500,
    )!
    expect(backfilledLog.legacyCleaningId).toBe(legacyRow.id)
    expect(backfilledLog.title).toBe('Cleaning')
    expect(backfilledLog.scheduleId).toBe(glockSchedule.id)
    expect(backfilledLog.satisfiedScheduleIds).toEqual([glockSchedule.id])

    // Ammo + range-day graph landed.
    expect(tables.ammo_types).toHaveLength(2)
    expect(tables.ammo_transactions).toHaveLength(1)
    expect(tables.ammo_ledger_entries).toHaveLength(2)
    expect(tables.range_day_sessions).toHaveLength(1)
    expect(tables.range_day_weapons).toHaveLength(1)
    expect(tables.range_day_strings).toHaveLength(1)

    // Pre-rangeGear sessions import with a null gear plan.
    expect(tables.range_day_sessions[0].rangeGear).toBeNull()

    // The exported backup (now including derived maintenance data) re-imports cleanly.
    const firstExport = await exportBackup()
    expect(firstExport.res.status).toBe(200)
    expect(firstExport.json.version).toBe('1')
    expect(firstExport.json.weaponMaintenanceSchedules).toHaveLength(2)
    expect(firstExport.json.weaponMaintenanceLogs).toHaveLength(2)
    expect(firstExport.json.weaponMagazines).toHaveLength(0)
    expect(firstExport.json.weaponAccessories).toHaveLength(0)

    const second = await importBackup(firstExport.json, 'replace')
    expect(second.res.status).toBe(200)
    const secondExport = await exportBackup()
    expect(secondExport.res.status).toBe(200)
    expect(collectionCounts(secondExport.json)).toEqual(collectionCounts(firstExport.json))
  })

  it('merge: layers onto existing data without clobbering or crashing on missing optional fields', async () => {
    tables.weapons.push({
      id: 900,
      userId: 1,
      name: 'Existing Rifle',
      caliber: '.308',
      type: 'rifle',
      serialNumber: 'EXIST',
      initialRounds: 0,
    })
    tables.ammo_types.push({
      id: 901,
      userId: 1,
      name: 'Existing Ammo',
      caliber: '.308',
      grain: 168,
      brand: 'Hornady',
    })

    const { res, json } = await importBackup(loadFixture(FIXTURES.baseline), 'merge')
    expect(res.status).toBe(200)
    expect(json.imported.weapons).toBe(2)
    expect(json.imported.weaponMaintenanceSchedules).toBe(2)
    expect(json.imported.weaponMaintenanceLogs).toBe(2)

    // Existing records survive untouched.
    expect(tables.weapons).toHaveLength(3)
    const existing = tables.weapons.find((w) => w.id === 900)
    expect(existing).toMatchObject({ name: 'Existing Rifle', caliber: '.308' })
    expect(tables.ammo_types).toHaveLength(3)
    expect(tables.ammo_types.find((a) => a.id === 901)).toMatchObject({ name: 'Existing Ammo' })

    // Backfill still happened for the imported legacy weapons only.
    const importedWeaponIds = new Set(
      tables.weapons.filter((w) => w.id !== 900).map((w) => w.id),
    )
    const backfilledSchedules = tables.weapon_maintenance_schedules.filter((s) =>
      importedWeaponIds.has(s.weaponId),
    )
    expect(backfilledSchedules).toHaveLength(2)
    expect(
      tables.weapon_maintenance_schedules.some((s) => s.weaponId === 900),
    ).toBe(false)
  })
})

describe('Maintenance era (0001) backups', () => {
  beforeEach(() => resetTables())

  it('replace: imports schedules & logs with remapped supersedes/satisfied ids and no gear', async () => {
    const fixture = loadFixture(FIXTURES.maintenance)
    const { first } = await expectCleanRoundTrip(fixture)

    expect(first.json.imported).toMatchObject({
      weapons: 1,
      weaponMaintenanceSchedules: 2,
      weaponMaintenanceLogs: 1,
      weaponMagazines: 0,
      weaponAccessories: 0,
    })

    const weapon = tables.weapons[0]
    const field = tables.weapon_maintenance_schedules.find((s) => s.name === 'Field Clean')!
    const deep = tables.weapon_maintenance_schedules.find((s) => s.name === 'Deep Clean')!
    expect(field.weaponId).toBe(weapon.id)
    expect(deep.weaponId).toBe(weapon.id)
    expect(deep.supersedesScheduleIds).toEqual([field.id])

    const log = tables.weapon_maintenance_logs[0]
    expect(log.weaponId).toBe(weapon.id)
    expect(log.scheduleId).toBe(deep.id)
    expect(log.satisfiedScheduleIds).toEqual([field.id, deep.id])

    // Presence of maintenance arrays means legacy intervals are NOT auto-backfilled.
    expect(tables.weapon_maintenance_schedules.some((s) => s.name === 'Cleaning')).toBe(false)
    expect(tables.weapon_magazines).toHaveLength(0)
    expect(tables.weapon_accessories).toHaveLength(0)
  })

  it('merge: adds maintenance to existing data without removing existing schedules', async () => {
    tables.weapons.push({
      id: 900,
      userId: 1,
      name: 'Existing Pistol',
      caliber: '45 ACP',
      type: 'handgun',
      initialRounds: 0,
    })
    tables.weapon_maintenance_schedules.push({
      id: 910,
      weaponId: 900,
      userId: 1,
      name: 'Existing Schedule',
      afterFiring: false,
      intervalRounds: 250,
      intervalDays: null,
      instructions: null,
      baselineRounds: null,
      baselineAt: null,
      supersedesScheduleIds: [],
      sortOrder: 0,
    })

    const { res, json } = await importBackup(loadFixture(FIXTURES.maintenance), 'merge')
    expect(res.status).toBe(200)
    expect(json.imported.weaponMaintenanceSchedules).toBe(2)
    expect(json.imported.weaponMaintenanceLogs).toBe(1)

    expect(tables.weapons).toHaveLength(2)
    expect(tables.weapon_maintenance_schedules).toHaveLength(3)
    expect(
      tables.weapon_maintenance_schedules.find((s) => s.id === 910),
    ).toMatchObject({ name: 'Existing Schedule', weaponId: 900 })
  })
})

describe('Weapon gear era (0002) backups', () => {
  beforeEach(() => resetTables())

  it('replace: imports mounted, unmounted and unassigned gear and remaps weapon ids', async () => {
    const fixture = loadFixture(FIXTURES.gear)
    const { first } = await expectCleanRoundTrip(fixture)

    expect(first.json.imported).toMatchObject({
      weapons: 2,
      weaponMaintenanceSchedules: 1,
      weaponMaintenanceLogs: 1,
      weaponMagazines: 2,
      weaponAccessories: 3,
    })

    const staccato = tables.weapons.find((w) => w.name === 'Staccato P')!
    const ar = tables.weapons.find((w) => w.name === 'AR-15')!

    expect(tables.weapon_magazines).toHaveLength(2)
    expect(tables.weapon_magazines.every((m) => [staccato.id, ar.id].includes(m.weaponId))).toBe(
      true,
    )

    expect(tables.weapon_accessories).toHaveLength(3)
    const optic = tables.weapon_accessories.find((a) => a.name === 'Holosun 507C X2')!
    const holster = tables.weapon_accessories.find((a) => a.name === 'Safariland 6390RDS')!
    const safeLight = tables.weapon_accessories.find((a) => a.name === 'SureFire X300U-B')!

    // Mounted optic is attached.
    expect(optic.weaponId).toBe(staccato.id)
    expect(optic.mounted).toBe(true)
    // Unmounted accessory still belongs to a weapon.
    expect(holster.weaponId).toBe(staccato.id)
    expect(holster.mounted).toBe(false)
    // Unassigned/safe accessory keeps a null weapon id.
    expect(safeLight.weaponId).toBeNull()
    expect(safeLight.mounted).toBe(false)
  })

  it('merge: keeps existing gear and appends imported gear', async () => {
    tables.weapons.push({
      id: 900,
      userId: 1,
      name: 'Existing Pistol',
      caliber: '45 ACP',
      type: 'handgun',
      initialRounds: 0,
    })
    tables.weapon_magazines.push({
      id: 950,
      weaponId: 900,
      userId: 1,
      quantity: 2,
      capacity: 8,
      brand: 'Wilson',
      notes: 'Existing mags',
    })
    tables.weapon_accessories.push({
      id: 960,
      userId: 1,
      weaponId: 900,
      mounted: true,
      category: 'optic',
      name: 'Existing Optic',
      brand: 'Trijicon',
    })

    const { res, json } = await importBackup(loadFixture(FIXTURES.gear), 'merge')
    expect(res.status).toBe(200)
    expect(json.imported.weaponMagazines).toBe(2)
    expect(json.imported.weaponAccessories).toBe(3)

    expect(tables.weapons).toHaveLength(3)
    expect(tables.weapon_magazines).toHaveLength(3)
    expect(tables.weapon_magazines.find((m) => m.id === 950)).toMatchObject({
      brand: 'Wilson',
      weaponId: 900,
    })
    expect(tables.weapon_accessories).toHaveLength(4)
    expect(tables.weapon_accessories.find((a) => a.id === 960)).toMatchObject({
      name: 'Existing Optic',
      weaponId: 900,
    })
  })
})

describe('Range day gear era (0003) backups', () => {
  beforeEach(() => resetTables())

  it('replace: remaps the rangeGear packing plan and keeps legacy sessions gear-free', async () => {
    const fixture = loadFixture(FIXTURES.rangeDayGear)
    const { first } = await expectCleanRoundTrip(fixture)

    expect(first.json.imported).toMatchObject({
      weapons: 2,
      weaponMagazines: 1,
      weaponAccessories: 2,
      rangeDaySessions: 2,
      transactions: 1,
    })

    const staccato = tables.weapons.find((w) => w.name === 'Staccato P')!
    const ammo = tables.ammo_types.find((a) => a.name === 'Blazer Brass 124gr')!
    const mag = tables.weapon_magazines[0]
    const holster = tables.weapon_accessories.find((a) => a.name === 'Safariland 6390RDS')!
    const light = tables.weapon_accessories.find((a) => a.name === 'SureFire X300U-B')!

    const staged = tables.range_day_sessions.find((s) => s.note === 'Match prep')!
    expect(staged.status).toBe('staged')
    expect(staged.startedAt).toBeNull()
    expect(staged.stagedBag).toEqual([{ ammoTypeId: ammo.id, quantity: 200 }])
    expect(staged.rangeGear).toEqual({
      magazines: [
        { weaponId: staccato.id, magazineId: mag.id, label: '17rd OEM', quantity: 3, packed: true },
      ],
      accessories: [
        {
          weaponId: staccato.id,
          accessoryId: holster.id,
          name: 'Safariland 6390RDS',
          category: 'holster',
          mounted: false,
          packed: true,
        },
        {
          weaponId: null,
          accessoryId: light.id,
          name: 'SureFire X300U-B',
          category: 'light',
          mounted: false,
          packed: false,
        },
      ],
      essentials: [
        { id: 'eyes', label: 'Eye protection', packed: true },
        { id: 'ears', label: 'Ear protection', packed: false },
      ],
      packedWeaponIds: [staccato.id],
      packedAmmoIds: [ammo.id],
    })

    const legacy = tables.range_day_sessions.find(
      (s) => s.note === 'Legacy session without rangeGear',
    )!
    expect(legacy.rangeGear).toBeNull()
    expect(tables.range_day_weapons).toHaveLength(1)
    expect(tables.range_day_strings).toHaveLength(1)
  })

  it('merge: preserves existing sessions and imports gear-enabled sessions without collapsing them', async () => {
    tables.range_day_sessions.push({
      id: 900,
      userId: 1,
      note: 'Existing session',
      status: 'ended',
      startedAt: new Date('2025-01-01T09:00:00.000Z'),
      endedAt: new Date('2025-01-01T11:00:00.000Z'),
      stagedBag: null,
      rangeGear: null,
    })

    const { res, json } = await importBackup(loadFixture(FIXTURES.rangeDayGear), 'merge')
    expect(res.status).toBe(200)
    expect(json.imported.rangeDaySessions).toBe(2)

    expect(tables.range_day_sessions).toHaveLength(3)
    expect(tables.range_day_sessions.find((s) => s.id === 900)).toMatchObject({
      note: 'Existing session',
      rangeGear: null,
    })
    const staged = tables.range_day_sessions.find((s) => s.note === 'Match prep')!
    expect(staged.rangeGear?.magazines).toHaveLength(1)
    expect(staged.rangeGear?.essentials).toHaveLength(2)
  })
})

describe('Ammo UPC & boxSize (0006) backwards compatibility', () => {
  beforeEach(() => resetTables())

  it('legacy backups without upc/boxSize import cleanly with null defaults', async () => {
    const fixture = loadFixture(FIXTURES.baseline)
    const { res } = await importBackup(fixture, 'replace')
    expect(res.status).toBe(200)
    expect(tables.ammo_types).toHaveLength(2)
    for (const row of tables.ammo_types) {
      expect(row.upc).toBeNull()
      expect(row.boxSize).toBeNull()
    }
  })

  it('round-trips upc and boxSize on replace and avoids duplicate UPC collisions on merge', async () => {
    const payload = {
      version: '1',
      ammoTypes: [
        {
          id: 1,
          name: 'Blazer Brass 9mm 115gr',
          caliber: '9mm',
          grain: 115,
          brand: 'Blazer',
          upc: '076683520004',
          boxSize: 50,
        },
        {
          id: 2,
          name: 'Federal 5.56 M193',
          caliber: '5.56 NATO',
          grain: 55,
          brand: 'Federal',
          upc: '029465061500',
          boxSize: 20,
        },
      ],
    }

    const { secondExport } = await expectCleanRoundTrip(payload)
    const blazer = secondExport.json.ammoTypes.find((a: any) => a.name === 'Blazer Brass 9mm 115gr')
    expect(blazer.upc).toBe('076683520004')
    expect(blazer.boxSize).toBe(50)

    // Merge another backup containing a differently named ammo type with the same UPC:
    // import should succeed without crashing by clearing the conflicting UPC.
    const conflicting = {
      version: '1',
      ammoTypes: [
        {
          id: 99,
          name: 'Blazer Brass Alias',
          caliber: '9mm',
          grain: 115,
          brand: 'CCI',
          upc: '076683520004',
          boxSize: 50,
        },
      ],
    }
    const mergeRes = await importBackup(conflicting, 'merge')
    expect(mergeRes.res.status).toBe(200)
    const alias = tables.ammo_types.find((a) => a.name === 'Blazer Brass Alias')
    expect(alias).toBeTruthy()
    expect(alias?.upc).toBeNull()
    expect(alias?.boxSize).toBe(50)
  })
})
