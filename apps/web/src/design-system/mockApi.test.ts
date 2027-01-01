import { describe, expect, it } from 'vitest'
import { createMockApiHandler } from './mockApi'
import { buildPreviewUrl, SCREEN_CATALOG } from './scenarios'
import { buildColorwayCss, COLORWAY_PRESETS, RECON_TOKENS } from './tokens'

async function fetchJson<T>(
  handler: ReturnType<typeof createMockApiHandler>['handleFetch'],
  path: string,
  init?: RequestInit,
): Promise<{ status: number; data: T }> {
  const res = await handler(path, init)
  expect(res, `Expected mock response for ${path}`).not.toBeNull()
  return { status: res!.status, data: (await res!.json()) as T }
}

describe('design-system mockApi', () => {
  it('lets non-API asset URLs pass through untouched', async () => {
    const { handleFetch } = createMockApiHandler('populated')
    expect(await handleFetch('/assets/app.js')).toBeNull()
    expect(await handleFetch('/src/main.tsx')).toBeNull()
  })

  it('serves auth failure for auth scenario and user for populated scenario', async () => {
    const auth = createMockApiHandler('auth')
    const unauth = await fetchJson<{ error: string }>(auth.handleFetch, '/auth/me')
    expect(unauth.status).toBe(401)

    const pop = createMockApiHandler('populated')
    const ok = await fetchJson<{ user: { email: string } }>(pop.handleFetch, '/auth/me')
    expect(ok.status).toBe(200)
    expect(ok.data.user.email).toContain('@')
  })

  it('serves rich populated armory with all stock, NFA, maintenance, range, and vault states', async () => {
    const { handleFetch } = createMockApiHandler('populated')

    const inv = await fetchJson<{ balance: number }[]>(handleFetch, '/ammo/inventory')
    expect(inv.data.length).toBeGreaterThanOrEqual(4)
    expect(inv.data.some((i) => i.balance === 0)).toBe(true)
    expect(inv.data.some((i) => i.balance > 0 && i.balance < 200)).toBe(true)

    const weapons = await fetchJson<{ id: number; isNfa: boolean }[]>(handleFetch, '/weapons')
    expect(weapons.data.length).toBe(4)
    expect(weapons.data.some((w) => w.isNfa)).toBe(true)

    const history = await fetchJson<{ totalRounds: number; sessions: unknown[] }>(handleFetch, '/weapons/101/history')
    expect(history.data.totalRounds).toBeGreaterThan(0)
    expect(Array.isArray(history.data.sessions)).toBe(true)

    const gear = await fetchJson<{
      accessoriesByWeaponId: Record<number, unknown[]>
      unassignedAccessories: unknown[]
    }>(handleFetch, '/weapons/gear-summary')
    expect(gear.data.accessoriesByWeaponId[101].length).toBeGreaterThan(0)
    expect(gear.data.unassignedAccessories.length).toBeGreaterThan(0)

    const maint = await fetchJson<Record<number, { schedules: unknown[] }>>(handleFetch, '/weapons/maintenance-summary')
    expect(maint.data[102].schedules.length).toBeGreaterThan(0)

    const ranges = await fetchJson<{ hasMembership: boolean }[]>(handleFetch, '/ranges')
    expect(ranges.data.length).toBe(3)
    expect(ranges.data[0].hasMembership).toBe(true)

    const docs = await fetchJson<{ category: string }[]>(handleFetch, '/documents/all')
    expect(docs.data.some((d) => d.category === 'tax_stamp')).toBe(true)
    expect(docs.data.some((d) => d.category === 'permit')).toBe(true)
    expect(docs.data.some((d) => d.category === 'eft_fingerprints')).toBe(true)

    const primaries = await fetchJson<Record<number, unknown>>(handleFetch, '/photos/primaries?entityType=weapon')
    expect(primaries.data[101]).toBeTruthy()
  })

  it('serves empty arrays for empty/onboarding scenario', async () => {
    const { handleFetch } = createMockApiHandler('empty')
    expect((await fetchJson<unknown[]>(handleFetch, '/ammo/inventory')).data).toEqual([])
    expect((await fetchJson<unknown[]>(handleFetch, '/weapons')).data).toEqual([])
    expect((await fetchJson<unknown[]>(handleFetch, '/ammo/range-days')).data).toEqual([])
    expect((await fetchJson<unknown[]>(handleFetch, '/ranges')).data).toEqual([])
    expect((await fetchJson<unknown[]>(handleFetch, '/documents/all')).data).toEqual([])
  })

  it('supports interactive live-range load, shoot, undo, and end mutations', async () => {
    const { handleFetch } = createMockApiHandler('live-range')

    const sessions = await fetchJson<{ id: number; startedAt: string | null; endedAt: string | null }[]>(
      handleFetch,
      '/ammo/range-days',
    )
    const active = sessions.data.find((s) => s.startedAt != null && s.endedAt == null)
    expect(active).toBeTruthy()
    expect(active?.id).toBe(500)

    // Shoot 10 rounds from loaded Staccato P (weapon 102, ammo 1)
    const shoot = await fetchJson<{ string: { id: number; rounds: number } }>(
      handleFetch,
      '/ammo/range-days/500/shoot',
      {
        method: 'POST',
        body: JSON.stringify({ weaponId: 102, ammoTypeId: 1, rounds: 10, note: 'QA string' }),
      },
    )
    expect(shoot.status).toBe(200)
    expect(shoot.data.string.rounds).toBe(10)

    // Undo that string
    const undo = await fetchJson<{ strings: { id: number }[] }>(
      handleFetch,
      `/ammo/range-days/500/strings/${shoot.data.string.id}`,
      { method: 'DELETE' },
    )
    expect(undo.status).toBe(200)
    expect(undo.data.strings.some((s) => s.id === shoot.data.string.id)).toBe(false)

    // Load 15 more rounds from bag
    const load = await fetchJson<{ gunLoaded: { weaponId: number; rounds: number }[] }>(
      handleFetch,
      '/ammo/range-days/500/load',
      {
        method: 'POST',
        body: JSON.stringify({ weaponId: 102, ammoTypeId: 1, rounds: 15 }),
      },
    )
    expect(load.status).toBe(200)
    expect(load.data.gunLoaded.find((g) => g.weaponId === 102)?.rounds).toBe(30)

    // End session
    const ended = await fetchJson<{ session: { endedAt: string | null } }>(
      handleFetch,
      '/ammo/range-days/500/end',
      { method: 'POST', body: JSON.stringify({}) },
    )
    expect(ended.status).toBe(200)
    expect(ended.data.session.endedAt).toBeTruthy()
  })

  it('builds valid preview URLs and colorway CSS overrides', () => {
    expect(RECON_TOKENS.length).toBeGreaterThanOrEqual(15)
    expect(COLORWAY_PRESETS.length).toBeGreaterThanOrEqual(4)
    expect(buildColorwayCss('recon-green')).toBe('')
    expect(buildColorwayCss('anduril-blue')).toContain('--accent: #2F7BFF')
    expect(buildColorwayCss('recon-green', '#38BDF8')).toContain('--accent: #38BDF8')

    for (const spec of SCREEN_CATALOG) {
      const url = buildPreviewUrl(spec, { theme: 'dark', colorwayId: 'recon-green' })
      expect(url).toContain('ds-preview=1')
      expect(url).toContain(`scenario=${spec.scenario}`)
    }
  })
})
