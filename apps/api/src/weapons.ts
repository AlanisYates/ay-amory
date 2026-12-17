import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import { weaponsRepository, expandSatisfiedScheduleIds, ACCESSORY_CATEGORIES } from './weapons-repository'
import { documentsRepository } from './documents-repository'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'

const VALID_WEAPON_TYPES = new Set(['handgun', 'rifle', 'shotgun'])
const VALID_ACCESSORY_CATEGORIES = new Set<string>(ACCESSORY_CATEGORIES)
const VALID_NFA_STATUSES = new Set(['pending', 'approved'])
const VALID_NFA_TYPES = new Set(['sbr', 'suppressor', 'sbs', 'aow', 'dd', 'mg'])
const VALID_NFA_FORM_TYPES = new Set(['form_1', 'form_4', 'form_5'])
const VALID_NFA_REGISTRATION_TYPES = new Set(['individual', 'trust'])

function trimOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function parseOptionalDate(v: unknown, field: string): Date | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  const d = new Date(String(v))
  if (isNaN(d.getTime())) throw new HTTPException(400, { message: `Invalid ${field}` })
  return d
}

function parseOptionalInt(v: unknown, field: string): number | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new HTTPException(400, { message: `${field} must be a non-negative integer` })
  return n
}

function parseOptionalEnum(v: unknown, field: string, valid: Set<string>): string | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  if (typeof v !== 'string' || !valid.has(v)) throw new HTTPException(400, { message: `${field} is invalid` })
  return v
}

async function parseNfaAndPurchaseFields(body: any, userId: number): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const purchasedAt = parseOptionalDate(body.purchasedAt, 'purchasedAt')
  if (purchasedAt !== undefined) out.purchasedAt = purchasedAt
  const vendor = body.vendor !== undefined ? trimOrNull(body.vendor) : undefined
  if (vendor !== undefined) out.vendor = vendor
  const purchasePriceCents = parseOptionalInt(body.purchasePriceCents, 'purchasePriceCents')
  if (purchasePriceCents !== undefined) out.purchasePriceCents = purchasePriceCents
  const fflName = body.fflName !== undefined ? trimOrNull(body.fflName) : undefined
  if (fflName !== undefined) out.fflName = fflName
  const fflTransferFeeCents = parseOptionalInt(body.fflTransferFeeCents, 'fflTransferFeeCents')
  if (fflTransferFeeCents !== undefined) out.fflTransferFeeCents = fflTransferFeeCents
  const orderNumber = body.orderNumber !== undefined ? trimOrNull(body.orderNumber) : undefined
  if (orderNumber !== undefined) out.orderNumber = orderNumber

  if (body.isNfa !== undefined) out.isNfa = Boolean(body.isNfa)
  const nfaStatus = parseOptionalEnum(body.nfaStatus, 'nfaStatus', VALID_NFA_STATUSES)
  if (nfaStatus !== undefined) out.nfaStatus = nfaStatus
  const nfaType = parseOptionalEnum(body.nfaType, 'nfaType', VALID_NFA_TYPES)
  if (nfaType !== undefined) out.nfaType = nfaType
  const nfaFormType = parseOptionalEnum(body.nfaFormType, 'nfaFormType', VALID_NFA_FORM_TYPES)
  if (nfaFormType !== undefined) out.nfaFormType = nfaFormType
  const nfaControlNumber = body.nfaControlNumber !== undefined ? trimOrNull(body.nfaControlNumber) : undefined
  if (nfaControlNumber !== undefined) out.nfaControlNumber = nfaControlNumber
  const nfaSubmittedAt = parseOptionalDate(body.nfaSubmittedAt, 'nfaSubmittedAt')
  if (nfaSubmittedAt !== undefined) out.nfaSubmittedAt = nfaSubmittedAt
  const nfaApprovedAt = parseOptionalDate(body.nfaApprovedAt, 'nfaApprovedAt')
  if (nfaApprovedAt !== undefined) out.nfaApprovedAt = nfaApprovedAt
  const nfaRegistrationType = parseOptionalEnum(body.nfaRegistrationType, 'nfaRegistrationType', VALID_NFA_REGISTRATION_TYPES)
  if (nfaRegistrationType !== undefined) out.nfaRegistrationType = nfaRegistrationType

  if (body.nfaTrustDocumentId !== undefined) {
    if (body.nfaTrustDocumentId === null || body.nfaTrustDocumentId === '') {
      out.nfaTrustDocumentId = null
    } else {
      const docId = Number(body.nfaTrustDocumentId)
      if (!Number.isInteger(docId) || docId <= 0) throw new HTTPException(400, { message: 'nfaTrustDocumentId must be a positive integer' })
      const doc = await documentsRepository.getDocument(docId, userId)
      if (!doc) throw new HTTPException(400, { message: 'nfaTrustDocumentId not found' })
      out.nfaTrustDocumentId = docId
    }
  }

  const nfaEngravingText = body.nfaEngravingText !== undefined ? trimOrNull(body.nfaEngravingText) : undefined
  if (nfaEngravingText !== undefined) out.nfaEngravingText = nfaEngravingText
  const nfaBarrelLength = body.nfaBarrelLength !== undefined ? trimOrNull(body.nfaBarrelLength) : undefined
  if (nfaBarrelLength !== undefined) out.nfaBarrelLength = nfaBarrelLength
  const nfaOverallLength = body.nfaOverallLength !== undefined ? trimOrNull(body.nfaOverallLength) : undefined
  if (nfaOverallLength !== undefined) out.nfaOverallLength = nfaOverallLength

  return out
}

const weapons = new Hono()

weapons.use('/*', jwt({ secret: JWT_SECRET, alg: 'HS256' }))

weapons.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status)
  }
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

function getUserId(c: Context): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (c as any).get('jwtPayload').sub as number
}

weapons.get('/', async (c) => {
  const userId = getUserId(c)
  return c.json(await weaponsRepository.listWeapons(userId))
})

weapons.post('/', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const { name, brand, caliber, type, serialNumber, notes, initialRounds } = body

  if (!name || !caliber || !type) {
    return c.json({ error: 'name, caliber, and type are required' }, 400)
  }
  if (!VALID_WEAPON_TYPES.has(type)) {
    return c.json({ error: `type must be one of: ${[...VALID_WEAPON_TYPES].join(', ')}` }, 400)
  }
  if (initialRounds != null && (!Number.isFinite(Number(initialRounds)) || Number(initialRounds) < 0)) {
    return c.json({ error: 'initialRounds must be a non-negative number' }, 400)
  }

  const normalizedBrand = typeof brand === 'string' && brand.trim() ? brand.trim() : null
  const extra = await parseNfaAndPurchaseFields(body, userId)

  const weapon = await weaponsRepository.createWeapon({
    userId,
    name,
    brand: normalizedBrand,
    caliber,
    type,
    serialNumber: serialNumber ?? null,
    notes: notes ?? null,
    initialRounds: initialRounds != null ? Math.floor(Number(initialRounds)) : 0,
    ...(extra as any),
  })
  return c.json(weapon, 201)
})

weapons.get('/firing-summary', async (c) => {
  const userId = getUserId(c)
  return c.json(await weaponsRepository.getWeaponFiringTotals(userId))
})

weapons.get('/maintenance-summary', async (c) => {
  const userId = getUserId(c)
  return c.json(await weaponsRepository.getMaintenanceSummary(userId))
})

weapons.get('/gear-summary', async (c) => {
  const userId = getUserId(c)
  return c.json(await weaponsRepository.getGearSummary(userId))
})

weapons.get('/accessories', async (c) => {
  const userId = getUserId(c)
  return c.json(await weaponsRepository.listAllAccessories(userId))
})

weapons.post('/accessories', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return c.json({ error: 'name is required' }, 400)

  const category = typeof body.category === 'string' ? body.category.trim().toLowerCase() : ''
  if (!VALID_ACCESSORY_CATEGORIES.has(category)) {
    return c.json({ error: `category must be one of: ${[...VALID_ACCESSORY_CATEGORIES].join(', ')}` }, 400)
  }

  let weaponId: number | null = null
  if (body.weaponId !== undefined && body.weaponId !== null && body.weaponId !== '') {
    const wid = Number(body.weaponId)
    if (!Number.isInteger(wid) || wid <= 0) {
      return c.json({ error: 'weaponId must be a valid weapon ID' }, 400)
    }
    const weapon = await weaponsRepository.getWeapon(wid, userId)
    if (!weapon) return c.json({ error: 'Weapon not found' }, 404)
    weaponId = wid
  }

  const mounted = weaponId != null ? (body.mounted !== undefined ? Boolean(body.mounted) : true) : false
  const extra = await parseNfaAndPurchaseFields(body, userId)
  const created = await weaponsRepository.createAccessory({
    userId,
    weaponId,
    mounted,
    category,
    name,
    brand: trimOrNull(body.brand),
    serialNumber: trimOrNull(body.serialNumber),
    batteryType: trimOrNull(body.batteryType),
    notes: trimOrNull(body.notes),
    ...(extra as any),
  })
  return c.json(created, 201)
})

weapons.patch('/accessories/:accessoryId', async (c) => {
  const userId = getUserId(c)
  const accessoryId = Number(c.req.param('accessoryId'))
  const existing = await weaponsRepository.getAccessory(accessoryId, userId)
  if (!existing) return c.json({ error: 'Accessory not found' }, 404)

  const body = await c.req.json()
  const patch: Record<string, unknown> = {}

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return c.json({ error: 'name cannot be empty' }, 400)
    patch.name = name
  }
  if (body.category !== undefined) {
    const category = typeof body.category === 'string' ? body.category.trim().toLowerCase() : ''
    if (!VALID_ACCESSORY_CATEGORIES.has(category)) {
      return c.json({ error: `category must be one of: ${[...VALID_ACCESSORY_CATEGORIES].join(', ')}` }, 400)
    }
    patch.category = category
  }
  if (body.weaponId !== undefined) {
    if (body.weaponId === null || body.weaponId === '') {
      patch.weaponId = null
      patch.mounted = false
    } else {
      const wid = Number(body.weaponId)
      if (!Number.isInteger(wid) || wid <= 0) {
        return c.json({ error: 'weaponId must be a valid weapon ID' }, 400)
      }
      const weapon = await weaponsRepository.getWeapon(wid, userId)
      if (!weapon) return c.json({ error: 'Weapon not found' }, 404)
      patch.weaponId = wid
      if (body.mounted === undefined && existing.weaponId == null) {
        patch.mounted = true
      }
    }
  }
  if (body.mounted !== undefined) {
    const nextWeaponId = patch.weaponId !== undefined ? patch.weaponId : existing.weaponId
    patch.mounted = nextWeaponId != null ? Boolean(body.mounted) : false
  }
  if (body.brand !== undefined) patch.brand = trimOrNull(body.brand)
  if (body.serialNumber !== undefined) patch.serialNumber = trimOrNull(body.serialNumber)
  if (body.batteryType !== undefined) patch.batteryType = trimOrNull(body.batteryType)
  if (body.notes !== undefined) patch.notes = trimOrNull(body.notes)

  const extra = await parseNfaAndPurchaseFields(body, userId)
  Object.assign(patch, extra)

  const updated = await weaponsRepository.updateAccessory(accessoryId, userId, patch)
  if (!updated) return c.json({ error: 'Accessory not found' }, 404)
  return c.json(updated)
})

weapons.delete('/accessories/:accessoryId', async (c) => {
  const userId = getUserId(c)
  const accessoryId = Number(c.req.param('accessoryId'))
  const existing = await weaponsRepository.getAccessory(accessoryId, userId)
  if (!existing) return c.json({ error: 'Accessory not found' }, 404)
  await weaponsRepository.deleteAccessory(accessoryId, userId)
  return new Response(null, { status: 204 })
})

weapons.get('/:id/magazines', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  return c.json(await weaponsRepository.listMagazines(id, userId))
})

weapons.post('/:id/magazines', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json()
  let quantity = 1
  if (body.quantity !== undefined) {
    if (body.quantity === null || body.quantity === '') {
      return c.json({ error: 'quantity must be a positive integer' }, 400)
    }
    const q = Number(body.quantity)
    if (!Number.isInteger(q) || q < 1) {
      return c.json({ error: 'quantity must be a positive integer' }, 400)
    }
    quantity = q
  }

  let capacity: number | null = null
  if (body.capacity !== undefined && body.capacity !== null && body.capacity !== '') {
    const cap = Number(body.capacity)
    if (!Number.isInteger(cap) || cap < 1) {
      return c.json({ error: 'capacity must be a positive integer' }, 400)
    }
    capacity = cap
  }

  const trimOrNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const created = await weaponsRepository.createMagazine({
    weaponId: id,
    userId,
    quantity,
    capacity,
    brand: trimOrNull(body.brand),
    notes: trimOrNull(body.notes),
  })
  return c.json(created, 201)
})

weapons.patch('/:id/magazines/:magId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const magId = Number(c.req.param('magId'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json()
  const patch: Record<string, unknown> = {}

  if (body.quantity !== undefined) {
    if (body.quantity === null || body.quantity === '') {
      return c.json({ error: 'quantity must be a positive integer' }, 400)
    }
    const q = Number(body.quantity)
    if (!Number.isInteger(q) || q < 1) {
      return c.json({ error: 'quantity must be a positive integer' }, 400)
    }
    patch.quantity = q
  }
  if (body.capacity !== undefined) {
    if (body.capacity === null || body.capacity === '') {
      patch.capacity = null
    } else {
      const cap = Number(body.capacity)
      if (!Number.isInteger(cap) || cap < 1) {
        return c.json({ error: 'capacity must be a positive integer' }, 400)
      }
      patch.capacity = cap
    }
  }
  if (body.brand !== undefined) patch.brand = trimOrNull(body.brand)
  if (body.notes !== undefined) patch.notes = trimOrNull(body.notes)

  const updated = await weaponsRepository.updateMagazine(magId, id, userId, patch)
  if (!updated) return c.json({ error: 'Magazine not found' }, 404)
  return c.json(updated)
})

weapons.delete('/:id/magazines/:magId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const magId = Number(c.req.param('magId'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  await weaponsRepository.deleteMagazine(magId, id, userId)
  return new Response(null, { status: 204 })
})

weapons.get('/:id/accessories', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  return c.json(await weaponsRepository.listWeaponAccessories(id, userId))
})

weapons.get('/:id/history', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const history = await weaponsRepository.getWeaponFiringHistory(id, userId)
  if (!history) return c.json({ error: 'Not found' }, 404)
  return c.json(history)
})

weapons.get('/:id/maintenance', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  return c.json(await weaponsRepository.getWeaponMaintenance(id, userId))
})

weapons.post('/:id/maintenance/schedules', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json()
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return c.json({ error: 'name is required' }, 400)

  const afterFiring = Boolean(body.afterFiring)
  let intervalRounds: number | null = null
  if (body.intervalRounds !== undefined && body.intervalRounds !== null && body.intervalRounds !== '') {
    const n = Number(body.intervalRounds)
    if (!Number.isFinite(n) || n <= 0) return c.json({ error: 'intervalRounds must be a positive number' }, 400)
    intervalRounds = Math.floor(n)
  }
  let intervalDays: number | null = null
  if (body.intervalDays !== undefined && body.intervalDays !== null && body.intervalDays !== '') {
    const n = Number(body.intervalDays)
    if (!Number.isFinite(n) || n <= 0) return c.json({ error: 'intervalDays must be a positive number' }, 400)
    intervalDays = Math.floor(n)
  }

  const existing = await weaponsRepository.listMaintenanceSchedules(id, userId)
  const existingIds = new Set(existing.map(s => s.id))
  let supersedesScheduleIds: number[] = []
  if (body.supersedesScheduleIds !== undefined) {
    if (!Array.isArray(body.supersedesScheduleIds)) {
      return c.json({ error: 'supersedesScheduleIds must be an array of schedule IDs' }, 400)
    }
    const deduped = new Set<number>()
    for (const raw of body.supersedesScheduleIds) {
      const sid = Number(raw)
      if (!Number.isInteger(sid) || !existingIds.has(sid)) {
        return c.json({ error: 'All supersedesScheduleIds must belong to this weapon' }, 400)
      }
      deduped.add(sid)
    }
    supersedesScheduleIds = Array.from(deduped)
  }

  const instructions = typeof body.instructions === 'string' && body.instructions.trim() ? body.instructions.trim() : null
  let baselineRounds: number | null = null
  if (body.baselineRounds !== undefined && body.baselineRounds !== null && body.baselineRounds !== '') {
    const n = Number(body.baselineRounds)
    if (!Number.isFinite(n) || n < 0) return c.json({ error: 'baselineRounds must be a non-negative number' }, 400)
    baselineRounds = Math.floor(n)
  }
  let baselineAt: Date | null = null
  if (body.baselineAt !== undefined && body.baselineAt !== null && body.baselineAt !== '') {
    const d = new Date(body.baselineAt)
    if (isNaN(d.getTime())) return c.json({ error: 'Invalid baselineAt' }, 400)
    baselineAt = d
  }
  const sortOrder = body.sortOrder != null && Number.isFinite(Number(body.sortOrder))
    ? Math.floor(Number(body.sortOrder))
    : existing.length

  const created = await weaponsRepository.createMaintenanceSchedule({
    weaponId: id,
    userId,
    name,
    afterFiring,
    intervalRounds,
    intervalDays,
    instructions,
    baselineRounds,
    baselineAt,
    supersedesScheduleIds,
    sortOrder,
  })
  return c.json(created, 201)
})

weapons.patch('/:id/maintenance/schedules/:scheduleId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const scheduleId = Number(c.req.param('scheduleId'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)

  const existing = await weaponsRepository.listMaintenanceSchedules(id, userId)
  const target = existing.find(s => s.id === scheduleId)
  if (!target) return c.json({ error: 'Schedule not found' }, 404)

  const body = await c.req.json()
  const patch: Record<string, unknown> = {}

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return c.json({ error: 'name cannot be empty' }, 400)
    patch.name = name
  }
  if (body.afterFiring !== undefined) {
    patch.afterFiring = Boolean(body.afterFiring)
  }
  if (body.intervalRounds !== undefined) {
    if (body.intervalRounds === null || body.intervalRounds === '') {
      patch.intervalRounds = null
    } else {
      const n = Number(body.intervalRounds)
      if (!Number.isFinite(n) || n <= 0) return c.json({ error: 'intervalRounds must be a positive number' }, 400)
      patch.intervalRounds = Math.floor(n)
    }
  }
  if (body.intervalDays !== undefined) {
    if (body.intervalDays === null || body.intervalDays === '') {
      patch.intervalDays = null
    } else {
      const n = Number(body.intervalDays)
      if (!Number.isFinite(n) || n <= 0) return c.json({ error: 'intervalDays must be a positive number' }, 400)
      patch.intervalDays = Math.floor(n)
    }
  }
  if (body.instructions !== undefined) {
    patch.instructions = typeof body.instructions === 'string' && body.instructions.trim() ? body.instructions.trim() : null
  }
  if (body.baselineRounds !== undefined) {
    if (body.baselineRounds === null || body.baselineRounds === '') {
      patch.baselineRounds = null
    } else {
      const n = Number(body.baselineRounds)
      if (!Number.isFinite(n) || n < 0) return c.json({ error: 'baselineRounds must be a non-negative number' }, 400)
      patch.baselineRounds = Math.floor(n)
    }
  }
  if (body.baselineAt !== undefined) {
    if (body.baselineAt === null || body.baselineAt === '') {
      patch.baselineAt = null
    } else {
      const d = new Date(body.baselineAt)
      if (isNaN(d.getTime())) return c.json({ error: 'Invalid baselineAt' }, 400)
      patch.baselineAt = d
    }
  }
  if (body.sortOrder !== undefined) {
    const n = Number(body.sortOrder)
    if (!Number.isFinite(n)) return c.json({ error: 'sortOrder must be a number' }, 400)
    patch.sortOrder = Math.floor(n)
  }
  if (body.supersedesScheduleIds !== undefined) {
    if (!Array.isArray(body.supersedesScheduleIds)) {
      return c.json({ error: 'supersedesScheduleIds must be an array of schedule IDs' }, 400)
    }
    const existingIds = new Set(existing.map(s => s.id))
    const deduped = new Set<number>()
    for (const raw of body.supersedesScheduleIds) {
      const sid = Number(raw)
      if (!Number.isInteger(sid) || !existingIds.has(sid) || sid === scheduleId) {
        return c.json({ error: 'supersedesScheduleIds must belong to this weapon and cannot include self' }, 400)
      }
      deduped.add(sid)
    }
    patch.supersedesScheduleIds = Array.from(deduped)
  }

  const updated = await weaponsRepository.updateMaintenanceSchedule(scheduleId, id, userId, patch)
  if (!updated) return c.json({ error: 'Schedule not found' }, 404)
  return c.json(updated)
})

weapons.delete('/:id/maintenance/schedules/:scheduleId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const scheduleId = Number(c.req.param('scheduleId'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  await weaponsRepository.deleteMaintenanceSchedule(scheduleId, id, userId)
  return new Response(null, { status: 204 })
})

weapons.post('/:id/maintenance/logs', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json()
  const history = await weaponsRepository.getWeaponFiringHistory(id, userId)
  const totalRounds = history?.totalRounds ?? 0
  const roundCount = body.roundCountAtMaintenance != null ? Number(body.roundCountAtMaintenance) : totalRounds
  if (!Number.isFinite(roundCount) || roundCount < 0) {
    return c.json({ error: 'roundCountAtMaintenance must be a non-negative number' }, 400)
  }
  const performedAt = body.performedAt ? new Date(body.performedAt) : new Date()
  if (isNaN(performedAt.getTime())) {
    return c.json({ error: 'Invalid performedAt' }, 400)
  }

  const rawScheduleIds: number[] = Array.isArray(body.scheduleIds) ? body.scheduleIds.map(Number) : []
  let scheduleId: number | null = null
  let satisfiedScheduleIds: number[] = []
  let title = typeof body.title === 'string' ? body.title.trim() : ''

  if (rawScheduleIds.length > 0) {
    const weaponSchedules = await weaponsRepository.listMaintenanceSchedules(id, userId)
    const byId = new Map(weaponSchedules.map(s => [s.id, s]))
    const uniqueSelected: number[] = []
    for (const sid of rawScheduleIds) {
      if (!Number.isInteger(sid) || !byId.has(sid)) {
        return c.json({ error: 'All scheduleIds must belong to this weapon' }, 400)
      }
      if (!uniqueSelected.includes(sid)) uniqueSelected.push(sid)
    }
    satisfiedScheduleIds = expandSatisfiedScheduleIds(uniqueSelected, weaponSchedules)
    scheduleId = uniqueSelected.length === 1 ? uniqueSelected[0] : null
    if (!title) {
      title = uniqueSelected.map(sid => byId.get(sid)!.name).join(' + ')
    }
  } else {
    if (!title) {
      return c.json({ error: 'title is required when no scheduleIds are provided' }, 400)
    }
  }

  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null
  const created = await weaponsRepository.createMaintenanceLog({
    weaponId: id,
    userId,
    scheduleId,
    title,
    satisfiedScheduleIds,
    performedAt,
    roundCountAtMaintenance: Math.floor(roundCount),
    note,
  })
  return c.json(created, 201)
})

weapons.delete('/:id/maintenance/logs/:logId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const logId = Number(c.req.param('logId'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  await weaponsRepository.deleteMaintenanceLog(logId, id, userId)
  return new Response(null, { status: 204 })
})

weapons.get('/:id/cleanings', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  return c.json(await weaponsRepository.listCleanings(id, userId))
})

weapons.post('/:id/cleanings', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  const body = await c.req.json()
  const history = await weaponsRepository.getWeaponFiringHistory(id, userId)
  const totalRounds = history?.totalRounds ?? 0
  const roundCount = body.roundCountAtCleaning != null ? Number(body.roundCountAtCleaning) : totalRounds
  if (!Number.isFinite(roundCount) || roundCount < 0) return c.json({ error: 'roundCountAtCleaning must be a non-negative number' }, 400)
  const cleanedAt = body.cleanedAt ? new Date(body.cleanedAt) : new Date()
  if (isNaN(cleanedAt.getTime())) return c.json({ error: 'Invalid cleanedAt' }, 400)
  const row = await weaponsRepository.createCleaning({
    weaponId: id,
    userId,
    cleanedAt,
    roundCountAtCleaning: roundCount,
    note: body.note ?? null,
  })
  return c.json(row, 201)
})

weapons.delete('/:id/cleanings/:cleaningId', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const cleaningId = Number(c.req.param('cleaningId'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  await weaponsRepository.deleteCleaning(cleaningId, id, userId)
  return new Response(null, { status: 204 })
})

weapons.get('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  return c.json(weapon)
})

weapons.patch('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  if (body.initialRounds !== undefined && body.initialRounds !== null && (!Number.isFinite(Number(body.initialRounds)) || Number(body.initialRounds) < 0)) {
    return c.json({ error: 'initialRounds must be a non-negative number' }, 400)
  }
  if (body.initialRounds !== undefined && body.initialRounds !== null) body.initialRounds = Math.floor(Number(body.initialRounds))
  if (body.brand !== undefined) {
    body.brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : null
  }
  const extra = await parseNfaAndPurchaseFields(body, userId)
  const updated = await weaponsRepository.updateWeapon(id, userId, { ...body, ...extra })
  if (!updated) return c.json({ error: 'Not found' }, 404)
  return c.json(updated)
})

weapons.delete('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  const weapon = await weaponsRepository.getWeapon(id, userId)
  if (!weapon) return c.json({ error: 'Not found' }, 404)
  await weaponsRepository.deleteWeapon(id, userId)
  return new Response(null, { status: 204 })
})

export default weapons
