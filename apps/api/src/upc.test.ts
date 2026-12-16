import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sign } from 'hono/jwt'
import {
  normalizeUpc,
  isValidUpcCode,
  upcCandidates,
  parseUpcProduct,
  lookupUpcExternal,
} from './upc'

const JWT_SECRET = 'dev-secret'

type AmmoTypeRow = {
  id: number
  userId: number
  name: string
  caliber: string
  grain: number | null
  brand: string | null
  description: string | null
  upc: string | null
  boxSize: number | null
  createdAt: Date
  updatedAt: Date
}

const _ammoTypes: AmmoTypeRow[] = []
const _balances = new Map<number, number>()

vi.mock('./ammo-repository', () => ({
  ammoRepository: {
    createAmmoType: vi.fn(async (data: {
      userId: number
      name: string
      caliber: string
      grain?: number | null
      brand?: string | null
      description?: string | null
      upc?: string | null
      boxSize?: number | null
    }) => {
      const now = new Date()
      const row: AmmoTypeRow = {
        id: _ammoTypes.length + 1,
        userId: data.userId,
        name: data.name,
        caliber: data.caliber,
        grain: data.grain ?? null,
        brand: data.brand ?? null,
        description: data.description ?? null,
        upc: data.upc ?? null,
        boxSize: data.boxSize ?? null,
        createdAt: now,
        updatedAt: now,
      }
      _ammoTypes.push(row)
      return row
    }),

    listAmmoTypes: vi.fn(async (userId: number) =>
      _ammoTypes.filter((t) => t.userId === userId),
    ),

    getAmmoType: vi.fn(async (id: number, userId: number) =>
      _ammoTypes.find((t) => t.id === id && t.userId === userId) ?? null,
    ),

    getAmmoTypeByUpc: vi.fn(async (userId: number, upc: string) => {
      const candidates = upcCandidates(upc)
      return _ammoTypes.find((t) => t.userId === userId && t.upc != null && candidates.includes(t.upc)) ?? null
    }),

    getAmmoTypeBalance: vi.fn(async (ammoTypeId: number) => _balances.get(ammoTypeId) ?? 0),

    updateAmmoType: vi.fn(async (id: number, userId: number, data: Partial<AmmoTypeRow>) => {
      const idx = _ammoTypes.findIndex((t) => t.id === id && t.userId === userId)
      if (idx === -1) return null
      _ammoTypes[idx] = { ..._ammoTypes[idx], ...data, updatedAt: new Date() }
      return _ammoTypes[idx]
    }),
  },
}))

import app from './index'

async function authHeader(userId = 1, email = 'user@example.com') {
  const token = await sign({ sub: userId, email }, JWT_SECRET)
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

describe('UPC utilities', () => {
  it('normalizes whitespace and hyphens', () => {
    expect(normalizeUpc(' 0 76683-52000 4 ')).toBe('076683520004')
    expect(normalizeUpc('   ')).toBeNull()
    expect(normalizeUpc(null)).toBeNull()
  })

  it('validates barcode lengths and characters', () => {
    expect(isValidUpcCode('076683520004')).toBe(true)
    expect(isValidUpcCode('0076683520004')).toBe(true)
    expect(isValidUpcCode('ABC12345')).toBe(true)
    expect(isValidUpcCode('123')).toBe(false)
    expect(isValidUpcCode('bad!code')).toBe(false)
  })

  it('generates UPC-A <-> EAN-13 leading-zero candidates', () => {
    expect(upcCandidates('076683520004')).toEqual(['076683520004', '0076683520004'])
    expect(upcCandidates('0076683520004')).toEqual(['0076683520004', '076683520004'])
    expect(upcCandidates('12345678')).toEqual(['12345678'])
  })
})

describe('parseUpcProduct', () => {
  it('parses Blazer Brass 9mm 115gr FMJ 50 Rounds', () => {
    const parsed = parseUpcProduct({
      title: 'CCI Blazer Brass 9mm Luger 115 Grain Full Metal Jacket 50 Rounds',
      brand: 'Blazer',
    })
    expect(parsed).toEqual({
      rawTitle: 'CCI Blazer Brass 9mm Luger 115 Grain Full Metal Jacket 50 Rounds',
      name: 'Blazer 9mm 115gr FMJ',
      brand: 'Blazer',
      caliber: '9mm',
      grain: 115,
      bulletType: 'FMJ',
      boxSize: 50,
    })
  })

  it('parses Hornady Critical Defense 9mm 115gr FTX 25/Box without explicit brand', () => {
    const parsed = parseUpcProduct({
      title: 'Hornady Critical Defense 9mm Luger 115 gr FTX 25/Box',
    })
    expect(parsed).toMatchObject({
      brand: 'Hornady',
      caliber: '9mm',
      grain: 115,
      bulletType: 'FTX',
      boxSize: 25,
      name: 'Hornady 9mm 115gr FTX',
    })
  })

  it('parses Winchester 5.56 NATO 55gr FMJ M193 20rd', () => {
    const parsed = parseUpcProduct({
      title: 'Winchester USA 5.56mm NATO 55gr M193 20rd',
      brand: 'Winchester',
    })
    expect(parsed).toMatchObject({
      brand: 'Winchester',
      caliber: '5.56 NATO',
      grain: 55,
      bulletType: 'FMJ (M193)',
      boxSize: 20,
    })
  })

  it('parses CCI Mini-Mag .22 LR 40gr CPRN 100 Rounds', () => {
    const parsed = parseUpcProduct({
      title: 'CCI Mini-Mag .22 LR 40gr Copper-Plated Round Nose 100ct',
      brand: 'CCI',
    })
    expect(parsed).toMatchObject({
      brand: 'CCI',
      caliber: '.22 LR',
      grain: 40,
      bulletType: 'CPRN',
      boxSize: 100,
    })
  })

  it('parses Federal Top Gun 12 Gauge #8 Shot box of 25', () => {
    const parsed = parseUpcProduct({
      title: 'Federal Top Gun 12 Gauge 2-3/4 in #8 Shot Box of 25',
    })
    expect(parsed).toMatchObject({
      brand: 'Federal',
      caliber: '12 Gauge',
      grain: null,
      bulletType: '#8 Shot',
      boxSize: 25,
    })
  })

  it('parses Hornady Match 6.5 Creedmoor 140gr ELD Match 20-Pack', () => {
    const parsed = parseUpcProduct({
      title: 'Hornady Match 6.5 Creedmoor 140gr ELD Match 20-Pack',
      brand: 'Hornady',
    })
    expect(parsed).toMatchObject({
      brand: 'Hornady',
      caliber: '6.5 Creedmoor',
      grain: 140,
      bulletType: 'ELD Match',
      boxSize: 20,
    })
  })
})

describe('lookupUpcExternal', () => {
  it('returns hit + parsed suggestion when UPCitemdb responds with an item', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 'OK',
          items: [
            {
              title: 'Federal American Eagle 9mm 124gr FMJ 50 Rounds',
              brand: 'Federal',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch

    const res = await lookupUpcExternal('029465089146', mockFetch)
    expect(res.status).toBe('hit')
    expect(res.suggestion).toMatchObject({
      brand: 'Federal',
      caliber: '9mm',
      grain: 124,
      bulletType: 'FMJ',
      boxSize: 50,
    })
  })

  it('handles 429 rate-limit safely without throwing', async () => {
    const mockFetch = vi.fn(async () => new Response('Too Many Requests', { status: 429 })) as unknown as typeof fetch
    const res = await lookupUpcExternal('029465089146', mockFetch)
    expect(res.status).toBe('rate_limited')
    expect(res.suggestion).toBeNull()
  })

  it('handles empty items as miss', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'OK', items: [] }), { status: 200 }),
    ) as unknown as typeof fetch
    const res = await lookupUpcExternal('999000111222', mockFetch)
    expect(res.status).toBe('miss')
    expect(res.suggestion).toBeNull()
  })

  it('handles offline / network error safely', async () => {
    const mockFetch = vi.fn(async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const res = await lookupUpcExternal('029465089146', mockFetch)
    expect(res.status).toBe('error')
    expect(res.suggestion).toBeNull()
  })
})

describe('Ammo UPC API routes', () => {
  beforeEach(() => {
    _ammoTypes.length = 0
    _balances.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('creates and updates ammo types with upc and boxSize, enforcing per-user UPC uniqueness', async () => {
    const user1 = await authHeader(1, 'u1@example.com')
    const user2 = await authHeader(2, 'u2@example.com')

    const createRes = await app.request('/ammo/types', {
      method: 'POST',
      headers: user1,
      body: JSON.stringify({
        name: 'Blazer Brass 9mm 115gr',
        caliber: '9mm',
        grain: 115,
        brand: 'Blazer',
        upc: '076683-520004',
        boxSize: 50,
      }),
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json()
    expect(created.upc).toBe('076683520004')
    expect(created.boxSize).toBe(50)

    // Same user duplicate UPC -> 409
    const dupRes = await app.request('/ammo/types', {
      method: 'POST',
      headers: user1,
      body: JSON.stringify({
        name: 'Duplicate UPC Ammo',
        caliber: '9mm',
        upc: '076683520004',
      }),
    })
    expect(dupRes.status).toBe(409)

    // Different user can use the same UPC -> 201
    const otherUserRes = await app.request('/ammo/types', {
      method: 'POST',
      headers: user2,
      body: JSON.stringify({
        name: 'User 2 Blazer Brass',
        caliber: '9mm',
        upc: '076683520004',
        boxSize: 50,
      }),
    })
    expect(otherUserRes.status).toBe(201)

    // PATCH links UPC and boxSize on an existing ammo type
    const secondRes = await app.request('/ammo/types', {
      method: 'POST',
      headers: user1,
      body: JSON.stringify({ name: 'Federal 9mm 124gr', caliber: '9mm', grain: 124 }),
    })
    const second = await secondRes.json()

    const patchRes = await app.request(`/ammo/types/${second.id}`, {
      method: 'PATCH',
      headers: user1,
      body: JSON.stringify({ upc: '029465089146', boxSize: 50 }),
    })
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.upc).toBe('029465089146')
    expect(patched.boxSize).toBe(50)

    // Invalid boxSize -> 400
    const badBoxRes = await app.request(`/ammo/types/${second.id}`, {
      method: 'PATCH',
      headers: user1,
      body: JSON.stringify({ boxSize: 0 }),
    })
    expect(badBoxRes.status).toBe(400)
  })

  it('GET /ammo/upc/:code returns Tier 1 on local match (including EAN-13 leading zero) without calling external API', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const headers = await authHeader()
    const createRes = await app.request('/ammo/types', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Blazer Brass 9mm 115gr',
        caliber: '9mm',
        grain: 115,
        brand: 'Blazer',
        upc: '076683520004',
        boxSize: 50,
      }),
    })
    const created = await createRes.json()
    _balances.set(created.id, 350)

    // Query with 13-digit EAN-13 leading zero equivalent
    const lookupRes = await app.request('/ammo/upc/0076683520004', { headers })
    expect(lookupRes.status).toBe(200)
    const data = await lookupRes.json()
    expect(data.tier).toBe(1)
    expect(data.matched).toBe(true)
    expect(data.ammoType.id).toBe(created.id)
    expect(data.ammoType.balance).toBe(350)
    expect(data.ammoType.boxSize).toBe(50)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('GET /ammo/upc/:code returns Tier 2 with parsed suggestion on external hit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [{ title: 'PMC Bronze .223 Rem 55gr FMJ-BT 20 Rounds', brand: 'PMC' }],
          }),
          { status: 200 },
        ),
      ),
    )

    const headers = await authHeader()
    const res = await app.request('/ammo/upc/741569060080', { headers })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.tier).toBe(2)
    expect(data.matched).toBe(false)
    expect(data.externalStatus).toBe('hit')
    expect(data.suggestion).toMatchObject({
      brand: 'PMC',
      caliber: '.223 Rem',
      grain: 55,
      bulletType: 'FMJ-BT',
      boxSize: 20,
    })
  })

  it('GET /ammo/upc/:code returns Tier 3 gracefully when UPCitemdb is rate-limited or misses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Rate limited', { status: 429 })),
    )

    const headers = await authHeader()
    const res = await app.request('/ammo/upc/999000111222', { headers })
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.tier).toBe(3)
    expect(data.matched).toBe(false)
    expect(data.externalStatus).toBe('rate_limited')
    expect(data.suggestion).toBeNull()
  })
})
