import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sign } from 'hono/jwt'

const JWT_SECRET = 'dev-secret'

type SessionRow = {
  id: number
  userId: number
  rangeId: number | null
  note: string | null
  startedAt: Date | null
  endedAt: Date | null
  status: string
}

type RangeRow = { id: number; userId: number; name: string }

const sessions: SessionRow[] = []
const ranges: RangeRow[] = []

vi.mock('./ammo-repository', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('./ammo-repository')
  return {
    ...actual,
    ammoRepository: {
      ...actual.ammoRepository,
      getRangeDaySession: vi.fn(async (id: number, userId: number) =>
        sessions.find((s) => s.id === id && s.userId === userId) ?? null,
      ),
      updateRangeDayRange: vi.fn(async (id: number, rangeId: number | null) => {
        const s = sessions.find((row) => row.id === id)
        if (!s) throw new Error('missing')
        s.rangeId = rangeId
        return s
      }),
    },
  }
})

vi.mock('./ranges-repository', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('./ranges-repository')
  return {
    ...actual,
    rangesRepository: {
      ...actual.rangesRepository,
      getRange: vi.fn(async (id: number, userId: number) =>
        ranges.find((r) => r.id === id && r.userId === userId) ?? null,
      ),
    },
  }
})

import app from './index'

async function tokenFor(sub = 1) {
  return sign({ sub, email: `u${sub}@test.com` }, JWT_SECRET)
}

describe('PATCH /ammo/range-days/:id/range (retroactive range tagging)', () => {
  beforeEach(() => {
    sessions.length = 0
    ranges.length = 0
    ranges.push(
      { id: 10, userId: 1, name: 'Athena Gun Club' },
      { id: 11, userId: 1, name: 'American Shooting Centers' },
      { id: 20, userId: 2, name: 'Other User Range' },
    )
    sessions.push(
      {
        id: 1,
        userId: 1,
        rangeId: null,
        note: 'Past trip',
        startedAt: new Date('2026-12-01T10:00:00Z'),
        endedAt: new Date('2026-12-01T11:30:00Z'),
        status: 'ended',
      },
      {
        id: 2,
        userId: 1,
        rangeId: null,
        note: 'Active trip',
        startedAt: new Date('2026-12-30T15:00:00Z'),
        endedAt: null,
        status: 'active',
      },
    )
  })

  it('tags a completed range day, switches its range, and clears it', async () => {
    const token = await tokenFor(1)

    const tagRes = await app.request('/ammo/range-days/1/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: 10 }),
    })
    expect(tagRes.status).toBe(200)
    expect((await tagRes.json()).rangeId).toBe(10)

    const switchRes = await app.request('/ammo/range-days/1/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: 11 }),
    })
    expect(switchRes.status).toBe(200)
    expect((await switchRes.json()).rangeId).toBe(11)

    const clearRes = await app.request('/ammo/range-days/1/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: null }),
    })
    expect(clearRes.status).toBe(200)
    expect((await clearRes.json()).rangeId).toBeNull()
  })

  it('allows tagging an active range day', async () => {
    const token = await tokenFor(1)
    const res = await app.request('/ammo/range-days/2/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: 10 }),
    })
    expect(res.status).toBe(200)
    expect((await res.json()).rangeId).toBe(10)
  })

  it('rejects unowned ranges, invalid ids, and unowned sessions', async () => {
    const token = await tokenFor(1)

    const otherRange = await app.request('/ammo/range-days/1/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: 20 }),
    })
    expect(otherRange.status).toBe(400)

    const badId = await app.request('/ammo/range-days/1/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: -5 }),
    })
    expect(badId.status).toBe(400)

    const otherUserToken = await tokenFor(2)
    const otherSession = await app.request('/ammo/range-days/1/range', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${otherUserToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rangeId: 20 }),
    })
    expect(otherSession.status).toBe(404)
  })
})
