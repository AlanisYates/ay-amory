import { Hono } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import { ammoRepository, type RangeDayGearPlan } from './ammo-repository'
import { normalizeUpc, isValidUpcCode, lookupUpcExternal } from './upc'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'

const VALID_TX_TYPES = new Set(['acquisition', 'expenditure', 'transfer', 'adjustment'])

const ammo = new Hono()

// Apply JWT middleware to all ammo routes
ammo.use('/*', jwt({ secret: JWT_SECRET, alg: 'HS256' }))

ammo.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status)
  }
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

// Helper: get authenticated user id from JWT payload
function getUserId(c: Parameters<typeof ammo.get>[1]): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (c as any).get('jwtPayload').sub as number
}

// ── Ammo Types ──────────────────────────────────────────────────────────────

function parseOptionalBoxSize(
  raw: unknown,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null }
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 100000) {
    return { ok: false, error: 'boxSize must be a positive integer' }
  }
  return { ok: true, value: n }
}

function parseOptionalUpc(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: 'upc must be a string' }
  const normalized = normalizeUpc(raw)
  if (!normalized) return { ok: true, value: null }
  if (!isValidUpcCode(normalized)) {
    return { ok: false, error: 'upc must be 6-32 alphanumeric characters' }
  }
  return { ok: true, value: normalized }
}

function isPgUniqueViolation(err: unknown): boolean {
  const rec = err as { code?: string; cause?: { code?: string } } | null
  return rec?.code === '23505' || rec?.cause?.code === '23505'
}

// GET /ammo/types
ammo.get('/types', async (c) => {
  const userId = getUserId(c)
  const types = await ammoRepository.listAmmoTypes(userId)
  return c.json(types)
})

// POST /ammo/types
ammo.post('/types', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const { name, caliber, grain, brand, description } = body

  if (!name || !caliber) {
    return c.json({ error: 'name and caliber are required' }, 400)
  }

  const parsedUpc = parseOptionalUpc(body.upc)
  if (!parsedUpc.ok) return c.json({ error: parsedUpc.error }, 400)

  const parsedBoxSize = parseOptionalBoxSize(body.boxSize)
  if (!parsedBoxSize.ok) return c.json({ error: parsedBoxSize.error }, 400)

  if (parsedUpc.value) {
    const existing = await ammoRepository.getAmmoTypeByUpc(userId, parsedUpc.value)
    if (existing) {
      return c.json(
        { error: `UPC ${parsedUpc.value} is already linked to "${existing.name}"`, existingAmmoTypeId: existing.id },
        409,
      )
    }
  }

  try {
    const type = await ammoRepository.createAmmoType({
      userId,
      name,
      caliber,
      grain,
      brand,
      description,
      upc: parsedUpc.value,
      boxSize: parsedBoxSize.value,
    })
    return c.json(type, 201)
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return c.json({ error: 'This UPC is already linked to another ammo type' }, 409)
    }
    throw err
  }
})

// GET /ammo/upc/:code — 3-tier UPC lookup (Tier 1 local -> Tier 2 UPCitemdb -> Tier 3 fallback)
ammo.get('/upc/:code', async (c) => {
  const userId = getUserId(c)
  const rawCode = c.req.param('code')
  const code = normalizeUpc(rawCode)

  if (!code || !isValidUpcCode(code)) {
    return c.json({ error: 'Invalid UPC / barcode format' }, 400)
  }

  // Tier 1: Local ammo_types match
  const localMatch = await ammoRepository.getAmmoTypeByUpc(userId, code)
  if (localMatch) {
    const balance = await ammoRepository.getAmmoTypeBalance(localMatch.id)
    return c.json({
      tier: 1,
      code,
      matched: true,
      ammoType: { ...localMatch, balance },
      suggestion: null,
      externalStatus: 'skipped',
      externalMessage: null,
    })
  }

  // Tier 2: Public UPCitemdb trial lookup (safe fallback on miss / rate-limit / offline)
  const skipExternal = c.req.query('skipExternal') === '1'
  if (skipExternal) {
    return c.json({
      tier: 3,
      code,
      matched: false,
      ammoType: null,
      suggestion: null,
      externalStatus: 'skipped',
      externalMessage: 'External lookup skipped.',
    })
  }

  const external = await lookupUpcExternal(code)
  if (external.status === 'hit' && external.suggestion) {
    return c.json({
      tier: 2,
      code,
      matched: false,
      ammoType: null,
      suggestion: external.suggestion,
      externalStatus: 'hit',
      externalMessage: null,
    })
  }

  // Tier 3: Manual link or create fallback
  return c.json({
    tier: 3,
    code,
    matched: false,
    ammoType: null,
    suggestion: null,
    externalStatus: external.status,
    externalMessage: external.message ?? null,
  })
})

// GET /ammo/types/:id/transactions  — full transaction history for one ammo type
ammo.get('/types/:id/transactions', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const type = await ammoRepository.getAmmoType(id, userId)
  if (!type) return c.json({ error: 'Not found' }, 404)
  const transactions = await ammoRepository.listTransactionsForAmmoType(userId, id)
  return c.json(transactions)
})

// GET /ammo/types/:id
ammo.get('/types/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const type = await ammoRepository.getAmmoType(id, userId)
  if (!type) return c.json({ error: 'Not found' }, 404)
  return c.json(type)
})

// PATCH /ammo/types/:id
ammo.patch('/types/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const patch: Record<string, unknown> = { ...body }

  if (body.upc !== undefined) {
    const parsedUpc = parseOptionalUpc(body.upc)
    if (!parsedUpc.ok) return c.json({ error: parsedUpc.error }, 400)
    if (parsedUpc.value) {
      const existing = await ammoRepository.getAmmoTypeByUpc(userId, parsedUpc.value)
      if (existing && existing.id !== id) {
        return c.json(
          { error: `UPC ${parsedUpc.value} is already linked to "${existing.name}"`, existingAmmoTypeId: existing.id },
          409,
        )
      }
    }
    patch.upc = parsedUpc.value
  }

  if (body.boxSize !== undefined) {
    const parsedBoxSize = parseOptionalBoxSize(body.boxSize)
    if (!parsedBoxSize.ok) return c.json({ error: parsedBoxSize.error }, 400)
    patch.boxSize = parsedBoxSize.value
  }

  try {
    const updated = await ammoRepository.updateAmmoType(id, userId, patch)
    if (!updated) return c.json({ error: 'Not found' }, 404)
    return c.json(updated)
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return c.json({ error: 'This UPC is already linked to another ammo type' }, 409)
    }
    throw err
  }
})

// DELETE /ammo/types/:id
ammo.delete('/types/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))

  const type = await ammoRepository.getAmmoType(id, userId)
  if (!type) return c.json({ error: 'Not found' }, 404)

  const hasEntries = await ammoRepository.hasLedgerEntriesForType(id)
  if (hasEntries) {
    return c.json({ error: 'Cannot delete — ledger entries exist for this ammo type' }, 409)
  }

  await ammoRepository.deleteAmmoType(id, userId)
  return new Response(null, { status: 204 })
})

// ── Transactions ────────────────────────────────────────────────────────────

// POST /ammo/transactions
ammo.post('/transactions', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const { type, note, occurredAt, price, vendor, entries: userEntries } = body

  if (!type || !VALID_TX_TYPES.has(type)) {
    return c.json({ error: `type must be one of: ${[...VALID_TX_TYPES].join(', ')}` }, 400)
  }
  if (!occurredAt) {
    return c.json({ error: 'occurredAt is required' }, 400)
  }
  if (!Array.isArray(userEntries) || userEntries.length === 0) {
    return c.json({ error: 'Ledger entries must sum to zero' }, 422)
  }

  let dbEntries: { ammoTypeId: number; quantity: number; location: string; isBalancing: boolean }[]

  if (userEntries.length === 1) {
    // Single entry: auto-add equity balancing entry
    const { ammoTypeId, quantity } = userEntries[0]
    dbEntries = [
      { ammoTypeId, quantity, location: 'storage', isBalancing: false },
      { ammoTypeId, quantity: -quantity, location: 'equity', isBalancing: true },
    ]
  } else {
    // Multiple entries: must sum to 0 (user-provided)
    const sum = userEntries.reduce((acc: number, e: { quantity: number }) => acc + e.quantity, 0)
    if (sum !== 0) {
      return c.json({ error: 'Ledger entries must sum to zero' }, 422)
    }
    dbEntries = userEntries.map((e: { ammoTypeId: number; quantity: number }) => ({
      ammoTypeId: e.ammoTypeId,
      quantity: e.quantity,
      location: 'storage',
      isBalancing: false,
    }))
  }

  const tx = await ammoRepository.createTransactionWithEntries({
    userId,
    type,
    note,
    occurredAt,
    price,
    vendor,
    entries: dbEntries,
  })

  return c.json(tx, 201)
})

// GET /ammo/transactions
ammo.get('/transactions', async (c) => {
  const userId = getUserId(c)
  const { type, ammoTypeId, occurredAfter, occurredBefore } = c.req.query()
  const txs = await ammoRepository.listTransactions(userId, {
    type: type || undefined,
    ammoTypeId: ammoTypeId ? Number(ammoTypeId) : undefined,
    occurredAfter: occurredAfter || undefined,
    occurredBefore: occurredBefore || undefined,
  })
  return c.json(txs)
})

// GET /ammo/transactions/:id
ammo.get('/transactions/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const tx = await ammoRepository.getTransaction(id, userId)
  if (!tx) return c.json({ error: 'Not found' }, 404)
  return c.json(tx)
})

// ── Inventory ───────────────────────────────────────────────────────────────

// GET /ammo/inventory
ammo.get('/inventory', async (c) => {
  const userId = getUserId(c)
  const inventory = await ammoRepository.getInventory(userId)
  return c.json(inventory)
})

// ── Range Day Sessions ───────────────────────────────────────────────────────

function parseRangeGear(raw: unknown): { ok: true; value: RangeDayGearPlan | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: null }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'rangeGear must be an object or null' }
  }
  const obj = raw as Record<string, unknown>
  const rawMags = obj.magazines === undefined ? [] : obj.magazines
  const rawAccs = obj.accessories === undefined ? [] : obj.accessories
  const rawEssentials = obj.essentials === undefined ? [] : obj.essentials
  if (!Array.isArray(rawMags) || !Array.isArray(rawAccs) || !Array.isArray(rawEssentials)) {
    return { ok: false, error: 'rangeGear magazines, accessories, and essentials must be arrays' }
  }

  const magazines: RangeDayGearPlan['magazines'] = []
  for (const m of rawMags) {
    if (!m || typeof m !== 'object') return { ok: false, error: 'Invalid magazine entry in rangeGear' }
    const rec = m as Record<string, unknown>
    const weaponId = Number(rec.weaponId)
    const magazineId = Number(rec.magazineId)
    const quantity = Math.floor(Number(rec.quantity))
    if (!Number.isFinite(weaponId) || !Number.isFinite(magazineId) || !Number.isFinite(quantity) || quantity < 0) {
      return { ok: false, error: 'Invalid magazine entry in rangeGear' }
    }
    magazines.push({
      weaponId,
      magazineId,
      label: typeof rec.label === 'string' ? rec.label : 'Magazine',
      quantity,
      packed: Boolean(rec.packed),
    })
  }

  const accessories: RangeDayGearPlan['accessories'] = []
  for (const a of rawAccs) {
    if (!a || typeof a !== 'object') return { ok: false, error: 'Invalid accessory entry in rangeGear' }
    const rec = a as Record<string, unknown>
    const weaponId = rec.weaponId == null ? null : Number(rec.weaponId)
    const accessoryId = Number(rec.accessoryId)
    if ((weaponId !== null && !Number.isFinite(weaponId)) || !Number.isFinite(accessoryId)) {
      return { ok: false, error: 'Invalid accessory entry in rangeGear' }
    }
    accessories.push({
      weaponId,
      accessoryId,
      name: typeof rec.name === 'string' ? rec.name : 'Accessory',
      category: typeof rec.category === 'string' ? rec.category : 'other',
      mounted: Boolean(rec.mounted),
      packed: Boolean(rec.packed),
    })
  }

  const essentials: RangeDayGearPlan['essentials'] = []
  for (const e of rawEssentials) {
    if (!e || typeof e !== 'object') return { ok: false, error: 'Invalid essential entry in rangeGear' }
    const rec = e as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    const label = typeof rec.label === 'string' ? rec.label.trim() : ''
    if (!id || !label) return { ok: false, error: 'Each essential requires non-empty id and label' }
    essentials.push({ id, label, packed: Boolean(rec.packed) })
  }

  const plan: RangeDayGearPlan = { magazines, accessories, essentials }
  if (obj.packedWeaponIds !== undefined) {
    if (!Array.isArray(obj.packedWeaponIds)) return { ok: false, error: 'packedWeaponIds must be an array' }
    plan.packedWeaponIds = Array.from(
      new Set(obj.packedWeaponIds.map(v => Number(v)).filter(v => Number.isFinite(v))),
    )
  }
  if (obj.packedAmmoIds !== undefined) {
    if (!Array.isArray(obj.packedAmmoIds)) return { ok: false, error: 'packedAmmoIds must be an array' }
    plan.packedAmmoIds = Array.from(
      new Set(obj.packedAmmoIds.map(v => Number(v)).filter(v => Number.isFinite(v))),
    )
  }
  return { ok: true, value: plan }
}

// POST /ammo/range-days  — start a session
ammo.post('/range-days', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const { ammo: ammoItems, note, staged } = body

  if (!Array.isArray(ammoItems) || ammoItems.length === 0) {
    return c.json({ error: 'ammo is required and must be a non-empty array' }, 400)
  }

  let rangeGear: RangeDayGearPlan | null | undefined
  if (body.rangeGear !== undefined) {
    const parsed = parseRangeGear(body.rangeGear)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    rangeGear = parsed.value
  }

  // Aggregate requested quantities per ammo type (guard against duplicates / bad input)
  const totalsByType = new Map<number, number>()
  for (const item of ammoItems) {
    if (!item?.ammoTypeId || !(item.quantity > 0)) {
      return c.json({ error: 'Each ammo item requires a positive ammoTypeId and quantity' }, 400)
    }
    totalsByType.set(item.ammoTypeId, (totalsByType.get(item.ammoTypeId) ?? 0) + item.quantity)
  }

  // Reject if any type requests more than is in storage (no negative storage)
  const inventory = await ammoRepository.getInventory(userId)
  const balanceByType = new Map(inventory.map(i => [i.id, i.balance]))
  for (const [ammoTypeId, qty] of totalsByType) {
    const available = balanceByType.get(ammoTypeId) ?? 0
    if (qty > available) {
      return c.json(
        { error: `Not enough ammo (type ${ammoTypeId}) in storage: have ${available}, requested ${qty}` },
        422,
      )
    }
  }

  const weapons = Array.isArray(body.weapons) ? body.weapons.map((w: number) => Number(w)) : []

  // Staged pack: record guns + pack list, move nothing until Start.
  // Only one staged pack at a time — start or delete the current one first.
  if (staged) {
    const existing = await ammoRepository.listRangeDaySessions(userId)
    if (existing.some(s => s.startedAt == null)) {
      return c.json({ error: 'You already have a staged pack — start or delete it first' }, 409)
    }
    const pack = [...totalsByType.entries()].map(([ammoTypeId, quantity]) => ({ ammoTypeId, quantity }))
    const session = await ammoRepository.createRangeDaySession({ userId, note, staged: true, stagedBag: pack, rangeGear })
    await ammoRepository.createRangeDayWeapons(session.id, weapons)
    const broughtWeapons = await ammoRepository.listRangeDayWeapons(session.id)
    return c.json({ ...session, bag: [], weapons: broughtWeapons, transactions: [] }, 201)
  }

  // Create the session first
  const session = await ammoRepository.createRangeDaySession({ userId, note, rangeGear })

  // Record the guns brought to this session (optional)
  await ammoRepository.createRangeDayWeapons(session.id, weapons)

  // Build entries: for each ammo type, -qty from storage, +qty into bag
  const occurredAt = new Date().toISOString()
  const entries = [...totalsByType.entries()].flatMap(([ammoTypeId, qty]) => [
    { ammoTypeId, quantity: -qty, location: 'storage', isBalancing: false },
    { ammoTypeId, quantity: qty, location: 'bag', isBalancing: false },
  ])

  const tx = await ammoRepository.createTransactionWithEntries({
    userId,
    type: 'range_day_start',
    note: note ?? null,
    occurredAt,
    rangeDaySessionId: session.id,
    entries,
  })

  const bag = await ammoRepository.getBagContents(session.id)
  const broughtWeapons = await ammoRepository.listRangeDayWeapons(session.id)

  return c.json({ ...session, bag, weapons: broughtWeapons, transactions: [tx] }, 201)
})

// POST /ammo/range-days/:id/start — start a staged session (clock + stock move)
ammo.post('/range-days/:id/start', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.startedAt != null) return c.json({ error: 'Session already started' }, 409)
  const sessions = await ammoRepository.listRangeDaySessions(userId)
  if (sessions.some(s => s.startedAt != null && s.endedAt == null)) {
    return c.json({ error: 'Another range day is already active' }, 409)
  }
  const pack: { ammoTypeId: number; quantity: number }[] = (session.stagedBag as any) ?? []
  const inventory = await ammoRepository.getInventory(userId)
  const balanceByType = new Map(inventory.map(i => [i.id, i.balance]))
  for (const item of pack) {
    const available = balanceByType.get(item.ammoTypeId) ?? 0
    if (item.quantity > available) {
      return c.json({ error: `Not enough ammo (type ${item.ammoTypeId}) in storage: have ${available}, requested ${item.quantity}` }, 422)
    }
  }
  const occurredAt = new Date().toISOString()
  const entries = pack.flatMap(item => [
    { ammoTypeId: item.ammoTypeId, quantity: -item.quantity, location: 'storage', isBalancing: false },
    { ammoTypeId: item.ammoTypeId, quantity: item.quantity, location: 'bag', isBalancing: false },
  ])
  const tx = await ammoRepository.createTransactionWithEntries({
    userId,
    type: 'range_day_start',
    note: session.note,
    occurredAt,
    rangeDaySessionId: id,
    entries,
  })
  const started = await ammoRepository.startStagedSession(id)
  const bag = await ammoRepository.getBagContents(id)
  const broughtWeapons = await ammoRepository.listRangeDayWeapons(id)
  return c.json({ ...started, bag, weapons: broughtWeapons, transactions: [tx] }, 200)
})

// PATCH /ammo/range-days/:id/gear — update rangeGear / packing checklist on staged or active sessions
ammo.patch('/range-days/:id/gear', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  const body = await c.req.json()
  if (body.rangeGear === undefined) {
    return c.json({ error: 'rangeGear is required' }, 400)
  }
  const parsed = parseRangeGear(body.rangeGear)
  if (!parsed.ok) return c.json({ error: parsed.error }, 400)
  const updated = await ammoRepository.updateRangeDayGear(id, parsed.value)
  return c.json(updated)
})

// PATCH /ammo/range-days/:id — edit a staged pack (note/ammo/weapons/rangeGear)
ammo.patch('/range-days/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.startedAt != null) return c.json({ error: 'Only staged packs can be edited' }, 409)
  const body = await c.req.json()
  const patch: {
    note?: string | null
    weapons?: number[]
    ammo?: { ammoTypeId: number; quantity: number }[]
    rangeGear?: RangeDayGearPlan | null
  } = {}
  if (body.note !== undefined) patch.note = body.note ?? null
  if (body.weapons !== undefined) {
    if (!Array.isArray(body.weapons)) return c.json({ error: 'weapons must be an array' }, 400)
    patch.weapons = body.weapons.map((w: number) => Number(w)).filter((w: number) => Number.isFinite(w))
  }
  if (body.ammo !== undefined) {
    if (!Array.isArray(body.ammo)) return c.json({ error: 'ammo must be an array' }, 400)
    const totalsByType = new Map<number, number>()
    for (const item of body.ammo) {
      if (!item?.ammoTypeId || !(item.quantity > 0)) {
        return c.json({ error: 'Each ammo item requires a positive ammoTypeId and quantity' }, 400)
      }
      totalsByType.set(item.ammoTypeId, (totalsByType.get(item.ammoTypeId) ?? 0) + item.quantity)
    }
    const inventory = await ammoRepository.getInventory(userId)
    const balanceByType = new Map(inventory.map(i => [i.id, i.balance]))
    for (const [ammoTypeId, qty] of totalsByType) {
      const available = balanceByType.get(ammoTypeId) ?? 0
      if (qty > available) {
        return c.json({ error: `Not enough ammo (type ${ammoTypeId}) in storage: have ${available}, requested ${qty}` }, 422)
      }
    }
    patch.ammo = [...totalsByType.entries()].map(([ammoTypeId, quantity]) => ({ ammoTypeId, quantity }))
  }
  if (body.rangeGear !== undefined) {
    const parsed = parseRangeGear(body.rangeGear)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    patch.rangeGear = parsed.value
  }
  const updated = await ammoRepository.updateStagedSession(id, patch)
  return c.json(updated)
})

// DELETE /ammo/range-days/:id — delete a staged pack (nothing moved yet)
ammo.delete('/range-days/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.startedAt != null) return c.json({ error: 'Only staged packs can be deleted' }, 409)
  await ammoRepository.deleteStagedSession(id, userId)
  return new Response(null, { status: 204 })
})

// GET /ammo/range-days
ammo.get('/range-days', async (c) => {
  const userId = getUserId(c)
  const sessions = await ammoRepository.listRangeDaySessionsWithSummary(userId)
  return c.json(sessions)
})

// GET /ammo/range-days/:id
ammo.get('/range-days/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)

  const entryBag = await ammoRepository.getBagContents(id)
  const bag = session.startedAt == null
    ? ((session.stagedBag as any) ?? []).map((a: any) => ({ ammoTypeId: a.ammoTypeId, taken: a.quantity, acquired: 0, inBag: a.quantity }))
    : entryBag
  const weapons = await ammoRepository.listRangeDayWeapons(id)
  const strings = await ammoRepository.listRangeDayStrings(id)
  const gunLoaded = await gunLoadedWithTimestamps(id)

  return c.json({ ...session, bag, weapons, strings, gunLoaded })
})

ammo.get('/range-days/:id/transactions', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  return c.json(await ammoRepository.listTransactionsForRangeDay(id, userId))
})

// POST /ammo/range-days/:id/acquire  — on-site purchase
ammo.post('/range-days/:id/acquire', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  if (session.startedAt == null) return c.json({ error: 'Range day has not started yet' }, 409)

  const body = await c.req.json()
  const { ammo: ammoItems, note, price, vendor } = body

  if (!Array.isArray(ammoItems) || ammoItems.length === 0) {
    return c.json({ error: 'ammo is required and must be a non-empty array' }, 400)
  }

  // On-site purchase: goes straight to bag, balanced by equity
  const occurredAt = new Date().toISOString()
  const entries = ammoItems.flatMap((item: { ammoTypeId: number; quantity: number }) => [
    { ammoTypeId: item.ammoTypeId, quantity: item.quantity, location: 'bag', isBalancing: false },
    { ammoTypeId: item.ammoTypeId, quantity: -item.quantity, location: 'equity', isBalancing: true },
  ])

  // Use first item's price/vendor if provided at item level, else use body-level
  const txPrice = ammoItems[0]?.price ?? price ?? null
  const txVendor = ammoItems[0]?.vendor ?? vendor ?? null

  const tx = await ammoRepository.createTransactionWithEntries({
    userId,
    type: 'acquisition',
    note: note ?? null,
    occurredAt,
    price: txPrice,
    vendor: txVendor,
    rangeDaySessionId: id,
    entries,
  })

  const bag = await ammoRepository.getBagContents(id)
  return c.json({ transaction: tx, bag })
})

// ── Load / Shoot / Return (live shooting flow) ────────────────────────────

function gunLoadedToArr(map: Map<string, number>, loadedAt?: Map<string, string>) {
  return Array.from(map.entries()).map(([key, rounds]) => {
    const [weaponId, ammoTypeId] = key.split(':').map(Number)
    return { weaponId, ammoTypeId, rounds, loadedAt: loadedAt?.get(key) ?? null }
  })
}

/** gunLoaded counts + latest load timestamp per (weapon, ammo). */
async function gunLoadedWithTimestamps(sessionId: number) {
  const [map, at] = await Promise.all([
    ammoRepository.getGunLoaded(sessionId),
    ammoRepository.getLastLoadAt(sessionId),
  ])
  return gunLoadedToArr(map, at)
}

ammo.post('/range-days/:id/load', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  if (session.startedAt == null) return c.json({ error: 'Range day has not started yet' }, 409)
  const body = await c.req.json()
  const { weaponId, ammoTypeId, rounds } = body
  if (!weaponId || !ammoTypeId || !rounds || rounds <= 0) {
    return c.json({ error: 'weaponId, ammoTypeId, and positive rounds are required' }, 400)
  }
  try {
    await ammoRepository.createLoad({ userId, sessionId: id, weaponId: Number(weaponId), ammoTypeId: Number(ammoTypeId), rounds: Number(rounds) })
  } catch {
    return c.json({ error: 'Not enough ammo in bag' }, 422)
  }
  const bag = await ammoRepository.getBagContents(id)
  const gunLoaded = await gunLoadedWithTimestamps(id)
  return c.json({ bag, gunLoaded })
})

ammo.post('/range-days/:id/shoot', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  if (session.startedAt == null) return c.json({ error: 'Range day has not started yet' }, 409)
  const body = await c.req.json()
  const { weaponId, ammoTypeId, rounds, note, occurredAt } = body
  if (!weaponId || !ammoTypeId || !rounds || rounds <= 0) {
    return c.json({ error: 'weaponId, ammoTypeId, and positive rounds are required' }, 400)
  }
  let str
  try {
    str = await ammoRepository.createShoot({ userId, sessionId: id, weaponId: Number(weaponId), ammoTypeId: Number(ammoTypeId), rounds: Number(rounds), note: note ?? null, occurredAt })
  } catch {
    return c.json({ error: 'Not enough loaded ammo for this weapon/ammo' }, 422)
  }
  const bag = await ammoRepository.getBagContents(id)
  const gunLoaded = await gunLoadedWithTimestamps(id)
  return c.json({ string: str, bag, gunLoaded })
})

ammo.post('/range-days/:id/return', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  if (session.startedAt == null) return c.json({ error: 'Range day has not started yet' }, 409)
  const body = await c.req.json()
  const { weaponId, ammoTypeId, rounds } = body
  if (!weaponId || !ammoTypeId || !rounds || rounds <= 0) {
    return c.json({ error: 'weaponId, ammoTypeId, and positive rounds are required' }, 400)
  }
  try {
    await ammoRepository.createReturn({ userId, sessionId: id, weaponId: Number(weaponId), ammoTypeId: Number(ammoTypeId), rounds: Number(rounds) })
  } catch {
    return c.json({ error: 'Not enough loaded ammo to return' }, 422)
  }
  const bag = await ammoRepository.getBagContents(id)
  const gunLoaded = await gunLoadedWithTimestamps(id)
  return c.json({ bag, gunLoaded })
})

ammo.delete('/range-days/:id/strings/:stringId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const stringId = Number(c.req.param('stringId'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  if (session.startedAt == null) return c.json({ error: 'Range day has not started yet' }, 409)
  try {
    await ammoRepository.deleteRangeDayString(stringId, userId)
  } catch {
    return c.json({ error: 'String not found' }, 404)
  }
  const bag = await ammoRepository.getBagContents(id)
  const gunLoaded = await gunLoadedWithTimestamps(id)
  const strings = await ammoRepository.listRangeDayStrings(id)
  return c.json({ bag, gunLoaded, strings })
})

// POST /ammo/range-days/:id/end  — end session
ammo.post('/range-days/:id/end', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const session = await ammoRepository.getRangeDaySession(id, userId)
  if (!session) return c.json({ error: 'Not found' }, 404)
  if (session.endedAt != null) return c.json({ error: 'Session already ended' }, 409)
  if (session.startedAt == null) return c.json({ error: 'Range day has not started yet' }, 409)

  const body = await c.req.json()
  const { returnAmmo: providedReturn } = body

  // Get current bag contents
  const bagContents = await ammoRepository.getBagContents(id)

  // New shoot-tracked flow omits returnAmmo → return everything still in the bag.
  // Legacy flow supplies it → keeps the derived-expenditure behavior (and tests).
  const returnAmmo = providedReturn ?? bagContents.map(b => ({ ammoTypeId: b.ammoTypeId, quantity: b.inBag }))

  // Any ammo still loaded in a gun (not shot, not returned) must go back to
  // storage at end-of-day, otherwise it vanishes from the ledger. Unload it first.
  const gunLoaded = await ammoRepository.getGunLoaded(id)
  const unloadEntries: { ammoTypeId: number; weaponId: number; quantity: number; location: string; isBalancing: boolean }[] = []
  for (const [key, rounds] of gunLoaded.entries()) {
    if (rounds <= 0) continue
    const [weaponId, ammoTypeId] = key.split(':').map(Number)
    unloadEntries.push({ ammoTypeId, weaponId, quantity: -rounds, location: 'gun', isBalancing: false })
    unloadEntries.push({ ammoTypeId, quantity: rounds, location: 'storage', isBalancing: false })
  }

  // Build a map of inBag quantities
  const inBagMap = new Map<number, number>()
  for (const item of bagContents) {
    inBagMap.set(item.ammoTypeId, item.inBag)
  }

  // Validate: cannot return more than in bag
  for (const ret of returnAmmo as { ammoTypeId: number; quantity: number }[]) {
    const available = inBagMap.get(ret.ammoTypeId) ?? 0
    if (ret.quantity > available) {
      return c.json({ error: 'Cannot return more than in the bag' }, 422)
    }
  }

  // Build return map
  const returnMap = new Map<number, number>()
  for (const ret of returnAmmo as { ammoTypeId: number; quantity: number }[]) {
    returnMap.set(ret.ammoTypeId, ret.quantity)
  }

  // Build entries for range_day_end transaction
  const entries: { ammoTypeId: number; quantity: number; location: string; isBalancing: boolean }[] = []

  for (const { ammoTypeId, inBag } of bagContents) {
    const returnQty = returnMap.get(ammoTypeId) ?? 0
    const expendQty = inBag - returnQty

    if (returnQty > 0) {
      // Return from bag to storage
      entries.push({ ammoTypeId, quantity: -returnQty, location: 'bag', isBalancing: false })
      entries.push({ ammoTypeId, quantity: returnQty, location: 'storage', isBalancing: false })
    }

    if (expendQty > 0) {
      // Derived expenditure: remove from bag, balance with equity
      entries.push({ ammoTypeId, quantity: -expendQty, location: 'bag', isBalancing: false })
      entries.push({ ammoTypeId, quantity: expendQty, location: 'equity', isBalancing: true })
    }
  }

  const occurredAt = new Date().toISOString()

  // Create the range_day_end transaction (only if there are entries)
  let tx = null
  const allEntries = [...unloadEntries, ...entries]
  if (allEntries.length > 0) {
    tx = await ammoRepository.createTransactionWithEntries({
      userId,
      type: 'range_day_end',
      occurredAt,
      rangeDaySessionId: id,
      entries: allEntries,
    })
  }

  const endedSession = await ammoRepository.endRangeDaySession(id)

  return c.json({ session: endedSession, transaction: tx })
})

export default ammo
