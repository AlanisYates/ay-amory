import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'
import { attachRangeDaySummaries, computeRangeDayAmmoCosts, type RangeDaySession } from './ammo-repository'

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

describe('computeRangeDayAmmoCosts (point-in-time moving average)', () => {
  it('locks earlier range day cost in stone even when cheaper or free rounds are added later', () => {
    const costs = computeRangeDayAmmoCosts([
      // Jan 1: Buy 200 rds @ $0.20/rd ($40.00)
      { transactionId: 1, type: 'acquisition', occurredAt: '2026-01-01T10:00:00Z', price: 4000, rangeDaySessionId: null, ammoTypeId: 1, netQty: 200 },
      // Jan 10: Range Day 1 — shoot 100 rds -> locked at 100 * $0.20 = $20.00 (100 rds remain @ $0.20)
      { transactionId: 2, type: 'range_day_shot', occurredAt: '2026-01-10T14:00:00Z', price: null, rangeDaySessionId: 101, ammoTypeId: 1, netQty: -100 },
      // Feb 1: Receive 100 free rds ($0.00) -> 200 rds on hand worth $20.00 -> new avg = $0.10/rd
      { transactionId: 3, type: 'acquisition', occurredAt: '2026-02-01T10:00:00Z', price: 0, rangeDaySessionId: null, ammoTypeId: 1, netQty: 100 },
      // Feb 10: Range Day 2 — shoot 100 rds -> locked at 100 * $0.10 = $10.00
      { transactionId: 4, type: 'range_day_shot', occurredAt: '2026-02-10T14:00:00Z', price: null, rangeDaySessionId: 102, ammoTypeId: 1, netQty: -100 },
    ])

    // Session 101 MUST stay $20.00 (2000 cents), untouched by the Feb 1 free ammo
    expect(costs.get(101)?.estimatedAmmoCostCents).toBe(2000)
    expect(costs.get(101)?.pricedRounds).toBe(100)
    expect(costs.get(101)?.ammoCostByType[1]).toEqual({
      rounds: 100,
      costCents: 2000,
      avgCentsPerRound: 20,
    })

    // Session 102 reflects the new blended average ($0.10/rd * 100 = $10.00)
    expect(costs.get(102)?.estimatedAmmoCostCents).toBe(1000)
    expect(costs.get(102)?.pricedRounds).toBe(100)
    expect(costs.get(102)?.ammoCostByType[1]).toEqual({
      rounds: 100,
      costCents: 1000,
      avgCentsPerRound: 10,
    })
  })

  it('resets average cleanly when stock hits zero before a new purchase', () => {
    const costs = computeRangeDayAmmoCosts([
      // Buy 100 @ $0.40 ($40), shoot all 100 -> stock is 0
      { transactionId: 1, type: 'acquisition', occurredAt: '2026-01-01T10:00:00Z', price: 4000, rangeDaySessionId: null, ammoTypeId: 1, netQty: 100 },
      { transactionId: 2, type: 'range_day_shot', occurredAt: '2026-01-05T10:00:00Z', price: null, rangeDaySessionId: 201, ammoTypeId: 1, netQty: -100 },
      // Buy 100 @ $0.20 ($20), shoot 50 -> should be $10.00 (not blended with old $0.40)
      { transactionId: 3, type: 'acquisition', occurredAt: '2026-02-01T10:00:00Z', price: 2000, rangeDaySessionId: null, ammoTypeId: 1, netQty: 100 },
      { transactionId: 4, type: 'range_day_shot', occurredAt: '2026-02-05T10:00:00Z', price: null, rangeDaySessionId: 202, ammoTypeId: 1, netQty: -50 },
    ])

    expect(costs.get(201)?.estimatedAmmoCostCents).toBe(4000)
    expect(costs.get(202)?.estimatedAmmoCostCents).toBe(1000)
  })

  it('returns null when no priced acquisitions exist and tracks partial pricedRounds cleanly', () => {
    const costs = computeRangeDayAmmoCosts([
      // Type 1: unpriced starting stock
      { transactionId: 1, type: 'acquisition', occurredAt: '2026-01-01T10:00:00Z', price: null, rangeDaySessionId: null, ammoTypeId: 1, netQty: 200 },
      // Type 2: priced @ $0.50/rd
      { transactionId: 2, type: 'acquisition', occurredAt: '2026-01-01T10:05:00Z', price: 5000, rangeDaySessionId: null, ammoTypeId: 2, netQty: 100 },
      // Session 301: only unpriced Type 1 shot -> null cost
      { transactionId: 3, type: 'range_day_shot', occurredAt: '2026-01-10T10:00:00Z', price: null, rangeDaySessionId: 301, ammoTypeId: 1, netQty: -50 },
      // Session 302: mixed 50 unpriced Type 1 + 20 priced Type 2 ($10.00)
      { transactionId: 4, type: 'range_day_shot', occurredAt: '2026-01-12T10:00:00Z', price: null, rangeDaySessionId: 302, ammoTypeId: 1, netQty: -50 },
      { transactionId: 5, type: 'range_day_shot', occurredAt: '2026-01-12T10:05:00Z', price: null, rangeDaySessionId: 302, ammoTypeId: 2, netQty: -20 },
    ])

    expect(costs.get(301)?.estimatedAmmoCostCents).toBeNull()
    expect(costs.get(301)?.pricedRounds).toBe(0)

    expect(costs.get(302)?.estimatedAmmoCostCents).toBe(1000)
    expect(costs.get(302)?.pricedRounds).toBe(20)
  })
})
