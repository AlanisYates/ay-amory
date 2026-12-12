import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import {
  db,
  weapons,
  weaponCleanings,
  weaponMaintenanceSchedules,
  weaponMaintenanceLogs,
  weaponMagazines,
  weaponAccessories,
  ammoTypes,
  ammoTransactions,
  ammoLedgerEntries,
  rangeDaySessions,
  rangeDayWeapons,
  rangeDayStrings,
  type RangeDayGearPlan,
} from '@ay-armory/db'
import { eq, inArray } from 'drizzle-orm'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'
const app = new Hono()
app.use('/*', jwt({ secret: JWT_SECRET, alg: 'HS256' }))
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})
function getUserId(c: Context): number {
  return (c as any).get('jwtPayload').sub as number
}

app.get('/export', async (c) => {
  const userId = getUserId(c)
  const [
    weaponsRows,
    cleaningsRows,
    maintSchedulesRows,
    maintLogsRows,
    magazinesRows,
    accessoriesRows,
    ammoTypesRows,
    txRows,
    sessionsRows,
  ] = await Promise.all([
    db.select().from(weapons).where(eq(weapons.userId, userId)),
    db.select().from(weaponCleanings).where(eq(weaponCleanings.userId, userId)),
    db.select().from(weaponMaintenanceSchedules).where(eq(weaponMaintenanceSchedules.userId, userId)),
    db.select().from(weaponMaintenanceLogs).where(eq(weaponMaintenanceLogs.userId, userId)),
    db.select().from(weaponMagazines).where(eq(weaponMagazines.userId, userId)),
    db.select().from(weaponAccessories).where(eq(weaponAccessories.userId, userId)),
    db.select().from(ammoTypes).where(eq(ammoTypes.userId, userId)),
    db.select().from(ammoTransactions).where(eq(ammoTransactions.userId, userId)),
    db.select().from(rangeDaySessions).where(eq(rangeDaySessions.userId, userId)),
  ])
  const txIds = txRows.map(t => t.id)
  const [ledgerRows, rdWeaponsRows, rdStringsRows] = await Promise.all([
    txIds.length ? db.select().from(ammoLedgerEntries).where(inArray(ammoLedgerEntries.transactionId, txIds)) : Promise.resolve([] as any[]),
    sessionsRows.length ? db.select().from(rangeDayWeapons).where(inArray(rangeDayWeapons.sessionId, sessionsRows.map(s => s.id))) : Promise.resolve([] as any[]),
    sessionsRows.length ? db.select().from(rangeDayStrings).where(inArray(rangeDayStrings.sessionId, sessionsRows.map(s => s.id))) : Promise.resolve([] as any[]),
  ])
  return c.json({
    version: '1',
    exportedAt: new Date().toISOString(),
    weapons: weaponsRows,
    weaponCleanings: cleaningsRows,
    weaponMaintenanceSchedules: maintSchedulesRows,
    weaponMaintenanceLogs: maintLogsRows,
    weaponMagazines: magazinesRows,
    weaponAccessories: accessoriesRows,
    ammoTypes: ammoTypesRows,
    ammoTransactions: txRows,
    ammoLedgerEntries: ledgerRows,
    rangeDaySessions: sessionsRows,
    rangeDayWeapons: rdWeaponsRows,
    rangeDayStrings: rdStringsRows,
  })
})

app.post('/import', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const mode = body.mode === 'replace' ? 'replace' : 'merge'
  const data = body.data ?? body
  if (!data || data.version !== '1') return c.json({ error: 'Invalid backup: expected version 1' }, 400)

  const weaponsIn: any[] = Array.isArray(data.weapons) ? data.weapons : []
  const cleaningsIn: any[] = Array.isArray(data.weaponCleanings) ? data.weaponCleanings : []
  const hasMaintenanceData = Array.isArray(data.weaponMaintenanceSchedules) || Array.isArray(data.weaponMaintenanceLogs)
  const maintSchedulesIn: any[] = Array.isArray(data.weaponMaintenanceSchedules) ? data.weaponMaintenanceSchedules : []
  const maintLogsIn: any[] = Array.isArray(data.weaponMaintenanceLogs) ? data.weaponMaintenanceLogs : []
  const magazinesIn: any[] = Array.isArray(data.weaponMagazines) ? data.weaponMagazines : []
  const accessoriesIn: any[] = Array.isArray(data.weaponAccessories) ? data.weaponAccessories : []
  const ammoTypesIn: any[] = Array.isArray(data.ammoTypes) ? data.ammoTypes : []
  const txIn: any[] = Array.isArray(data.ammoTransactions) ? data.ammoTransactions : []
  const ledgerIn: any[] = Array.isArray(data.ammoLedgerEntries) ? data.ammoLedgerEntries : []
  const sessionsIn: any[] = Array.isArray(data.rangeDaySessions) ? data.rangeDaySessions : []
  const rdWeaponsIn: any[] = Array.isArray(data.rangeDayWeapons) ? data.rangeDayWeapons : []
  const rdStringsIn: any[] = Array.isArray(data.rangeDayStrings) ? data.rangeDayStrings : []

  if (mode === 'replace') {
    const userSessionIds = (await db.select({ id: rangeDaySessions.id }).from(rangeDaySessions).where(eq(rangeDaySessions.userId, userId))).map(r => r.id)
    if (userSessionIds.length) {
      await db.delete(rangeDayStrings).where(inArray(rangeDayStrings.sessionId, userSessionIds))
      await db.delete(rangeDayWeapons).where(inArray(rangeDayWeapons.sessionId, userSessionIds))
    }
    await db.delete(weaponMaintenanceLogs).where(eq(weaponMaintenanceLogs.userId, userId))
    await db.delete(weaponMaintenanceSchedules).where(eq(weaponMaintenanceSchedules.userId, userId))
    await db.delete(weaponCleanings).where(eq(weaponCleanings.userId, userId))
    await db.delete(weaponMagazines).where(eq(weaponMagazines.userId, userId))
    await db.delete(weaponAccessories).where(eq(weaponAccessories.userId, userId))
    const userTxIds = (await db.select({ id: ammoTransactions.id }).from(ammoTransactions).where(eq(ammoTransactions.userId, userId))).map(r => r.id)
    if (userTxIds.length) await db.delete(ammoLedgerEntries).where(inArray(ammoLedgerEntries.transactionId, userTxIds))
    await db.delete(ammoTransactions).where(eq(ammoTransactions.userId, userId))
    await db.delete(rangeDaySessions).where(eq(rangeDaySessions.userId, userId))
    await db.delete(weapons).where(eq(weapons.userId, userId))
    await db.delete(ammoTypes).where(eq(ammoTypes.userId, userId))
  }

  const weaponIdMap = new Map<number, number>()
  const ammoTypeIdMap = new Map<number, number>()
  const magazineIdMap = new Map<number, number>()
  const accessoryIdMap = new Map<number, number>()
  const sessionIdMap = new Map<number, number>()
  const txIdMap = new Map<number, number>()
  const scheduleIdMap = new Map<number, number>()

  const existingWeapons = await db.select().from(weapons).where(eq(weapons.userId, userId))
  const weaponKey = (w: any) => `${w.name}::${w.serialNumber ?? ''}::${w.caliber}`
  const existingWeaponMap = new Map(existingWeapons.map(w => [weaponKey(w), w.id]))
  for (const w of weaponsIn) {
    const key = weaponKey(w)
    if (mode === 'merge' && existingWeaponMap.has(key)) {
      weaponIdMap.set(w.id, existingWeaponMap.get(key)!)
      continue
    }
    const [created] = await db.insert(weapons).values({
      userId,
      name: w.name,
      brand: typeof w.brand === 'string' && w.brand.trim() ? w.brand.trim() : null,
      caliber: w.caliber,
      type: w.type,
      serialNumber: w.serialNumber ?? null,
      notes: w.notes ?? null,
      cleaningIntervalRounds: w.cleaningIntervalRounds ?? null,
      cleaningIntervalDays: w.cleaningIntervalDays ?? null,
      initialRounds: w.initialRounds ?? 0,
      createdAt: w.createdAt ? new Date(w.createdAt) : new Date(),
      updatedAt: new Date(),
    }).returning()
    weaponIdMap.set(w.id, created.id)
  }

  const existingAmmoTypes = await db.select().from(ammoTypes).where(eq(ammoTypes.userId, userId))
  const ammoKey = (a: any) => `${a.name}::${a.caliber}::${a.brand ?? ''}::${a.grain ?? ''}`
  const existingAmmoMap = new Map(existingAmmoTypes.map(a => [ammoKey(a), a.id]))
  for (const a of ammoTypesIn) {
    const key = ammoKey(a)
    if (mode === 'merge' && existingAmmoMap.has(key)) {
      ammoTypeIdMap.set(a.id, existingAmmoMap.get(key)!)
      continue
    }
    const [created] = await db.insert(ammoTypes).values({
      userId,
      name: a.name,
      caliber: a.caliber,
      grain: a.grain ?? null,
      brand: a.brand ?? null,
      description: a.description ?? null,
      createdAt: a.createdAt ? new Date(a.createdAt) : new Date(),
      updatedAt: new Date(),
    }).returning()
    ammoTypeIdMap.set(a.id, created.id)
  }

  let importedMagazineCount = 0
  for (const m of magazinesIn) {
    const newWeaponId = weaponIdMap.get(m.weaponId)
    if (!newWeaponId) continue
    const [created] = await db.insert(weaponMagazines).values({
      weaponId: newWeaponId,
      userId,
      quantity: Math.max(1, Math.floor(Number(m.quantity ?? 1) || 1)),
      capacity: m.capacity != null ? Math.floor(Number(m.capacity)) : null,
      brand: m.brand ?? null,
      notes: m.notes ?? null,
      createdAt: m.createdAt ? new Date(m.createdAt) : new Date(),
      updatedAt: new Date(),
    }).returning()
    if (m.id != null) magazineIdMap.set(m.id, created.id)
    importedMagazineCount++
  }

  let importedAccessoryCount = 0
  for (const a of accessoriesIn) {
    const newWeaponId = a.weaponId != null ? (weaponIdMap.get(a.weaponId) ?? null) : null
    const [created] = await db.insert(weaponAccessories).values({
      userId,
      weaponId: newWeaponId,
      mounted: newWeaponId != null ? (a.mounted !== undefined ? Boolean(a.mounted) : true) : false,
      category: a.category || 'other',
      name: a.name || 'Accessory',
      brand: a.brand ?? null,
      serialNumber: a.serialNumber ?? null,
      batteryType: a.batteryType ?? null,
      notes: a.notes ?? null,
      createdAt: a.createdAt ? new Date(a.createdAt) : new Date(),
      updatedAt: new Date(),
    }).returning()
    if (a.id != null) accessoryIdMap.set(a.id, created.id)
    importedAccessoryCount++
  }

  const remapRangeGear = (raw: any): RangeDayGearPlan | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const magazines = Array.isArray(raw.magazines)
      ? raw.magazines.map((m: any) => ({
          weaponId: weaponIdMap.get(Number(m.weaponId)) ?? Number(m.weaponId),
          magazineId: magazineIdMap.get(Number(m.magazineId)) ?? Number(m.magazineId),
          label: typeof m.label === 'string' ? m.label : 'Magazine',
          quantity: Math.max(0, Math.floor(Number(m.quantity ?? 0) || 0)),
          packed: Boolean(m.packed),
        }))
      : []
    const accessories = Array.isArray(raw.accessories)
      ? raw.accessories.map((a: any) => ({
          weaponId: a.weaponId != null ? (weaponIdMap.get(Number(a.weaponId)) ?? Number(a.weaponId)) : null,
          accessoryId: accessoryIdMap.get(Number(a.accessoryId)) ?? Number(a.accessoryId),
          name: typeof a.name === 'string' ? a.name : 'Accessory',
          category: typeof a.category === 'string' ? a.category : 'other',
          mounted: Boolean(a.mounted),
          packed: Boolean(a.packed),
        }))
      : []
    const essentials = Array.isArray(raw.essentials)
      ? raw.essentials
          .filter((e: any) => e && typeof e.id === 'string' && typeof e.label === 'string')
          .map((e: any) => ({
            id: e.id,
            label: e.label,
            packed: Boolean(e.packed),
          }))
      : []
    const plan: RangeDayGearPlan = { magazines, accessories, essentials }
    if (Array.isArray(raw.packedWeaponIds)) {
      plan.packedWeaponIds = Array.from(
        new Set(raw.packedWeaponIds.map((id: any) => weaponIdMap.get(Number(id)) ?? Number(id)).filter((n: number) => Number.isFinite(n))),
      )
    }
    if (Array.isArray(raw.packedAmmoIds)) {
      plan.packedAmmoIds = Array.from(
        new Set(raw.packedAmmoIds.map((id: any) => ammoTypeIdMap.get(Number(id)) ?? Number(id)).filter((n: number) => Number.isFinite(n))),
      )
    }
    return plan
  }

  for (const s of sessionsIn) {
    const isStaged = s.status === 'staged' && !s.startedAt
    const status = s.status ?? (s.endedAt ? 'ended' : 'active')
    const stagedBag = Array.isArray(s.stagedBag)
      ? s.stagedBag.map((b: any) => ({
          ammoTypeId: ammoTypeIdMap.get(Number(b.ammoTypeId)) ?? Number(b.ammoTypeId),
          quantity: Number(b.quantity),
        }))
      : null
    const [created] = await db.insert(rangeDaySessions).values({
      userId,
      note: s.note ?? null,
      status,
      startedAt: isStaged ? null : (s.startedAt ? new Date(s.startedAt) : new Date()),
      endedAt: s.endedAt ? new Date(s.endedAt) : null,
      stagedBag,
      rangeGear: remapRangeGear(s.rangeGear),
    }).returning()
    sessionIdMap.set(s.id, created.id)
  }

  for (const tx of txIn) {
    const newSessionId = tx.rangeDaySessionId != null ? sessionIdMap.get(tx.rangeDaySessionId) ?? null : null
    const [created] = await db.insert(ammoTransactions).values({
      userId,
      type: tx.type,
      note: tx.note ?? null,
      rangeDaySessionId: newSessionId,
      occurredAt: tx.occurredAt ? new Date(tx.occurredAt) : new Date(),
      price: tx.price ?? null,
      vendor: tx.vendor ?? null,
      createdAt: tx.createdAt ? new Date(tx.createdAt) : new Date(),
    }).returning()
    txIdMap.set(tx.id, created.id)
  }

  for (const e of ledgerIn) {
    const newTxId = txIdMap.get(e.transactionId)
    const newAmmoTypeId = ammoTypeIdMap.get(e.ammoTypeId)
    if (!newTxId || !newAmmoTypeId) continue
    const newWeaponId = e.weaponId != null ? weaponIdMap.get(e.weaponId) ?? null : null
    await db.insert(ammoLedgerEntries).values({
      transactionId: newTxId,
      ammoTypeId: newAmmoTypeId,
      weaponId: newWeaponId,
      quantity: e.quantity,
      location: e.location,
      isBalancing: e.isBalancing ?? false,
      createdAt: e.createdAt ? new Date(e.createdAt) : new Date(),
    })
  }

  for (const rw of rdWeaponsIn) {
    const newSessionId = sessionIdMap.get(rw.sessionId)
    const newWeaponId = weaponIdMap.get(rw.weaponId)
    if (!newSessionId || !newWeaponId) continue
    await db.insert(rangeDayWeapons).values({ sessionId: newSessionId, weaponId: newWeaponId })
  }

  const importedCleanings: { newCleaningId: number; newWeaponId: number; raw: any }[] = []
  for (const cl of cleaningsIn) {
    const newWeaponId = weaponIdMap.get(cl.weaponId)
    if (!newWeaponId) continue
    const [createdCleaning] = await db.insert(weaponCleanings).values({
      weaponId: newWeaponId,
      userId,
      cleanedAt: cl.cleanedAt ? new Date(cl.cleanedAt) : new Date(),
      roundCountAtCleaning: cl.roundCountAtCleaning ?? 0,
      note: cl.note ?? null,
      createdAt: cl.createdAt ? new Date(cl.createdAt) : new Date(),
    }).returning()
    importedCleanings.push({ newCleaningId: createdCleaning.id, newWeaponId, raw: cl })
  }

  let importedScheduleCount = 0
  let importedLogCount = 0

  if (hasMaintenanceData) {
    const existingSchedules = await db
      .select()
      .from(weaponMaintenanceSchedules)
      .where(eq(weaponMaintenanceSchedules.userId, userId))
    const schedKey = (weaponId: number, name: string) => `${weaponId}::${name}`
    const existingSchedMap = new Map(existingSchedules.map(s => [schedKey(s.weaponId, s.name), s.id]))

    const pendingSupersedes: { newId: number; rawSupersedes: number[] }[] = []
    for (const s of maintSchedulesIn) {
      const newWeaponId = weaponIdMap.get(s.weaponId)
      if (!newWeaponId) continue
      const key = schedKey(newWeaponId, s.name)
      if (mode === 'merge' && existingSchedMap.has(key)) {
        scheduleIdMap.set(s.id, existingSchedMap.get(key)!)
        continue
      }
      const [created] = await db.insert(weaponMaintenanceSchedules).values({
        weaponId: newWeaponId,
        userId,
        name: s.name,
        afterFiring: Boolean(s.afterFiring),
        intervalRounds: s.intervalRounds ?? null,
        intervalDays: s.intervalDays ?? null,
        instructions: s.instructions ?? null,
        baselineRounds: s.baselineRounds ?? null,
        baselineAt: s.baselineAt ? new Date(s.baselineAt) : null,
        supersedesScheduleIds: [],
        sortOrder: s.sortOrder ?? 0,
        createdAt: s.createdAt ? new Date(s.createdAt) : new Date(),
        updatedAt: new Date(),
      }).returning()
      scheduleIdMap.set(s.id, created.id)
      importedScheduleCount++
      if (Array.isArray(s.supersedesScheduleIds) && s.supersedesScheduleIds.length > 0) {
        pendingSupersedes.push({ newId: created.id, rawSupersedes: s.supersedesScheduleIds })
      }
    }

    for (const item of pendingSupersedes) {
      const remapped = Array.from(
        new Set(
          item.rawSupersedes
            .map(oldId => scheduleIdMap.get(Number(oldId)))
            .filter((nid): nid is number => nid != null && nid !== item.newId),
        ),
      )
      if (remapped.length > 0) {
        await db
          .update(weaponMaintenanceSchedules)
          .set({ supersedesScheduleIds: remapped, updatedAt: new Date() })
          .where(eq(weaponMaintenanceSchedules.id, item.newId))
      }
    }

    for (const l of maintLogsIn) {
      const newWeaponId = weaponIdMap.get(l.weaponId)
      if (!newWeaponId) continue
      const newScheduleId = l.scheduleId != null ? scheduleIdMap.get(l.scheduleId) ?? null : null
      const remappedSatisfied: number[] = Array.isArray(l.satisfiedScheduleIds)
        ? Array.from(
            new Set<number>(
              (l.satisfiedScheduleIds as unknown[])
                .map(oldId => scheduleIdMap.get(Number(oldId)))
                .filter((nid): nid is number => nid != null),
            ),
          )
        : []
      await db.insert(weaponMaintenanceLogs).values({
        weaponId: newWeaponId,
        userId,
        scheduleId: newScheduleId,
        title: l.title || 'Maintenance',
        satisfiedScheduleIds: remappedSatisfied,
        performedAt: l.performedAt ? new Date(l.performedAt) : new Date(),
        roundCountAtMaintenance: l.roundCountAtMaintenance ?? 0,
        note: l.note ?? null,
        legacyCleaningId: null,
        createdAt: l.createdAt ? new Date(l.createdAt) : new Date(),
      })
      importedLogCount++
    }
  } else {
    // Legacy v1 backup without maintenance arrays: backfill imported weapons' legacy intervals
    // and weaponCleanings into weapon_maintenance_schedules & weapon_maintenance_logs.
    const existingSchedules = await db
      .select()
      .from(weaponMaintenanceSchedules)
      .where(eq(weaponMaintenanceSchedules.userId, userId))
    const weaponHasSchedule = new Set(existingSchedules.map(s => s.weaponId))
    const cleaningScheduleByWeapon = new Map<number, number>()
    for (const s of existingSchedules) {
      if (s.name === 'Cleaning' && !cleaningScheduleByWeapon.has(s.weaponId)) {
        cleaningScheduleByWeapon.set(s.weaponId, s.id)
      }
    }

    for (const w of weaponsIn) {
      const newWeaponId = weaponIdMap.get(w.id)
      if (!newWeaponId) continue
      if (weaponHasSchedule.has(newWeaponId)) continue
      if (w.cleaningIntervalRounds == null && w.cleaningIntervalDays == null) continue
      const [created] = await db.insert(weaponMaintenanceSchedules).values({
        weaponId: newWeaponId,
        userId,
        name: 'Cleaning',
        afterFiring: false,
        intervalRounds: w.cleaningIntervalRounds ?? null,
        intervalDays: w.cleaningIntervalDays ?? null,
        instructions: null,
        supersedesScheduleIds: [],
        sortOrder: 0,
        createdAt: w.createdAt ? new Date(w.createdAt) : new Date(),
        updatedAt: new Date(),
      }).returning()
      weaponHasSchedule.add(newWeaponId)
      cleaningScheduleByWeapon.set(newWeaponId, created.id)
      importedScheduleCount++
    }

    for (const cl of importedCleanings) {
      const schedId = cleaningScheduleByWeapon.get(cl.newWeaponId) ?? null
      await db.insert(weaponMaintenanceLogs).values({
        weaponId: cl.newWeaponId,
        userId,
        scheduleId: schedId,
        title: 'Cleaning',
        satisfiedScheduleIds: schedId != null ? [schedId] : [],
        performedAt: cl.raw.cleanedAt ? new Date(cl.raw.cleanedAt) : new Date(),
        roundCountAtMaintenance: cl.raw.roundCountAtCleaning ?? 0,
        note: cl.raw.note ?? null,
        legacyCleaningId: cl.newCleaningId,
        createdAt: cl.raw.createdAt ? new Date(cl.raw.createdAt) : new Date(),
      })
      importedLogCount++
    }
  }

  for (const rs of rdStringsIn) {
    const newSessionId = sessionIdMap.get(rs.sessionId)
    const newTxId = txIdMap.get(rs.transactionId)
    const newWeaponId = weaponIdMap.get(rs.weaponId)
    const newAmmoTypeId = ammoTypeIdMap.get(rs.ammoTypeId)
    if (!newSessionId || !newTxId || !newWeaponId || !newAmmoTypeId) continue
    await db.insert(rangeDayStrings).values({
      sessionId: newSessionId,
      transactionId: newTxId,
      weaponId: newWeaponId,
      ammoTypeId: newAmmoTypeId,
      rounds: rs.rounds,
      occurredAt: rs.occurredAt ? new Date(rs.occurredAt) : new Date(),
      note: rs.note ?? null,
    })
  }

  return c.json({
    imported: {
      weapons: weaponIdMap.size,
      weaponCleanings: cleaningsIn.length,
      weaponMaintenanceSchedules: importedScheduleCount,
      weaponMaintenanceLogs: importedLogCount,
      weaponMagazines: importedMagazineCount,
      weaponAccessories: importedAccessoryCount,
      ammoTypes: ammoTypeIdMap.size,
      rangeDaySessions: sessionIdMap.size,
      transactions: txIdMap.size,
    },
    mode,
  })
})

export default app
