import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import { attachRangeDaySummaries, type RangeDaySession } from './ammo-repository'

const JWT_SECRET = 'dev-secret'

type WeaponFixture = { id: number; name: string; caliber: string }
type SessionFixture = RangeDaySession
type RangeDayWeaponRow = { sessionId: number; weaponId: number }
type RangeDayStringRow = { sessionId: number; rounds: number }
type PricedTxRow = { userId: number; rangeDaySessionId: number | null; price: number | null }

const _weapons: WeaponFixture[] = []
const _sessions: SessionFixture[] = []
const _rangeDayWeapons: RangeDayWeaponRow[] = []
const _rangeDayStrings: RangeDayStringRow[] = []
const _transactions: PricedTxRow[] = []

vi.mock('./ammo-repository', async (importOriginal) => {
  const actual = await importOriginal() as typeof import('./ammo-repository')
  return {
    ...actual,
    ammoRepository: {
      ...actual.ammoRepository,
      listRangeDaySessions: vi.fn(async (userId: number) =>
        _sessions.filter(s => s.userId === userId),
      ),
      listRangeDaySessionsWithSummary: vi.fn(async (userId: number) => {
        const userSessions = _sessions.filter(s => s.userId === userId)
        if (userSessions.length === 0) return []
        const ids = new Set(userSessions.map(s => s.id))
        const weaponById = new Map(_weapons.map(w => [w.id, w]))
        const weaponRows = _rangeDayWeapons
          .filter(rw => ids.has(rw.sessionId))
          .map(rw => {
            const w = weaponById.get(rw.weaponId)!
            return { sessionId: rw.sessionId, id: w.id, name: w.name, caliber: w.caliber }
          })
        const stringRows = _rangeDayStrings.filter(str => ids.has(str.sessionId))
        const pricedTxRows = _transactions.filter(
          t => t.userId === userId && t.rangeDaySessionId != null && ids.has(t.rangeDaySessionId) && t.price != null,
        )
        return actual.attachRangeDaySummaries(userSessions, weaponRows, stringRows, pricedTxRows)
      }),
    },
  }
})

import ammoApp from './ammo'

async function authHeader(userId = 1) {
  const token = await sign({ sub: userId, email: 'shooter@example.com' }, JWT_SECRET)
  return { Authorization: `Bearer ${token}` }
}

describe('attachRangeDaySummaries', () => {
  it('attaches totalRounds, stringCount, weapons, and onSiteSpendCents in bulk while preserving session fields', () => {
    const s1: SessionFixture = {
      id: 1,
      userId: 1,
      note: 'Morning drills',
      status: 'ended',
      startedAt: new Date('2026-12-10T10:00:00Z'),
      endedAt: new Date('2026-12-10T11:20:00Z'),
      stagedBag: null,
      rangeGear: null,
    }
    const s2: SessionFixture = {
      id: 2,
      userId: 1,
      note: null,
      status: 'staged',
      startedAt: null,
      endedAt: null,
      stagedBag: [{ ammoTypeId: 3, quantity: 100 }],
      rangeGear: null,
    }

    const result = attachRangeDaySummaries(
      [s1, s2],
      [
        { sessionId: 1, id: 10, name: 'Glock 19 Gen 5', caliber: '9mm' },
        { sessionId: 1, id: 11, name: 'DDM4 V7', caliber: '5.56 NATO' },
        { sessionId: 2, id: 10, name: 'Glock 19 Gen 5', caliber: '9mm' },
      ],
      [
        { sessionId: 1, rounds: 50 },
        { sessionId: 1, rounds: 100 },
        { sessionId: 1, rounds: 30 },
      ],
      [
        { rangeDaySessionId: 1, price: 2499 },
        { rangeDaySessionId: 1, price: 1500 },
        { rangeDaySessionId: 1, price: null },
        { rangeDaySessionId: null, price: 9999 },
      ],
    )

    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({
      id: 1,
      note: 'Morning drills',
      status: 'ended',
      totalRounds: 180,
      stringCount: 3,
      onSiteSpendCents: 3999,
      weapons: [
        { id: 10, name: 'Glock 19 Gen 5', caliber: '9mm' },
        { id: 11, name: 'DDM4 V7', caliber: '5.56 NATO' },
      ],
    })
    expect(result[1]).toMatchObject({
      id: 2,
      note: null,
      status: 'staged',
      stagedBag: [{ ammoTypeId: 3, quantity: 100 }],
      totalRounds: 0,
      stringCount: 0,
      onSiteSpendCents: 0,
      weapons: [{ id: 10, name: 'Glock 19 Gen 5', caliber: '9mm' }],
    })
  })
})

describe('GET /ammo/range-days summaries', () => {
  beforeEach(() => {
    _weapons.length = 0
    _sessions.length = 0
    _rangeDayWeapons.length = 0
    _rangeDayStrings.length = 0
    _transactions.length = 0
    vi.clearAllMocks()
  })

  it('returns lightweight summary fields alongside all existing session fields', async () => {
    _weapons.push(
      { id: 10, name: 'Glock 19 Gen 5', caliber: '9mm' },
      { id: 11, name: 'DDM4 V7', caliber: '5.56 NATO' },
    )
    _sessions.push(
      {
        id: 1,
        userId: 1,
        note: 'Outdoor rifle & pistol',
        status: 'ended',
        startedAt: new Date('2026-12-08T15:00:00Z'),
        endedAt: new Date('2026-12-08T16:45:00Z'),
        stagedBag: null,
        rangeGear: null,
      },
      {
        id: 2,
        userId: 1,
        note: 'Empty trip',
        status: 'ended',
        startedAt: new Date('2026-12-01T15:00:00Z'),
        endedAt: new Date('2026-12-01T15:30:00Z'),
        stagedBag: null,
        rangeGear: null,
      },
    )
    _rangeDayWeapons.push(
      { sessionId: 1, weaponId: 10 },
      { sessionId: 1, weaponId: 11 },
    )
    _rangeDayStrings.push(
      { sessionId: 1, rounds: 100 },
      { sessionId: 1, rounds: 60 },
    )
    _transactions.push(
      { userId: 1, rangeDaySessionId: 1, price: 3250 },
      { userId: 1, rangeDaySessionId: 1, price: 1200 },
      { userId: 1, rangeDaySessionId: 1, price: null },
    )

    const res = await ammoApp.request('/range-days', { headers: await authHeader(1) })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toHaveLength(2)

    expect(body[0]).toMatchObject({
      id: 1,
      userId: 1,
      note: 'Outdoor rifle & pistol',
      status: 'ended',
      totalRounds: 160,
      stringCount: 2,
      onSiteSpendCents: 4450,
      weapons: [
        { id: 10, name: 'Glock 19 Gen 5', caliber: '9mm' },
        { id: 11, name: 'DDM4 V7', caliber: '5.56 NATO' },
      ],
    })
    expect(body[0].startedAt).toBe('2026-12-08T15:00:00.000Z')
    expect(body[0].endedAt).toBe('2026-12-08T16:45:00.000Z')

    expect(body[1]).toMatchObject({
      id: 2,
      note: 'Empty trip',
      status: 'ended',
      totalRounds: 0,
      stringCount: 0,
      onSiteSpendCents: 0,
      weapons: [],
    })
  })
})
