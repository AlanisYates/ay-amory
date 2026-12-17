import {
  db,
  weapons,
  weaponCleanings,
  weaponMaintenanceSchedules,
  weaponMaintenanceLogs,
  weaponMagazines,
  weaponAccessories,
  rangeDayStrings,
  rangeDaySessions,
  ammoTypes,
} from '@ay-armory/db'
import { eq, and, asc, desc, sql } from 'drizzle-orm'
import { photosRepository } from './photos-repository'
import { documentsRepository } from './documents-repository'

export type Weapon = typeof weapons.$inferSelect

export type WeaponFiringString = {
  id: number
  ammoTypeId: number
  ammoName: string
  ammoCaliber: string
  rounds: number
  occurredAt: Date
  note: string | null
}

export type WeaponFiringSession = {
  sessionId: number
  note: string | null
  startedAt: Date
  endedAt: Date | null
  rounds: number
  strings: WeaponFiringString[]
}

export type WeaponFiringHistory = {
  weapon: Weapon
  totalRounds: number
  byAmmoType: { ammoTypeId: number; name: string; caliber: string; rounds: number }[]
  sessions: WeaponFiringSession[]
}

export type WeaponFiringRow = {
  stringId: number
  sessionId: number
  ammoTypeId: number
  rounds: number
  occurredAt: Date
  note: string | null
  ammoName: string
  ammoCaliber: string
  sessionNote: string | null
  sessionStartedAt: Date
  sessionEndedAt: Date | null
}

// Pure aggregation of joined range-day-string rows into a weapon firing history.
// Kept separate from the DB query so it can be unit-tested without a database.
// initialRounds (weapon.initialRounds) is added to totalRounds so pre-app rounds count.
export function buildWeaponFiringHistory(weapon: Weapon, rows: WeaponFiringRow[]): WeaponFiringHistory {
  const byAmmoTypeMap = new Map<number, { ammoTypeId: number; name: string; caliber: string; rounds: number }>()
  const sessionMap = new Map<number, WeaponFiringSession>()
  let totalRounds = (weapon as any).initialRounds ?? 0

  for (const r of rows) {
    totalRounds += r.rounds

    const at = byAmmoTypeMap.get(r.ammoTypeId)
    if (at) at.rounds += r.rounds
    else byAmmoTypeMap.set(r.ammoTypeId, {
      ammoTypeId: r.ammoTypeId,
      name: r.ammoName,
      caliber: r.ammoCaliber,
      rounds: r.rounds,
    })

    let sess = sessionMap.get(r.sessionId)
    if (!sess) {
      sess = {
        sessionId: r.sessionId,
        note: r.sessionNote,
        startedAt: r.sessionStartedAt,
        endedAt: r.sessionEndedAt,
        rounds: 0,
        strings: [],
      }
      sessionMap.set(r.sessionId, sess)
    }
    sess.rounds += r.rounds
    sess.strings.push({
      id: r.stringId,
      ammoTypeId: r.ammoTypeId,
      ammoName: r.ammoName,
      ammoCaliber: r.ammoCaliber,
      rounds: r.rounds,
      occurredAt: r.occurredAt,
      note: r.note,
    })
  }

  return {
    weapon,
    totalRounds,
    byAmmoType: Array.from(byAmmoTypeMap.values()).sort((a, b) => b.rounds - a.rounds),
    sessions: Array.from(sessionMap.values()),
  }
}

export type CreateWeaponData = {
  userId: number
  name: string
  brand?: string | null
  caliber: string
  type: string
  serialNumber?: string | null
  notes?: string | null
  initialRounds?: number | null
  purchasedAt?: Date | null
  vendor?: string | null
  purchasePriceCents?: number | null
  fflName?: string | null
  fflTransferFeeCents?: number | null
  orderNumber?: string | null
  isNfa?: boolean
  nfaStatus?: string | null
  nfaType?: string | null
  nfaFormType?: string | null
  nfaControlNumber?: string | null
  nfaSubmittedAt?: Date | null
  nfaApprovedAt?: Date | null
  nfaRegistrationType?: string | null
  nfaTrustDocumentId?: number | null
  nfaEngravingText?: string | null
  nfaBarrelLength?: string | null
  nfaOverallLength?: string | null
}

export type UpdateWeaponData = Partial<Omit<CreateWeaponData, 'userId'>> & {
  cleaningIntervalRounds?: number | null
  cleaningIntervalDays?: number | null
}

export type WeaponCleaning = typeof weaponCleanings.$inferSelect
export type CreateCleaningData = {
  weaponId: number
  userId: number
  cleanedAt?: Date
  roundCountAtCleaning: number
  note?: string | null
}

export type WeaponMaintenanceSchedule = typeof weaponMaintenanceSchedules.$inferSelect
export type WeaponMaintenanceLog = typeof weaponMaintenanceLogs.$inferSelect

export const ACCESSORY_CATEGORIES = [
  'optic',
  'holster',
  'light',
  'sling',
  'suppressor',
  'part',
  'other',
] as const
export type AccessoryCategory = (typeof ACCESSORY_CATEGORIES)[number]

export type WeaponMagazine = typeof weaponMagazines.$inferSelect
export type WeaponAccessory = typeof weaponAccessories.$inferSelect

export type CreateMagazineData = {
  weaponId: number
  userId: number
  quantity: number
  capacity?: number | null
  brand?: string | null
  notes?: string | null
}

export type UpdateMagazineData = {
  quantity?: number
  capacity?: number | null
  brand?: string | null
  notes?: string | null
}

export type CreateAccessoryData = {
  userId: number
  weaponId?: number | null
  mounted?: boolean
  category: string
  name: string
  brand?: string | null
  serialNumber?: string | null
  batteryType?: string | null
  notes?: string | null
  purchasedAt?: Date | null
  vendor?: string | null
  purchasePriceCents?: number | null
  fflName?: string | null
  fflTransferFeeCents?: number | null
  orderNumber?: string | null
  isNfa?: boolean
  nfaStatus?: string | null
  nfaType?: string | null
  nfaFormType?: string | null
  nfaControlNumber?: string | null
  nfaSubmittedAt?: Date | null
  nfaApprovedAt?: Date | null
  nfaRegistrationType?: string | null
  nfaTrustDocumentId?: number | null
  nfaEngravingText?: string | null
  nfaBarrelLength?: string | null
  nfaOverallLength?: string | null
}

export type UpdateAccessoryData = Partial<Omit<CreateAccessoryData, 'userId'>>

export type WeaponGearSummary = {
  magazinesByWeaponId: Record<number, WeaponMagazine[]>
  accessoriesByWeaponId: Record<number, WeaponAccessory[]>
  unassignedAccessories: WeaponAccessory[]
}

export type CreateMaintenanceScheduleData = {
  weaponId: number
  userId: number
  name: string
  afterFiring?: boolean
  intervalRounds?: number | null
  intervalDays?: number | null
  instructions?: string | null
  baselineRounds?: number | null
  baselineAt?: Date | null
  supersedesScheduleIds?: number[]
  sortOrder?: number
}

export type UpdateMaintenanceScheduleData = {
  name?: string
  afterFiring?: boolean
  intervalRounds?: number | null
  intervalDays?: number | null
  instructions?: string | null
  baselineRounds?: number | null
  baselineAt?: Date | null
  supersedesScheduleIds?: number[]
  sortOrder?: number
}

export type CreateMaintenanceLogData = {
  weaponId: number
  userId: number
  scheduleId?: number | null
  title: string
  satisfiedScheduleIds?: number[]
  performedAt?: Date
  roundCountAtMaintenance: number
  note?: string | null
  legacyCleaningId?: number | null
}

export type ScheduleStatus = {
  latestLog: WeaponMaintenanceLog | null
  roundsSince: number
  daysSince: number
  dueAfterFiring: boolean
  dueRounds: number | null
  dueDays: number | null
  overdueRounds: boolean
  overdueDays: boolean
  isDue: boolean
}

/**
 * Expands a list of directly selected schedule IDs into the full set of satisfied
 * schedule IDs by following `supersedesScheduleIds` transitively (cycle-safe)
 * within the same weapon's schedules.
 */
export function expandSatisfiedScheduleIds(
  selectedIds: number[],
  weaponSchedules: Pick<WeaponMaintenanceSchedule, 'id' | 'supersedesScheduleIds'>[],
): number[] {
  const byId = new Map<number, number[]>()
  for (const s of weaponSchedules) {
    byId.set(s.id, Array.isArray(s.supersedesScheduleIds) ? s.supersedesScheduleIds : [])
  }
  const visited = new Set<number>()
  const queue: number[] = []
  for (const id of selectedIds) {
    if (byId.has(id) && !visited.has(id)) {
      visited.add(id)
      queue.push(id)
    }
  }
  while (queue.length > 0) {
    const curr = queue.shift()!
    const superseded = byId.get(curr) ?? []
    for (const next of superseded) {
      if (byId.has(next) && !visited.has(next)) {
        visited.add(next)
        queue.push(next)
      }
    }
  }
  return Array.from(visited).sort((a, b) => a - b)
}

/**
 * Pure computation of a single schedule's due/overdue status given weapon metadata,
 * total rounds fired, and maintenance logs.
 */
export function computeScheduleStatus(
  schedule: Pick<WeaponMaintenanceSchedule, 'id' | 'afterFiring' | 'intervalRounds' | 'intervalDays'> & {
    baselineRounds?: number | null
    baselineAt?: Date | string | null
  },
  weaponCreatedAt: Date | string,
  totalRounds: number,
  logs: Pick<WeaponMaintenanceLog, 'id' | 'scheduleId' | 'satisfiedScheduleIds' | 'performedAt' | 'roundCountAtMaintenance'>[],
  nowMs: number = Date.now(),
): ScheduleStatus {
  let latestLog: (typeof logs)[number] | null = null
  for (const log of logs) {
    const satisfied = Array.isArray(log.satisfiedScheduleIds) && log.satisfiedScheduleIds.includes(schedule.id)
    if (!satisfied && log.scheduleId !== schedule.id) continue
    if (!latestLog) {
      latestLog = log
      continue
    }
    const tCurr = new Date(log.performedAt).getTime()
    const tBest = new Date(latestLog.performedAt).getTime()
    if (tCurr > tBest || (tCurr === tBest && log.id > latestLog.id)) {
      latestLog = log
    }
  }

  const baselineRounds = latestLog?.roundCountAtMaintenance ?? schedule.baselineRounds ?? 0
  const baselineDate = latestLog
    ? new Date(latestLog.performedAt)
    : schedule.baselineAt
      ? new Date(schedule.baselineAt)
      : new Date(weaponCreatedAt)
  const roundsSince = Math.max(0, totalRounds - baselineRounds)
  const daysSince = Math.max(0, Math.floor((nowMs - baselineDate.getTime()) / 86400000))
  const dueAfterFiring = Boolean(schedule.afterFiring) && roundsSince >= 1
  const dueRounds = schedule.intervalRounds != null ? schedule.intervalRounds - roundsSince : null
  const dueDays = schedule.intervalDays != null ? schedule.intervalDays - daysSince : null
  const overdueRounds = dueRounds != null && dueRounds <= 0
  const overdueDays = dueDays != null && dueDays <= 0
  const isDue = dueAfterFiring || overdueRounds || overdueDays

  return {
    latestLog: latestLog as WeaponMaintenanceLog | null,
    roundsSince,
    daysSince,
    dueAfterFiring,
    dueRounds,
    dueDays,
    overdueRounds,
    overdueDays,
    isDue,
  }
}

export const weaponsRepository = {
  async createWeapon(data: CreateWeaponData): Promise<Weapon> {
    const now = new Date()
    const initialRounds = data.initialRounds != null ? Math.max(0, Math.floor(Number(data.initialRounds))) : 0
    const [weapon] = await db
      .insert(weapons)
      .values({
        userId: data.userId,
        name: data.name,
        brand: data.brand ?? null,
        caliber: data.caliber,
        type: data.type,
        serialNumber: data.serialNumber ?? null,
        notes: data.notes ?? null,
        initialRounds,
        purchasedAt: data.purchasedAt ?? null,
        vendor: data.vendor ?? null,
        purchasePriceCents: data.purchasePriceCents ?? null,
        fflName: data.fflName ?? null,
        fflTransferFeeCents: data.fflTransferFeeCents ?? null,
        orderNumber: data.orderNumber ?? null,
        isNfa: data.isNfa ?? false,
        nfaStatus: data.nfaStatus ?? null,
        nfaType: data.nfaType ?? null,
        nfaFormType: data.nfaFormType ?? null,
        nfaControlNumber: data.nfaControlNumber ?? null,
        nfaSubmittedAt: data.nfaSubmittedAt ?? null,
        nfaApprovedAt: data.nfaApprovedAt ?? null,
        nfaRegistrationType: data.nfaRegistrationType ?? null,
        nfaTrustDocumentId: data.nfaTrustDocumentId ?? null,
        nfaEngravingText: data.nfaEngravingText ?? null,
        nfaBarrelLength: data.nfaBarrelLength ?? null,
        nfaOverallLength: data.nfaOverallLength ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    return weapon
  },

  async listWeapons(userId: number): Promise<Weapon[]> {
    return db.select().from(weapons).where(eq(weapons.userId, userId))
  },

  async getWeapon(id: number, userId: number): Promise<Weapon | null> {
    const [weapon] = await db
      .select()
      .from(weapons)
      .where(and(eq(weapons.id, id), eq(weapons.userId, userId)))
    return weapon ?? null
  },

  async updateWeapon(id: number, userId: number, data: UpdateWeaponData): Promise<Weapon | null> {
    const patch: Record<string, unknown> = { ...data, updatedAt: new Date() }
    if (data.initialRounds !== undefined) {
      patch.initialRounds = data.initialRounds == null ? 0 : Math.max(0, Math.floor(Number(data.initialRounds)))
      if (!Number.isFinite(patch.initialRounds as number)) patch.initialRounds = 0
    }
    const [updated] = await db
      .update(weapons)
      .set(patch as any)
      .where(and(eq(weapons.id, id), eq(weapons.userId, userId)))
      .returning()
    return updated ?? null
  },

  async deleteWeapon(id: number, userId: number): Promise<void> {
    await photosRepository.deletePhotosForEntity(userId, 'weapon', id)
    await documentsRepository.deleteDocumentsForEntity(userId, 'weapon', id)
    await db.delete(weapons).where(and(eq(weapons.id, id), eq(weapons.userId, userId)))
  },

  async getWeaponFiringHistory(weaponId: number, userId: number): Promise<WeaponFiringHistory | null> {
    const weapon = await this.getWeapon(weaponId, userId)
    if (!weapon) return null

    const rows = await db
      .select({
        stringId: rangeDayStrings.id,
        sessionId: rangeDayStrings.sessionId,
        ammoTypeId: rangeDayStrings.ammoTypeId,
        rounds: rangeDayStrings.rounds,
        occurredAt: rangeDayStrings.occurredAt,
        note: rangeDayStrings.note,
        ammoName: ammoTypes.name,
        ammoCaliber: ammoTypes.caliber,
        sessionNote: rangeDaySessions.note,
        sessionStartedAt: rangeDaySessions.startedAt,
        sessionEndedAt: rangeDaySessions.endedAt,
      })
      .from(rangeDayStrings)
      .innerJoin(rangeDaySessions, eq(rangeDayStrings.sessionId, rangeDaySessions.id))
      .innerJoin(ammoTypes, eq(rangeDayStrings.ammoTypeId, ammoTypes.id))
      .where(and(eq(rangeDayStrings.weaponId, weaponId), eq(rangeDaySessions.userId, userId)))
      .orderBy(asc(rangeDaySessions.startedAt), asc(rangeDayStrings.occurredAt))

    return buildWeaponFiringHistory(weapon, rows.map((r) => ({
      ...r,
      sessionStartedAt: r.sessionStartedAt ?? r.occurredAt,
    })))
  },

  async getWeaponFiringTotals(userId: number): Promise<{ weaponId: number; totalRounds: number }[]> {
    const rows = await db
      .select({
        weaponId: rangeDayStrings.weaponId,
        total: sql<number>`SUM(${rangeDayStrings.rounds})`,
      })
      .from(rangeDayStrings)
      .innerJoin(rangeDaySessions, eq(rangeDayStrings.sessionId, rangeDaySessions.id))
      .where(eq(rangeDaySessions.userId, userId))
      .groupBy(rangeDayStrings.weaponId)
    const sums = new Map<number, number>(rows.map(r => [r.weaponId, Number(r.total)]))
    const allWeapons = await db.select({ id: weapons.id, initialRounds: weapons.initialRounds }).from(weapons).where(eq(weapons.userId, userId))
    return allWeapons.map(w => ({
      weaponId: w.id,
      totalRounds: (sums.get(w.id) ?? 0) + (w.initialRounds ?? 0),
    }))
  },

  async listCleanings(weaponId: number, userId: number): Promise<WeaponCleaning[]> {
    return db
      .select()
      .from(weaponCleanings)
      .where(and(eq(weaponCleanings.weaponId, weaponId), eq(weaponCleanings.userId, userId)))
      .orderBy(desc(weaponCleanings.cleanedAt))
  },

  async getLatestCleaning(weaponId: number, userId: number): Promise<WeaponCleaning | null> {
    const [row] = await db
      .select()
      .from(weaponCleanings)
      .where(and(eq(weaponCleanings.weaponId, weaponId), eq(weaponCleanings.userId, userId)))
      .orderBy(desc(weaponCleanings.cleanedAt))
      .limit(1)
    return row ?? null
  },

  async createCleaning(data: CreateCleaningData): Promise<WeaponCleaning> {
    const [row] = await db
      .insert(weaponCleanings)
      .values({
        weaponId: data.weaponId,
        userId: data.userId,
        cleanedAt: data.cleanedAt ?? new Date(),
        roundCountAtCleaning: data.roundCountAtCleaning,
        note: data.note ?? null,
      })
      .returning()
    return row
  },

  async deleteCleaning(id: number, weaponId: number, userId: number): Promise<void> {
    await db
      .delete(weaponCleanings)
      .where(and(eq(weaponCleanings.id, id), eq(weaponCleanings.weaponId, weaponId), eq(weaponCleanings.userId, userId)))
  },

  async getMaintenanceSummary(
    userId: number,
  ): Promise<Record<number, { schedules: WeaponMaintenanceSchedule[]; logs: WeaponMaintenanceLog[] }>> {
    const [userWeapons, schedules, logs] = await Promise.all([
      db.select({ id: weapons.id }).from(weapons).where(eq(weapons.userId, userId)),
      db
        .select()
        .from(weaponMaintenanceSchedules)
        .where(eq(weaponMaintenanceSchedules.userId, userId))
        .orderBy(asc(weaponMaintenanceSchedules.sortOrder), asc(weaponMaintenanceSchedules.id)),
      db
        .select()
        .from(weaponMaintenanceLogs)
        .where(eq(weaponMaintenanceLogs.userId, userId))
        .orderBy(desc(weaponMaintenanceLogs.performedAt), desc(weaponMaintenanceLogs.id)),
    ])
    const result: Record<number, { schedules: WeaponMaintenanceSchedule[]; logs: WeaponMaintenanceLog[] }> = {}
    for (const w of userWeapons) {
      result[w.id] = { schedules: [], logs: [] }
    }
    for (const s of schedules) {
      if (!result[s.weaponId]) result[s.weaponId] = { schedules: [], logs: [] }
      result[s.weaponId].schedules.push(s)
    }
    for (const l of logs) {
      if (!result[l.weaponId]) result[l.weaponId] = { schedules: [], logs: [] }
      result[l.weaponId].logs.push(l)
    }
    return result
  },

  async getWeaponMaintenance(
    weaponId: number,
    userId: number,
  ): Promise<{ schedules: WeaponMaintenanceSchedule[]; logs: WeaponMaintenanceLog[] }> {
    const [schedules, logs] = await Promise.all([
      this.listMaintenanceSchedules(weaponId, userId),
      this.listMaintenanceLogs(weaponId, userId),
    ])
    return { schedules, logs }
  },

  async listMaintenanceSchedules(weaponId: number, userId: number): Promise<WeaponMaintenanceSchedule[]> {
    return db
      .select()
      .from(weaponMaintenanceSchedules)
      .where(and(eq(weaponMaintenanceSchedules.weaponId, weaponId), eq(weaponMaintenanceSchedules.userId, userId)))
      .orderBy(asc(weaponMaintenanceSchedules.sortOrder), asc(weaponMaintenanceSchedules.id))
  },

  async createMaintenanceSchedule(data: CreateMaintenanceScheduleData): Promise<WeaponMaintenanceSchedule> {
    const now = new Date()
    const [row] = await db
      .insert(weaponMaintenanceSchedules)
      .values({
        weaponId: data.weaponId,
        userId: data.userId,
        name: data.name,
        afterFiring: data.afterFiring ?? false,
        intervalRounds: data.intervalRounds ?? null,
        intervalDays: data.intervalDays ?? null,
        instructions: data.instructions ?? null,
        baselineRounds: data.baselineRounds ?? null,
        baselineAt: data.baselineAt ?? null,
        supersedesScheduleIds: data.supersedesScheduleIds ?? [],
        sortOrder: data.sortOrder ?? 0,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    return row
  },

  async updateMaintenanceSchedule(
    scheduleId: number,
    weaponId: number,
    userId: number,
    data: UpdateMaintenanceScheduleData,
  ): Promise<WeaponMaintenanceSchedule | null> {
    const patch: Record<string, unknown> = { updatedAt: new Date() }
    if (data.name !== undefined) patch.name = data.name
    if (data.afterFiring !== undefined) patch.afterFiring = data.afterFiring
    if (data.intervalRounds !== undefined) patch.intervalRounds = data.intervalRounds
    if (data.intervalDays !== undefined) patch.intervalDays = data.intervalDays
    if (data.instructions !== undefined) patch.instructions = data.instructions
    if (data.baselineRounds !== undefined) patch.baselineRounds = data.baselineRounds
    if (data.baselineAt !== undefined) patch.baselineAt = data.baselineAt
    if (data.supersedesScheduleIds !== undefined) patch.supersedesScheduleIds = data.supersedesScheduleIds
    if (data.sortOrder !== undefined) patch.sortOrder = data.sortOrder

    const [updated] = await db
      .update(weaponMaintenanceSchedules)
      .set(patch as any)
      .where(
        and(
          eq(weaponMaintenanceSchedules.id, scheduleId),
          eq(weaponMaintenanceSchedules.weaponId, weaponId),
          eq(weaponMaintenanceSchedules.userId, userId),
        ),
      )
      .returning()
    return updated ?? null
  },

  async deleteMaintenanceSchedule(scheduleId: number, weaponId: number, userId: number): Promise<void> {
    await db
      .delete(weaponMaintenanceSchedules)
      .where(
        and(
          eq(weaponMaintenanceSchedules.id, scheduleId),
          eq(weaponMaintenanceSchedules.weaponId, weaponId),
          eq(weaponMaintenanceSchedules.userId, userId),
        ),
      )
    // Remove deleted scheduleId from any sibling schedules' supersedesScheduleIds
    const siblings = await this.listMaintenanceSchedules(weaponId, userId)
    for (const s of siblings) {
      const curr = Array.isArray(s.supersedesScheduleIds) ? s.supersedesScheduleIds : []
      if (curr.includes(scheduleId)) {
        await db
          .update(weaponMaintenanceSchedules)
          .set({
            supersedesScheduleIds: curr.filter(id => id !== scheduleId),
            updatedAt: new Date(),
          })
          .where(eq(weaponMaintenanceSchedules.id, s.id))
      }
    }
  },

  async listMaintenanceLogs(weaponId: number, userId: number): Promise<WeaponMaintenanceLog[]> {
    return db
      .select()
      .from(weaponMaintenanceLogs)
      .where(and(eq(weaponMaintenanceLogs.weaponId, weaponId), eq(weaponMaintenanceLogs.userId, userId)))
      .orderBy(desc(weaponMaintenanceLogs.performedAt), desc(weaponMaintenanceLogs.id))
  },

  async createMaintenanceLog(data: CreateMaintenanceLogData): Promise<WeaponMaintenanceLog> {
    const [row] = await db
      .insert(weaponMaintenanceLogs)
      .values({
        weaponId: data.weaponId,
        userId: data.userId,
        scheduleId: data.scheduleId ?? null,
        title: data.title,
        satisfiedScheduleIds: data.satisfiedScheduleIds ?? [],
        performedAt: data.performedAt ?? new Date(),
        roundCountAtMaintenance: data.roundCountAtMaintenance,
        note: data.note ?? null,
        legacyCleaningId: data.legacyCleaningId ?? null,
      })
      .returning()
    return row
  },

  async deleteMaintenanceLog(logId: number, weaponId: number, userId: number): Promise<void> {
    await db
      .delete(weaponMaintenanceLogs)
      .where(
        and(
          eq(weaponMaintenanceLogs.id, logId),
          eq(weaponMaintenanceLogs.weaponId, weaponId),
          eq(weaponMaintenanceLogs.userId, userId),
        ),
      )
  },

  async getGearSummary(userId: number): Promise<WeaponGearSummary> {
    const [userWeapons, mags, accs] = await Promise.all([
      db.select({ id: weapons.id }).from(weapons).where(eq(weapons.userId, userId)),
      db
        .select()
        .from(weaponMagazines)
        .where(eq(weaponMagazines.userId, userId))
        .orderBy(asc(weaponMagazines.id)),
      db
        .select()
        .from(weaponAccessories)
        .where(eq(weaponAccessories.userId, userId))
        .orderBy(asc(weaponAccessories.id)),
    ])

    const magazinesByWeaponId: Record<number, WeaponMagazine[]> = {}
    const accessoriesByWeaponId: Record<number, WeaponAccessory[]> = {}
    const unassignedAccessories: WeaponAccessory[] = []

    for (const w of userWeapons) {
      magazinesByWeaponId[w.id] = []
      accessoriesByWeaponId[w.id] = []
    }
    for (const m of mags) {
      if (!magazinesByWeaponId[m.weaponId]) magazinesByWeaponId[m.weaponId] = []
      magazinesByWeaponId[m.weaponId].push(m)
    }
    for (const a of accs) {
      if (a.weaponId == null) {
        unassignedAccessories.push(a)
      } else {
        if (!accessoriesByWeaponId[a.weaponId]) accessoriesByWeaponId[a.weaponId] = []
        accessoriesByWeaponId[a.weaponId].push(a)
      }
    }

    return {
      magazinesByWeaponId,
      accessoriesByWeaponId,
      unassignedAccessories,
    }
  },

  async listMagazines(weaponId: number, userId: number): Promise<WeaponMagazine[]> {
    return db
      .select()
      .from(weaponMagazines)
      .where(and(eq(weaponMagazines.weaponId, weaponId), eq(weaponMagazines.userId, userId)))
      .orderBy(asc(weaponMagazines.id))
  },

  async createMagazine(data: CreateMagazineData): Promise<WeaponMagazine> {
    const now = new Date()
    const [row] = await db
      .insert(weaponMagazines)
      .values({
        weaponId: data.weaponId,
        userId: data.userId,
        quantity: data.quantity,
        capacity: data.capacity ?? null,
        brand: data.brand ?? null,
        notes: data.notes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    return row
  },

  async updateMagazine(
    magId: number,
    weaponId: number,
    userId: number,
    data: UpdateMagazineData,
  ): Promise<WeaponMagazine | null> {
    const patch: Record<string, unknown> = { updatedAt: new Date() }
    if (data.quantity !== undefined) patch.quantity = data.quantity
    if (data.capacity !== undefined) patch.capacity = data.capacity
    if (data.brand !== undefined) patch.brand = data.brand
    if (data.notes !== undefined) patch.notes = data.notes

    const [updated] = await db
      .update(weaponMagazines)
      .set(patch as any)
      .where(
        and(
          eq(weaponMagazines.id, magId),
          eq(weaponMagazines.weaponId, weaponId),
          eq(weaponMagazines.userId, userId),
        ),
      )
      .returning()
    return updated ?? null
  },

  async deleteMagazine(magId: number, weaponId: number, userId: number): Promise<void> {
    await db
      .delete(weaponMagazines)
      .where(
        and(
          eq(weaponMagazines.id, magId),
          eq(weaponMagazines.weaponId, weaponId),
          eq(weaponMagazines.userId, userId),
        ),
      )
  },

  async listAllAccessories(userId: number): Promise<WeaponAccessory[]> {
    return db
      .select()
      .from(weaponAccessories)
      .where(eq(weaponAccessories.userId, userId))
      .orderBy(asc(weaponAccessories.id))
  },

  async listWeaponAccessories(weaponId: number, userId: number): Promise<WeaponAccessory[]> {
    return db
      .select()
      .from(weaponAccessories)
      .where(and(eq(weaponAccessories.weaponId, weaponId), eq(weaponAccessories.userId, userId)))
      .orderBy(asc(weaponAccessories.id))
  },

  async getAccessory(accessoryId: number, userId: number): Promise<WeaponAccessory | null> {
    const [row] = await db
      .select()
      .from(weaponAccessories)
      .where(and(eq(weaponAccessories.id, accessoryId), eq(weaponAccessories.userId, userId)))
    return row ?? null
  },

  async createAccessory(data: CreateAccessoryData): Promise<WeaponAccessory> {
    const now = new Date()
    const [row] = await db
      .insert(weaponAccessories)
      .values({
        userId: data.userId,
        weaponId: data.weaponId ?? null,
        mounted: data.weaponId != null ? (data.mounted ?? true) : false,
        category: data.category,
        name: data.name,
        brand: data.brand ?? null,
        serialNumber: data.serialNumber ?? null,
        batteryType: data.batteryType ?? null,
        notes: data.notes ?? null,
        purchasedAt: data.purchasedAt ?? null,
        vendor: data.vendor ?? null,
        purchasePriceCents: data.purchasePriceCents ?? null,
        fflName: data.fflName ?? null,
        fflTransferFeeCents: data.fflTransferFeeCents ?? null,
        orderNumber: data.orderNumber ?? null,
        isNfa: data.isNfa ?? false,
        nfaStatus: data.nfaStatus ?? null,
        nfaType: data.nfaType ?? null,
        nfaFormType: data.nfaFormType ?? null,
        nfaControlNumber: data.nfaControlNumber ?? null,
        nfaSubmittedAt: data.nfaSubmittedAt ?? null,
        nfaApprovedAt: data.nfaApprovedAt ?? null,
        nfaRegistrationType: data.nfaRegistrationType ?? null,
        nfaTrustDocumentId: data.nfaTrustDocumentId ?? null,
        nfaEngravingText: data.nfaEngravingText ?? null,
        nfaBarrelLength: data.nfaBarrelLength ?? null,
        nfaOverallLength: data.nfaOverallLength ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    return row
  },

  async updateAccessory(
    accessoryId: number,
    userId: number,
    data: UpdateAccessoryData,
  ): Promise<WeaponAccessory | null> {
    const patch: Record<string, unknown> = { updatedAt: new Date() }
    if (data.weaponId !== undefined) patch.weaponId = data.weaponId
    if (data.mounted !== undefined) patch.mounted = data.mounted
    if (data.category !== undefined) patch.category = data.category
    if (data.name !== undefined) patch.name = data.name
    if (data.brand !== undefined) patch.brand = data.brand
    if (data.serialNumber !== undefined) patch.serialNumber = data.serialNumber
    if (data.batteryType !== undefined) patch.batteryType = data.batteryType
    if (data.notes !== undefined) patch.notes = data.notes

    const [updated] = await db
      .update(weaponAccessories)
      .set(patch as any)
      .where(and(eq(weaponAccessories.id, accessoryId), eq(weaponAccessories.userId, userId)))
      .returning()
    return updated ?? null
  },

  async deleteAccessory(accessoryId: number, userId: number): Promise<void> {
    await photosRepository.deletePhotosForEntity(userId, 'accessory', accessoryId)
    await documentsRepository.deleteDocumentsForEntity(userId, 'accessory', accessoryId)
    await db
      .delete(weaponAccessories)
      .where(and(eq(weaponAccessories.id, accessoryId), eq(weaponAccessories.userId, userId)))
  },
}
