import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import { weaponsRepository, expandSatisfiedScheduleIds } from './weapons-repository'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'

const VALID_WEAPON_TYPES = new Set(['handgun', 'rifle', 'shotgun'])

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
  const { name, caliber, type, serialNumber, notes, initialRounds } = body

  if (!name || !caliber || !type) {
    return c.json({ error: 'name, caliber, and type are required' }, 400)
  }
  if (!VALID_WEAPON_TYPES.has(type)) {
    return c.json({ error: `type must be one of: ${[...VALID_WEAPON_TYPES].join(', ')}` }, 400)
  }
  if (initialRounds != null && (!Number.isFinite(Number(initialRounds)) || Number(initialRounds) < 0)) {
    return c.json({ error: 'initialRounds must be a non-negative number' }, 400)
  }

  const weapon = await weaponsRepository.createWeapon({
    userId,
    name,
    caliber,
    type,
    serialNumber: serialNumber ?? null,
    notes: notes ?? null,
    initialRounds: initialRounds != null ? Math.floor(Number(initialRounds)) : 0,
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
  const updated = await weaponsRepository.updateWeapon(id, userId, body)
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
