import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import {
  expandSatisfiedScheduleIds,
  computeScheduleStatus,
  type WeaponMaintenanceSchedule,
  type WeaponMaintenanceLog,
} from './weapons-repository'

const JWT_SECRET = 'dev-secret'

// Stateful in-memory store for route tests
let nextSchedId = 1
let nextLogId = 1
let nextCleaningId = 1
const store = {
  weapons: new Map<number, any>(),
  schedules: new Map<number, WeaponMaintenanceSchedule>(),
  logs: new Map<number, WeaponMaintenanceLog>(),
  cleanings: new Map<number, any>(),
  firingTotals: new Map<number, number>(),
}

function resetStore() {
  nextSchedId = 1
  nextLogId = 1
  nextCleaningId = 1
  store.weapons.clear()
  store.schedules.clear()
  store.logs.clear()
  store.cleanings.clear()
  store.firingTotals.clear()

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
  store.firingTotals.set(1, 350)
  store.firingTotals.set(2, 0)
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
      getWeaponFiringHistory: vi.fn(async (id: number, userId: number) => {
        const w = store.weapons.get(id)
        if (!w || w.userId !== userId) return null
        return { weapon: w, totalRounds: store.firingTotals.get(id) ?? 0, byAmmoType: [], sessions: [] }
      }),
      getMaintenanceSummary: vi.fn(async (userId: number) => {
        const res: Record<number, { schedules: WeaponMaintenanceSchedule[]; logs: WeaponMaintenanceLog[] }> = {}
        for (const w of store.weapons.values()) {
          if (w.userId === userId) res[w.id] = { schedules: [], logs: [] }
        }
        for (const s of store.schedules.values()) {
          if (s.userId === userId && res[s.weaponId]) res[s.weaponId].schedules.push(s)
        }
        for (const l of store.logs.values()) {
          if (l.userId === userId && res[l.weaponId]) res[l.weaponId].logs.push(l)
        }
        return res
      }),
      getWeaponMaintenance: vi.fn(async (weaponId: number, userId: number) => ({
        schedules: [...store.schedules.values()]
          .filter(s => s.weaponId === weaponId && s.userId === userId)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
        logs: [...store.logs.values()]
          .filter(l => l.weaponId === weaponId && l.userId === userId)
          .sort((a, b) => new Date(b.performedAt).getTime() - new Date(a.performedAt).getTime() || b.id - a.id),
      })),
      listMaintenanceSchedules: vi.fn(async (weaponId: number, userId: number) =>
        [...store.schedules.values()]
          .filter(s => s.weaponId === weaponId && s.userId === userId)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
      ),
      createMaintenanceSchedule: vi.fn(async (data: any) => {
        const now = new Date()
        const row: WeaponMaintenanceSchedule = {
          id: nextSchedId++,
          weaponId: data.weaponId,
          userId: data.userId,
          name: data.name,
          afterFiring: Boolean(data.afterFiring),
          intervalRounds: data.intervalRounds ?? null,
          intervalDays: data.intervalDays ?? null,
          instructions: data.instructions ?? null,
          baselineRounds: data.baselineRounds ?? null,
          baselineAt: data.baselineAt ?? null,
          supersedesScheduleIds: data.supersedesScheduleIds ?? [],
          sortOrder: data.sortOrder ?? 0,
          createdAt: now,
          updatedAt: now,
        }
        store.schedules.set(row.id, row)
        return row
      }),
      updateMaintenanceSchedule: vi.fn(async (scheduleId: number, weaponId: number, userId: number, patch: any) => {
        const existing = store.schedules.get(scheduleId)
        if (!existing || existing.weaponId !== weaponId || existing.userId !== userId) return null
        const updated = { ...existing, ...patch, updatedAt: new Date() }
        store.schedules.set(scheduleId, updated)
        return updated
      }),
      deleteMaintenanceSchedule: vi.fn(async (scheduleId: number, weaponId: number, userId: number) => {
        const existing = store.schedules.get(scheduleId)
        if (existing && existing.weaponId === weaponId && existing.userId === userId) {
          store.schedules.delete(scheduleId)
          for (const s of store.schedules.values()) {
            if (s.weaponId === weaponId && s.supersedesScheduleIds.includes(scheduleId)) {
              s.supersedesScheduleIds = s.supersedesScheduleIds.filter(id => id !== scheduleId)
            }
          }
          for (const l of store.logs.values()) {
            if (l.scheduleId === scheduleId) l.scheduleId = null
          }
        }
      }),
      listMaintenanceLogs: vi.fn(async (weaponId: number, userId: number) =>
        [...store.logs.values()].filter(l => l.weaponId === weaponId && l.userId === userId),
      ),
      createMaintenanceLog: vi.fn(async (data: any) => {
        const row: WeaponMaintenanceLog = {
          id: nextLogId++,
          weaponId: data.weaponId,
          userId: data.userId,
          scheduleId: data.scheduleId ?? null,
          title: data.title,
          satisfiedScheduleIds: data.satisfiedScheduleIds ?? [],
          performedAt: data.performedAt ?? new Date(),
          roundCountAtMaintenance: data.roundCountAtMaintenance,
          note: data.note ?? null,
          legacyCleaningId: data.legacyCleaningId ?? null,
          createdAt: new Date(),
        }
        store.logs.set(row.id, row)
        return row
      }),
      deleteMaintenanceLog: vi.fn(async (logId: number, weaponId: number, userId: number) => {
        const existing = store.logs.get(logId)
        if (existing && existing.weaponId === weaponId && existing.userId === userId) {
          store.logs.delete(logId)
        }
      }),
      listCleanings: vi.fn(async (weaponId: number, userId: number) =>
        [...store.cleanings.values()].filter(c => c.weaponId === weaponId && c.userId === userId),
      ),
      createCleaning: vi.fn(async (data: any) => {
        const row = {
          id: nextCleaningId++,
          weaponId: data.weaponId,
          userId: data.userId,
          cleanedAt: data.cleanedAt ?? new Date(),
          roundCountAtCleaning: data.roundCountAtCleaning,
          note: data.note ?? null,
          createdAt: new Date(),
        }
        store.cleanings.set(row.id, row)
        return row
      }),
      deleteCleaning: vi.fn(async (id: number) => { store.cleanings.delete(id) }),
    },
  }
})

import app from './index'

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('expandSatisfiedScheduleIds', () => {
  it('expands direct and transitive supersedes safely', () => {
    const schedules = [
      { id: 1, supersedesScheduleIds: [] },       // Field Clean
      { id: 2, supersedesScheduleIds: [1] },      // Deep Clean -> Field Clean
      { id: 3, supersedesScheduleIds: [2] },      // Overhaul -> Deep Clean -> Field Clean
      { id: 4, supersedesScheduleIds: [] },       // Optic Battery
    ]
    expect(expandSatisfiedScheduleIds([1], schedules)).toEqual([1])
    expect(expandSatisfiedScheduleIds([2], schedules)).toEqual([1, 2])
    expect(expandSatisfiedScheduleIds([3], schedules)).toEqual([1, 2, 3])
    expect(expandSatisfiedScheduleIds([2, 4], schedules)).toEqual([1, 2, 4])
  })

  it('handles cycles without infinite loops and ignores unknown IDs', () => {
    const schedules = [
      { id: 1, supersedesScheduleIds: [2, 999] },
      { id: 2, supersedesScheduleIds: [1] },
    ]
    expect(expandSatisfiedScheduleIds([1], schedules)).toEqual([1, 2])
  })
})

describe('computeScheduleStatus', () => {
  const createdAt = new Date('2026-01-01T00:00:00Z')
  const nowMs = new Date('2026-03-02T00:00:00Z').getTime() // 60 days later

  it('marks afterFiring schedule due when roundsSince >= 1 and clean when 0', () => {
    const fieldClean = { id: 1, afterFiring: true, intervalRounds: null, intervalDays: null }

    // 0 rounds fired -> not due
    expect(computeScheduleStatus(fieldClean, createdAt, 0, [], nowMs).isDue).toBe(false)

    // 1 round fired -> due
    const due = computeScheduleStatus(fieldClean, createdAt, 1, [], nowMs)
    expect(due.dueAfterFiring).toBe(true)
    expect(due.isDue).toBe(true)
    expect(due.roundsSince).toBe(1)

    // After logging at 150 rounds, totalRounds = 150 -> clean
    const log = {
      id: 10,
      scheduleId: 2, // Deep Clean superseded Field Clean (id 1)
      satisfiedScheduleIds: [1, 2],
      performedAt: new Date('2026-03-01T00:00:00Z'),
      roundCountAtMaintenance: 150,
    }
    const afterLog = computeScheduleStatus(fieldClean, createdAt, 150, [log], nowMs)
    expect(afterLog.isDue).toBe(false)
    expect(afterLog.roundsSince).toBe(0)
    expect(afterLog.latestLog?.id).toBe(10)

    // Fired 25 more rounds -> due again
    const afterMoreShots = computeScheduleStatus(fieldClean, createdAt, 175, [log], nowMs)
    expect(afterMoreShots.dueAfterFiring).toBe(true)
    expect(afterMoreShots.roundsSince).toBe(25)
  })

  it('computes round and day intervals accurately', () => {
    const deepClean = { id: 2, afterFiring: false, intervalRounds: 1000, intervalDays: 30 }

    // Never cleaned, 60 days elapsed -> overdue by days
    const s1 = computeScheduleStatus(deepClean, createdAt, 400, [], nowMs)
    expect(s1.overdueRounds).toBe(false)
    expect(s1.dueRounds).toBe(600)
    expect(s1.overdueDays).toBe(true)
    expect(s1.dueDays).toBe(-30)
    expect(s1.isDue).toBe(true)

    // Cleaned 10 days ago at 300 rds, now at 1400 rds -> overdue by rounds, ok on days
    const log = {
      id: 11,
      scheduleId: 2,
      satisfiedScheduleIds: [2],
      performedAt: new Date('2026-02-20T00:00:00Z'),
      roundCountAtMaintenance: 300,
    }
    const s2 = computeScheduleStatus(deepClean, createdAt, 1400, [log], nowMs)
    expect(s2.roundsSince).toBe(1100)
    expect(s2.overdueRounds).toBe(true)
    expect(s2.dueRounds).toBe(-100)
    expect(s2.overdueDays).toBe(false)
    expect(s2.isDue).toBe(true)
  })
})

describe('Weapon Maintenance API routes', () => {
  beforeEach(() => resetStore())

  it('supports full schedule CRUD and validation', async () => {
    const headers = await authHeader()

    // Create Field Clean
    const r1 = await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Field Clean', afterFiring: true, instructions: 'Wipe bore' }),
    })
    expect(r1.status).toBe(201)
    const fieldClean = await r1.json()
    expect(fieldClean.name).toBe('Field Clean')
    expect(fieldClean.afterFiring).toBe(true)

    // Create Deep Clean superseding Field Clean
    const r2 = await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Deep Clean',
        intervalRounds: 1000,
        supersedesScheduleIds: [fieldClean.id],
      }),
    })
    expect(r2.status).toBe(201)
    const deepClean = await r2.json()
    expect(deepClean.supersedesScheduleIds).toEqual([fieldClean.id])

    // Reject empty name
    const badName = await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: '   ' }),
    })
    expect(badName.status).toBe(400)

    // Reject foreign supersedesScheduleIds
    const badSuper = await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Bad', supersedesScheduleIds: [999] }),
    })
    expect(badSuper.status).toBe(400)

    // PATCH schedule
    const patched = await app.request(`/weapons/1/maintenance/schedules/${deepClean.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ intervalRounds: 1500, instructions: 'Detail strip' }),
    })
    expect(patched.status).toBe(200)
    expect((await patched.json()).intervalRounds).toBe(1500)

    // Reject self-supersede on PATCH
    const selfSuper = await app.request(`/weapons/1/maintenance/schedules/${deepClean.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ supersedesScheduleIds: [deepClean.id] }),
    })
    expect(selfSuper.status).toBe(400)

    // GET /weapons/maintenance-summary
    const summaryRes = await app.request('/weapons/maintenance-summary', { headers })
    expect(summaryRes.status).toBe(200)
    const summary = await summaryRes.json()
    expect(summary['1'].schedules).toHaveLength(2)
    expect(summary['2'].schedules).toHaveLength(0)

    // DELETE Field Clean -> also pruned from Deep Clean's supersedesScheduleIds
    const delRes = await app.request(`/weapons/1/maintenance/schedules/${fieldClean.id}`, {
      method: 'DELETE',
      headers,
    })
    expect(delRes.status).toBe(204)

    const maintRes = await app.request('/weapons/1/maintenance', { headers })
    const maint = await maintRes.json()
    expect(maint.schedules).toHaveLength(1)
    expect(maint.schedules[0].supersedesScheduleIds).toEqual([])
  })

  it('expands superseding schedules on log, supports batch & ad-hoc logs, and preserves log title on schedule delete', async () => {
    const headers = await authHeader()

    const fieldClean = await (await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST', headers, body: JSON.stringify({ name: 'Field Clean', afterFiring: true }),
    })).json()
    const deepClean = await (await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST', headers, body: JSON.stringify({ name: 'Deep Clean', intervalRounds: 1000, supersedesScheduleIds: [fieldClean.id] }),
    })).json()
    const magMaint = await (await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST', headers, body: JSON.stringify({ name: 'Magazine Maintenance', intervalRounds: 1000 }),
    })).json()

    // 1. Logging Deep Clean automatically satisfies Field Clean
    const log1Res = await app.request('/weapons/1/maintenance/logs', {
      method: 'POST',
      headers,
      body: JSON.stringify({ scheduleIds: [deepClean.id], note: 'Full strip' }),
    })
    expect(log1Res.status).toBe(201)
    const log1 = await log1Res.json()
    expect(log1.title).toBe('Deep Clean')
    expect(log1.scheduleId).toBe(deepClean.id)
    expect(log1.satisfiedScheduleIds).toEqual([fieldClean.id, deepClean.id])
    expect(log1.roundCountAtMaintenance).toBe(350) // defaulted from weapon firing history

    // 2. Batch logging Deep Clean + Magazine Maintenance
    const log2Res = await app.request('/weapons/1/maintenance/logs', {
      method: 'POST',
      headers,
      body: JSON.stringify({ scheduleIds: [deepClean.id, magMaint.id], roundCountAtMaintenance: 400 }),
    })
    expect(log2Res.status).toBe(201)
    const log2 = await log2Res.json()
    expect(log2.title).toBe('Deep Clean + Magazine Maintenance')
    expect(log2.scheduleId).toBeNull()
    expect(log2.satisfiedScheduleIds).toEqual([fieldClean.id, deepClean.id, magMaint.id])

    // 3. Ad-hoc maintenance log
    const adhocRes = await app.request('/weapons/1/maintenance/logs', {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Replaced extractor', note: 'OEM part' }),
    })
    expect(adhocRes.status).toBe(201)
    const adhoc = await adhocRes.json()
    expect(adhoc.title).toBe('Replaced extractor')
    expect(adhoc.scheduleId).toBeNull()
    expect(adhoc.satisfiedScheduleIds).toEqual([])

    // Ad-hoc without title -> 400
    const badAdhoc = await app.request('/weapons/1/maintenance/logs', {
      method: 'POST',
      headers,
      body: JSON.stringify({ note: 'Missing title' }),
    })
    expect(badAdhoc.status).toBe(400)

    // Deleting Deep Clean preserves log1.title
    await app.request(`/weapons/1/maintenance/schedules/${deepClean.id}`, { method: 'DELETE', headers })
    const afterDel = await (await app.request('/weapons/1/maintenance', { headers })).json()
    const preserved = afterDel.logs.find((l: any) => l.id === log1.id)
    expect(preserved.title).toBe('Deep Clean')
    expect(preserved.scheduleId).toBeNull()

    // DELETE log
    const delLog = await app.request(`/weapons/1/maintenance/logs/${adhoc.id}`, { method: 'DELETE', headers })
    expect(delLog.status).toBe(204)
  })

  it('keeps legacy /weapons/:id/cleanings routes functional', async () => {
    const headers = await authHeader()
    const createRes = await app.request('/weapons/1/cleanings', {
      method: 'POST',
      headers,
      body: JSON.stringify({ roundCountAtCleaning: 350, note: 'Legacy clean' }),
    })
    expect(createRes.status).toBe(201)
    const listRes = await app.request('/weapons/1/cleanings', { headers })
    expect(listRes.status).toBe(200)
    expect(await listRes.json()).toHaveLength(1)
  })

  it('supports baselineRounds and baselineAt when creating and updating schedules', async () => {
    const headers = await authHeader()
    const baselineIso = '2026-10-01T12:00:00.000Z'

    // Create schedule starting at 1200 rounds on a 1500-round gun
    const createRes = await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Deep Clean',
        intervalRounds: 1000,
        intervalDays: 180,
        baselineRounds: 1200,
        baselineAt: baselineIso,
      }),
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json()
    expect(created.baselineRounds).toBe(1200)
    expect(new Date(created.baselineAt).toISOString()).toBe(baselineIso)

    // computeScheduleStatus uses baselineRounds & baselineAt before first log
    const status = computeScheduleStatus(
      created,
      '2025-01-01T00:00:00.000Z',
      1500,
      [],
      new Date('2026-10-31T12:00:00.000Z').getTime(),
    )
    expect(status.roundsSince).toBe(300)
    expect(status.dueRounds).toBe(700)
    expect(status.daysSince).toBe(30)
    expect(status.isDue).toBe(false)

    // Reject negative baselineRounds
    const badRes = await app.request('/weapons/1/maintenance/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Bad', baselineRounds: -10 }),
    })
    expect(badRes.status).toBe(400)

    // PATCH can clear baseline back to null
    const patchRes = await app.request(`/weapons/1/maintenance/schedules/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ baselineRounds: null, baselineAt: null }),
    })
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.baselineRounds).toBeNull()
    expect(patched.baselineAt).toBeNull()
  })
})
