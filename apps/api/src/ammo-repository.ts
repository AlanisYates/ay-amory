import { db, ammoTypes, ammoTransactions, ammoLedgerEntries, rangeDaySessions, rangeDayWeapons, rangeDayStrings, weapons, type RangeDayGearPlan } from '@ay-armory/db'
import { eq, and, gte, lte, sql, inArray, isNotNull } from 'drizzle-orm'
import { photosRepository } from './photos-repository'

export type { RangeDayGearPlan }
export type AmmoType = typeof ammoTypes.$inferSelect
export type AmmoTransaction = typeof ammoTransactions.$inferSelect
export type AmmoLedgerEntry = typeof ammoLedgerEntries.$inferSelect
export type RangeDaySession = typeof rangeDaySessions.$inferSelect
export type Weapon = typeof weapons.$inferSelect
export type RangeDayString = typeof rangeDayStrings.$inferSelect

export type RangeDaySessionWeaponSummary = {
  id: number
  name: string
  caliber: string
}

export type RangeDayAmmoCostByType = {
  rounds: number
  costCents: number | null
  avgCentsPerRound: number | null
}

export type SessionAmmoCost = {
  estimatedAmmoCostCents: number | null
  pricedRounds: number
  ammoCostByType: Record<number, RangeDayAmmoCostByType>
}

export type CostLedgerEvent = {
  transactionId: number
  type: string
  occurredAt: Date | string
  price: number | null
  rangeDaySessionId: number | null
  ammoTypeId: number
  netQty: number
}

/**
 * Computes each range day's estimated ammo cost using perpetual moving weighted
 * average replayed chronologically by `(occurredAt, transactionId)`.
 *
 * Because each shot is priced against the on-hand weighted average at the moment
 * it occurred, adding cheaper or more expensive rounds later NEVER retroactively
 * changes an earlier range day's cost.
 */
export function computeRangeDayAmmoCosts(
  events: CostLedgerEvent[],
): Map<number, SessionAmmoCost> {
  // Group rows by transaction so multi-type acquisitions can allocate price proportionally.
  const txMap = new Map<number, {
    transactionId: number
    type: string
    occurredAtMs: number
    price: number | null
    rangeDaySessionId: number | null
    items: { ammoTypeId: number; netQty: number }[]
  }>()

  for (const ev of events) {
    const netQty = Number(ev.netQty)
    if (netQty === 0) continue
    let tx = txMap.get(ev.transactionId)
    if (!tx) {
      tx = {
        transactionId: ev.transactionId,
        type: ev.type,
        occurredAtMs: new Date(ev.occurredAt).getTime(),
        price: ev.price != null ? Number(ev.price) : null,
        rangeDaySessionId: ev.rangeDaySessionId,
        items: [],
      }
      txMap.set(ev.transactionId, tx)
    }
    tx.items.push({ ammoTypeId: ev.ammoTypeId, netQty })
  }

  const orderedTxs = [...txMap.values()].sort(
    (a, b) => a.occurredAtMs - b.occurredAtMs || a.transactionId - b.transactionId,
  )

  const stateByType = new Map<number, { qty: number; avgCentsPerRound: number | null }>()
  const accBySession = new Map<number, {
    rawCostCents: number
    pricedRounds: number
    byType: Map<number, { rounds: number; rawCostCents: number; pricedRounds: number }>
  }>()

  for (const tx of orderedTxs) {
    const totalPositiveQty = tx.items.reduce((s, i) => s + (i.netQty > 0 ? i.netQty : 0), 0)

    for (const item of tx.items) {
      const st = stateByType.get(item.ammoTypeId) ?? { qty: 0, avgCentsPerRound: null }
      stateByType.set(item.ammoTypeId, st)

      if (item.netQty > 0) {
        const prevQty = Math.max(0, st.qty)
        if (tx.price != null && totalPositiveQty > 0) {
          const allocPrice = tx.price * (item.netQty / totalPositiveQty)
          if (st.avgCentsPerRound != null && prevQty > 0) {
            st.avgCentsPerRound = (prevQty * st.avgCentsPerRound + allocPrice) / (prevQty + item.netQty)
          } else {
            st.avgCentsPerRound = allocPrice / item.netQty
          }
        }
        st.qty = prevQty + item.netQty
      } else if (item.netQty < 0) {
        const consumed = -item.netQty
        if (tx.type === 'range_day_shot' && tx.rangeDaySessionId != null) {
          let sess = accBySession.get(tx.rangeDaySessionId)
          if (!sess) {
            sess = { rawCostCents: 0, pricedRounds: 0, byType: new Map() }
            accBySession.set(tx.rangeDaySessionId, sess)
          }
          let perType = sess.byType.get(item.ammoTypeId)
          if (!perType) {
            perType = { rounds: 0, rawCostCents: 0, pricedRounds: 0 }
            sess.byType.set(item.ammoTypeId, perType)
          }
          perType.rounds += consumed
          if (st.avgCentsPerRound != null) {
            const shotCost = consumed * st.avgCentsPerRound
            sess.rawCostCents += shotCost
            sess.pricedRounds += consumed
            perType.rawCostCents += shotCost
            perType.pricedRounds += consumed
          }
        }
        st.qty = Math.max(0, st.qty - consumed)
      }
    }
  }

  const out = new Map<number, SessionAmmoCost>()
  for (const [sessionId, sess] of accBySession) {
    const ammoCostByType: Record<number, RangeDayAmmoCostByType> = {}
    for (const [ammoTypeId, t] of sess.byType) {
      ammoCostByType[ammoTypeId] = {
        rounds: t.rounds,
        costCents: t.pricedRounds > 0 ? Math.round(t.rawCostCents) : null,
        avgCentsPerRound: t.pricedRounds > 0 ? t.rawCostCents / t.pricedRounds : null,
      }
    }
    out.set(sessionId, {
      estimatedAmmoCostCents: sess.pricedRounds > 0 ? Math.round(sess.rawCostCents) : null,
      pricedRounds: sess.pricedRounds,
      ammoCostByType,
    })
  }
  return out
}

export type RangeDaySessionSummary = RangeDaySession & {
  totalRounds: number
  stringCount: number
  weapons: RangeDaySessionWeaponSummary[]
  onSiteSpendCents: number
  estimatedAmmoCostCents: number | null
  pricedRounds: number
}

export function attachRangeDaySummaries(
  sessions: RangeDaySession[],
  weaponRows: { sessionId: number; id: number; name: string; caliber: string }[],
  stringRows: { sessionId: number; rounds: number }[],
  pricedTxRows: { rangeDaySessionId: number | null; price: number | null }[],
  ammoCostBySession?: Map<number, SessionAmmoCost>,
): RangeDaySessionSummary[] {
  const weaponsBySession = new Map<number, RangeDaySessionWeaponSummary[]>()
  for (const r of weaponRows) {
    const arr = weaponsBySession.get(r.sessionId) ?? []
    arr.push({ id: r.id, name: r.name, caliber: r.caliber })
    weaponsBySession.set(r.sessionId, arr)
  }

  const roundsBySession = new Map<number, { totalRounds: number; stringCount: number }>()
  for (const r of stringRows) {
    const cur = roundsBySession.get(r.sessionId) ?? { totalRounds: 0, stringCount: 0 }
    cur.totalRounds += Number(r.rounds ?? 0)
    cur.stringCount += 1
    roundsBySession.set(r.sessionId, cur)
  }

  const spendBySession = new Map<number, number>()
  for (const r of pricedTxRows) {
    if (r.rangeDaySessionId == null || r.price == null) continue
    spendBySession.set(
      r.rangeDaySessionId,
      (spendBySession.get(r.rangeDaySessionId) ?? 0) + Number(r.price),
    )
  }

  return sessions.map((s) => {
    const roundStats = roundsBySession.get(s.id)
    const ammoCost = ammoCostBySession?.get(s.id)
    return {
      ...s,
      totalRounds: roundStats?.totalRounds ?? 0,
      stringCount: roundStats?.stringCount ?? 0,
      weapons: weaponsBySession.get(s.id) ?? [],
      onSiteSpendCents: spendBySession.get(s.id) ?? 0,
      estimatedAmmoCostCents: ammoCost?.estimatedAmmoCostCents ?? null,
      pricedRounds: ammoCost?.pricedRounds ?? 0,
    }
  })
}

export type GunLoadedRow = { weaponId: number | null; ammoTypeId: number; qty: number }

// Pure summation of gun-location ledger rows. Ledger quantities are already
// signed (load=+, shoot/return=−), so we sum them directly. Do NOT re-flip the
// sign by transaction type here — that double-counts fired/returned rounds.
export function sumGunLoaded(rows: GunLoadedRow[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const r of rows) {
    if (r.weaponId == null) continue
    const key = `${r.weaponId}:${r.ammoTypeId}`
    map.set(key, (map.get(key) ?? 0) + Number(r.qty))
  }
  return map
}

export type CreateAmmoTypeData = {
  userId: number
  name: string
  caliber: string
  grain?: number | null
  brand?: string | null
  description?: string | null
}

export type UpdateAmmoTypeData = {
  name?: string
  caliber?: string
  grain?: number | null
  brand?: string | null
  description?: string | null
}

export type TxEntryInput = {
  ammoTypeId: number
  quantity: number
  location: string
  isBalancing: boolean
}

export type CreateTransactionData = {
  userId: number
  type: string
  note?: string | null
  occurredAt: string
  price?: number | null
  vendor?: string | null
  rangeDaySessionId?: number | null
  entries: TxEntryInput[]
}

export type TransactionWithEntries = AmmoTransaction & { entries: AmmoLedgerEntry[] }

export type InventoryItem = AmmoType & { balance: number }

export type BagContentItem = {
  ammoTypeId: number
  taken: number
  acquired: number
  inBag: number
}

export type TxFilters = {
  type?: string
  ammoTypeId?: number
  occurredAfter?: string
  occurredBefore?: string
}

export const ammoRepository = {
  // ── Ammo Types ───────────────────────────────────────────────────────────

  async createAmmoType(data: CreateAmmoTypeData): Promise<AmmoType> {
    const now = new Date()
    const [type] = await db
      .insert(ammoTypes)
      .values({
        userId: data.userId,
        name: data.name,
        caliber: data.caliber,
        grain: data.grain ?? null,
        brand: data.brand ?? null,
        description: data.description ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    return type
  },

  async listAmmoTypes(userId: number): Promise<AmmoType[]> {
    return db.select().from(ammoTypes).where(eq(ammoTypes.userId, userId))
  },

  async getAmmoType(id: number, userId: number): Promise<AmmoType | null> {
    const [type] = await db
      .select()
      .from(ammoTypes)
      .where(and(eq(ammoTypes.id, id), eq(ammoTypes.userId, userId)))
    return type ?? null
  },

  async updateAmmoType(id: number, userId: number, data: UpdateAmmoTypeData): Promise<AmmoType | null> {
    const [updated] = await db
      .update(ammoTypes)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(ammoTypes.id, id), eq(ammoTypes.userId, userId)))
      .returning()
    return updated ?? null
  },

  async hasLedgerEntriesForType(ammoTypeId: number): Promise<boolean> {
    const [entry] = await db
      .select()
      .from(ammoLedgerEntries)
      .where(eq(ammoLedgerEntries.ammoTypeId, ammoTypeId))
      .limit(1)
    return entry != null
  },

  async deleteAmmoType(id: number, userId: number): Promise<void> {
    await db.delete(ammoTypes).where(and(eq(ammoTypes.id, id), eq(ammoTypes.userId, userId)))
  },

  // ── Transactions ─────────────────────────────────────────────────────────

  async createTransactionWithEntries(data: CreateTransactionData): Promise<TransactionWithEntries> {
    return db.transaction(async (tx) => {
      const [transaction] = await tx
        .insert(ammoTransactions)
        .values({
          userId: data.userId,
          type: data.type,
          note: data.note ?? null,
          occurredAt: new Date(data.occurredAt),
          price: data.price ?? null,
          vendor: data.vendor ?? null,
          rangeDaySessionId: data.rangeDaySessionId ?? null,
          createdAt: new Date(),
        })
        .returning()

      const entryRecords: AmmoLedgerEntry[] = []
      for (const e of data.entries) {
        const [entry] = await tx
          .insert(ammoLedgerEntries)
          .values({
            transactionId: transaction.id,
            ammoTypeId: e.ammoTypeId,
            quantity: e.quantity,
            location: e.location,
            isBalancing: e.isBalancing,
            createdAt: new Date(),
          })
          .returning()
        entryRecords.push(entry)
      }

      return { ...transaction, entries: entryRecords }
    })
  },

  async listTransactions(userId: number, filters?: TxFilters): Promise<AmmoTransaction[]> {
    const conditions = [eq(ammoTransactions.userId, userId)]
    if (filters?.type) conditions.push(eq(ammoTransactions.type, filters.type))
    if (filters?.occurredAfter) conditions.push(gte(ammoTransactions.occurredAt, new Date(filters.occurredAfter)))
    if (filters?.occurredBefore) conditions.push(lte(ammoTransactions.occurredAt, new Date(filters.occurredBefore)))
    return db.select().from(ammoTransactions).where(and(...conditions))
  },

  async getTransaction(id: number, userId: number): Promise<TransactionWithEntries | null> {
    const [transaction] = await db
      .select()
      .from(ammoTransactions)
      .where(and(eq(ammoTransactions.id, id), eq(ammoTransactions.userId, userId)))
    if (!transaction) return null

    const entries = await db
      .select()
      .from(ammoLedgerEntries)
      .where(eq(ammoLedgerEntries.transactionId, id))

    return { ...transaction, entries }
  },

  // ── Inventory ─────────────────────────────────────────────────────────────

  async getInventory(userId: number): Promise<InventoryItem[]> {
    const types = await db.select().from(ammoTypes).where(eq(ammoTypes.userId, userId))
    if (types.length === 0) return []

    const results: InventoryItem[] = []
    for (const type of types) {
      const [row] = await db
        .select({ balance: sql<number>`COALESCE(SUM(${ammoLedgerEntries.quantity}), 0)` })
        .from(ammoLedgerEntries)
        .where(
          and(
            eq(ammoLedgerEntries.ammoTypeId, type.id),
            eq(ammoLedgerEntries.location, 'storage'),
            eq(ammoLedgerEntries.isBalancing, false),
          ),
        )
      results.push({ ...type, balance: Number(row.balance) })
    }
    return results
  },

  // ── Range Day Sessions ────────────────────────────────────────────────────

  async createRangeDaySession(data: {
    userId: number
    rangeId?: number | null
    note?: string | null
    staged?: boolean
    stagedBag?: { ammoTypeId: number; quantity: number }[]
    rangeGear?: RangeDayGearPlan | null
  }): Promise<RangeDaySession> {
    const [session] = await db
      .insert(rangeDaySessions)
      .values({
        userId: data.userId,
        rangeId: data.rangeId ?? null,
        note: data.note ?? null,
        status: data.staged ? 'staged' : 'active',
        startedAt: data.staged ? null : new Date(),
        endedAt: null,
        stagedBag: data.staged ? (data.stagedBag ?? []) : null,
        rangeGear: data.rangeGear ?? null,
      })
      .returning()
    return session
  },

  async getRangeDaySession(id: number, userId: number): Promise<RangeDaySession | null> {
    const [session] = await db
      .select()
      .from(rangeDaySessions)
      .where(and(eq(rangeDaySessions.id, id), eq(rangeDaySessions.userId, userId)))
    return session ?? null
  },

  async listRangeDaySessions(userId: number): Promise<RangeDaySession[]> {
    return db.select().from(rangeDaySessions).where(eq(rangeDaySessions.userId, userId))
  },

  async getUserRangeDayAmmoCosts(userId: number): Promise<Map<number, SessionAmmoCost>> {
    const rows = await db
      .select({
        transactionId: ammoTransactions.id,
        type: ammoTransactions.type,
        occurredAt: ammoTransactions.occurredAt,
        price: ammoTransactions.price,
        rangeDaySessionId: ammoTransactions.rangeDaySessionId,
        ammoTypeId: ammoLedgerEntries.ammoTypeId,
        netQty: sql<number>`SUM(${ammoLedgerEntries.quantity})`,
      })
      .from(ammoLedgerEntries)
      .innerJoin(ammoTransactions, eq(ammoLedgerEntries.transactionId, ammoTransactions.id))
      .where(
        and(
          eq(ammoTransactions.userId, userId),
          eq(ammoLedgerEntries.isBalancing, false),
        ),
      )
      .groupBy(
        ammoTransactions.id,
        ammoTransactions.type,
        ammoTransactions.occurredAt,
        ammoTransactions.price,
        ammoTransactions.rangeDaySessionId,
        ammoLedgerEntries.ammoTypeId,
      )
    return computeRangeDayAmmoCosts(rows)
  },

  async getRangeDayAmmoCost(userId: number, sessionId: number): Promise<SessionAmmoCost> {
    const all = await this.getUserRangeDayAmmoCosts(userId)
    return all.get(sessionId) ?? {
      estimatedAmmoCostCents: null,
      pricedRounds: 0,
      ammoCostByType: {},
    }
  },

  async listRangeDaySessionsWithSummary(userId: number): Promise<RangeDaySessionSummary[]> {
    const sessions = await this.listRangeDaySessions(userId)
    if (sessions.length === 0) return []

    const sessionIds = sessions.map(s => s.id)
    const [weaponRows, stringRows, pricedTxRows, ammoCostBySession] = await Promise.all([
      db
        .select({
          sessionId: rangeDayWeapons.sessionId,
          id: weapons.id,
          name: weapons.name,
          caliber: weapons.caliber,
        })
        .from(rangeDayWeapons)
        .innerJoin(weapons, eq(rangeDayWeapons.weaponId, weapons.id))
        .where(inArray(rangeDayWeapons.sessionId, sessionIds)),
      db
        .select({
          sessionId: rangeDayStrings.sessionId,
          rounds: rangeDayStrings.rounds,
        })
        .from(rangeDayStrings)
        .where(inArray(rangeDayStrings.sessionId, sessionIds)),
      db
        .select({
          rangeDaySessionId: ammoTransactions.rangeDaySessionId,
          price: ammoTransactions.price,
        })
        .from(ammoTransactions)
        .where(
          and(
            eq(ammoTransactions.userId, userId),
            inArray(ammoTransactions.rangeDaySessionId, sessionIds),
            isNotNull(ammoTransactions.price),
          ),
        ),
      this.getUserRangeDayAmmoCosts(userId),
    ])

    return attachRangeDaySummaries(sessions, weaponRows, stringRows, pricedTxRows, ammoCostBySession)
  },

  async endRangeDaySession(id: number): Promise<RangeDaySession> {
    const [session] = await db
      .update(rangeDaySessions)
      .set({ endedAt: new Date(), status: 'ended' })
      .where(eq(rangeDaySessions.id, id))
      .returning()
    return session
  },

  async startStagedSession(id: number): Promise<RangeDaySession> {
    const [session] = await db
      .update(rangeDaySessions)
      .set({ startedAt: new Date(), status: 'active', stagedBag: null })
      .where(eq(rangeDaySessions.id, id))
      .returning()
    return session
  },

  async updateStagedSession(
    id: number,
    data: {
      rangeId?: number | null
      note?: string | null
      weapons?: number[]
      ammo?: { ammoTypeId: number; quantity: number }[]
      rangeGear?: RangeDayGearPlan | null
    },
  ): Promise<RangeDaySession> {
    if (data.weapons !== undefined) {
      await db.delete(rangeDayWeapons).where(eq(rangeDayWeapons.sessionId, id))
      await this.createRangeDayWeapons(id, data.weapons)
    }
    const setPatch: Partial<typeof rangeDaySessions.$inferInsert> = {
      ...(data.rangeId !== undefined ? { rangeId: data.rangeId } : {}),
      ...(data.note !== undefined ? { note: data.note } : {}),
      ...(data.ammo !== undefined ? { stagedBag: data.ammo } : {}),
      ...(data.rangeGear !== undefined ? { rangeGear: data.rangeGear } : {}),
    }
    if (Object.keys(setPatch).length === 0) {
      const [session] = await db.select().from(rangeDaySessions).where(eq(rangeDaySessions.id, id))
      return session
    }
    const [session] = await db
      .update(rangeDaySessions)
      .set(setPatch)
      .where(eq(rangeDaySessions.id, id))
      .returning()
    return session
  },

  async updateRangeDayGear(id: number, rangeGear: RangeDayGearPlan | null): Promise<RangeDaySession> {
    const [session] = await db
      .update(rangeDaySessions)
      .set({ rangeGear })
      .where(eq(rangeDaySessions.id, id))
      .returning()
    return session
  },

  async updateRangeDayRange(id: number, rangeId: number | null): Promise<RangeDaySession> {
    const [session] = await db
      .update(rangeDaySessions)
      .set({ rangeId })
      .where(eq(rangeDaySessions.id, id))
      .returning()
    return session
  },

  async deleteStagedSession(id: number, userId?: number): Promise<void> {
    if (userId != null) {
      await photosRepository.deletePhotosForEntity(userId, 'range_day', id)
    }
    await db.delete(rangeDayWeapons).where(eq(rangeDayWeapons.sessionId, id))
    await db.delete(rangeDaySessions).where(eq(rangeDaySessions.id, id))
  },

  async getBagContents(sessionId: number): Promise<BagContentItem[]> {
    // Sum entries per ammo type, splitting by transaction type
    const rows = await db
      .select({
        ammoTypeId: ammoLedgerEntries.ammoTypeId,
        txType: ammoTransactions.type,
        qty: sql<number>`SUM(${ammoLedgerEntries.quantity})`,
      })
      .from(ammoLedgerEntries)
      .innerJoin(ammoTransactions, eq(ammoLedgerEntries.transactionId, ammoTransactions.id))
      .where(
        and(
          eq(ammoTransactions.rangeDaySessionId, sessionId),
          eq(ammoLedgerEntries.location, 'bag'),
          eq(ammoLedgerEntries.isBalancing, false),
        ),
      )
      .groupBy(ammoLedgerEntries.ammoTypeId, ammoTransactions.type)

    const byType = new Map<number, BagContentItem>()
    for (const row of rows) {
      const cur = byType.get(row.ammoTypeId) ?? { ammoTypeId: row.ammoTypeId, taken: 0, acquired: 0, inBag: 0 }
      const qty = Number(row.qty)
      if (row.txType === 'range_day_start') cur.taken += qty
      else if (row.txType === 'acquisition') cur.acquired += qty
      cur.inBag += qty
      byType.set(row.ammoTypeId, cur)
    }
    return Array.from(byType.values())
  },

  // ── Ammo Type Detail ──────────────────────────────────────────────────────

  /** All transactions that touch a given ammo type, with their full entry list. */
  async listTransactionsForAmmoType(userId: number, ammoTypeId: number): Promise<TransactionWithEntries[]> {
    // Find every transaction that has at least one entry for this ammo type
    const rows = await db
      .selectDistinct({ id: ammoTransactions.id })
      .from(ammoTransactions)
      .innerJoin(ammoLedgerEntries, eq(ammoLedgerEntries.transactionId, ammoTransactions.id))
      .where(
        and(
          eq(ammoTransactions.userId, userId),
          eq(ammoLedgerEntries.ammoTypeId, ammoTypeId),
        ),
      )

    if (rows.length === 0) return []

    const txIds = rows.map(r => r.id)

    // Fetch all matching transactions + all their entries in two batched queries
    const [txs, entries] = await Promise.all([
      db
        .select()
        .from(ammoTransactions)
        .where(inArray(ammoTransactions.id, txIds))
        .orderBy(ammoTransactions.occurredAt),
      db
        .select()
        .from(ammoLedgerEntries)
        .where(inArray(ammoLedgerEntries.transactionId, txIds)),
    ])

    return txs.map(tx => ({
      ...tx,
      entries: entries.filter(e => e.transactionId === tx.id),
    }))
  },

  async listTransactionsForRangeDay(sessionId: number, userId: number): Promise<TransactionWithEntries[]> {
    const txs = await db
      .select()
      .from(ammoTransactions)
      .where(and(eq(ammoTransactions.userId, userId), eq(ammoTransactions.rangeDaySessionId, sessionId)))
      .orderBy(ammoTransactions.occurredAt)
    if (txs.length === 0) return []
    const txIds = txs.map(t => t.id)
    const entries = await db.select().from(ammoLedgerEntries).where(inArray(ammoLedgerEntries.transactionId, txIds))
    return txs.map(tx => ({ ...tx, entries: entries.filter(e => e.transactionId === tx.id) }))
  },

  // ── Range Day Weapons (brought guns) ─────────────────────────────────────

  async createRangeDayWeapons(sessionId: number, weaponIds: number[]): Promise<void> {
    if (weaponIds.length === 0) return
    await db.insert(rangeDayWeapons).values(weaponIds.map(w => ({ sessionId, weaponId: w })))
  },

  async listRangeDayWeapons(sessionId: number): Promise<Weapon[]> {
    return db
      .select({
        id: weapons.id,
        userId: weapons.userId,
        name: weapons.name,
        brand: weapons.brand,
        caliber: weapons.caliber,
        type: weapons.type,
        serialNumber: weapons.serialNumber,
        notes: weapons.notes,
        cleaningIntervalRounds: weapons.cleaningIntervalRounds,
        cleaningIntervalDays: weapons.cleaningIntervalDays,
        initialRounds: weapons.initialRounds,
        purchasedAt: weapons.purchasedAt,
        vendor: weapons.vendor,
        purchasePriceCents: weapons.purchasePriceCents,
        fflName: weapons.fflName,
        fflTransferFeeCents: weapons.fflTransferFeeCents,
        orderNumber: weapons.orderNumber,
        isNfa: weapons.isNfa,
        nfaStatus: weapons.nfaStatus,
        nfaType: weapons.nfaType,
        nfaFormType: weapons.nfaFormType,
        nfaControlNumber: weapons.nfaControlNumber,
        nfaSubmittedAt: weapons.nfaSubmittedAt,
        nfaApprovedAt: weapons.nfaApprovedAt,
        nfaRegistrationType: weapons.nfaRegistrationType,
        nfaTrustDocumentId: weapons.nfaTrustDocumentId,
        nfaEngravingText: weapons.nfaEngravingText,
        nfaBarrelLength: weapons.nfaBarrelLength,
        nfaOverallLength: weapons.nfaOverallLength,
        createdAt: weapons.createdAt,
        updatedAt: weapons.updatedAt,
      })
      .from(rangeDayWeapons)
      .innerJoin(weapons, eq(rangeDayWeapons.weaponId, weapons.id))
      .where(eq(rangeDayWeapons.sessionId, sessionId))
  },

  // ── Shooting flow: Load / Shoot / Return ──────────────────────────────────

  async getGunLoaded(sessionId: number): Promise<Map<string, number>> {
    const rows = await db
      .select({
        weaponId: ammoLedgerEntries.weaponId,
        ammoTypeId: ammoLedgerEntries.ammoTypeId,
        qty: sql<number>`SUM(${ammoLedgerEntries.quantity})`,
      })
      .from(ammoLedgerEntries)
      .innerJoin(ammoTransactions, eq(ammoLedgerEntries.transactionId, ammoTransactions.id))
      .where(
        and(
          eq(ammoTransactions.rangeDaySessionId, sessionId),
          eq(ammoLedgerEntries.location, 'gun'),
          eq(ammoLedgerEntries.isBalancing, false),
        ),
      )
      .groupBy(ammoLedgerEntries.weaponId, ammoLedgerEntries.ammoTypeId)

    return sumGunLoaded(rows)
  },

  /** Latest `range_day_load` timestamp per (weapon, ammoType) in a session.
   * Lets the range-day UI show "Loaded 15 · 12m ago · nothing shot yet" even
   * after a refresh (gun-loaded counts alone carry no timestamp). */
  async getLastLoadAt(sessionId: number): Promise<Map<string, string>> {
    const rows = await db
      .select({
        weaponId: ammoLedgerEntries.weaponId,
        ammoTypeId: ammoLedgerEntries.ammoTypeId,
        at: sql<string>`MAX(${ammoTransactions.occurredAt})`,
      })
      .from(ammoLedgerEntries)
      .innerJoin(ammoTransactions, eq(ammoLedgerEntries.transactionId, ammoTransactions.id))
      .where(
        and(
          eq(ammoTransactions.rangeDaySessionId, sessionId),
          eq(ammoTransactions.type, 'range_day_load'),
          eq(ammoLedgerEntries.location, 'gun'),
          eq(ammoLedgerEntries.isBalancing, false),
        ),
      )
      .groupBy(ammoLedgerEntries.weaponId, ammoLedgerEntries.ammoTypeId)

    const map = new Map<string, string>()
    for (const r of rows) {
      if (r.weaponId == null || r.at == null) continue
      map.set(`${r.weaponId}:${r.ammoTypeId}`, new Date(r.at).toISOString())
    }
    return map
  },

  async createLoad(data: { userId: number; sessionId: number; weaponId: number; ammoTypeId: number; rounds: number }): Promise<void> {
    const bag = await this.getBagContents(data.sessionId)
    const inBag = bag.find(b => b.ammoTypeId === data.ammoTypeId)?.inBag ?? 0
    if (data.rounds > inBag) throw new Error('overload')

    await db.transaction(async (tx) => {
      const [txRow] = await tx.insert(ammoTransactions).values({
        userId: data.userId,
        type: 'range_day_load',
        occurredAt: new Date(),
        rangeDaySessionId: data.sessionId,
        createdAt: new Date(),
      }).returning()
      await tx.insert(ammoLedgerEntries).values([
        { transactionId: txRow.id, ammoTypeId: data.ammoTypeId, quantity: -data.rounds, location: 'bag', isBalancing: false, createdAt: new Date() },
        { transactionId: txRow.id, ammoTypeId: data.ammoTypeId, weaponId: data.weaponId, quantity: data.rounds, location: 'gun', isBalancing: false, createdAt: new Date() },
      ])
    })
  },

  async createShoot(data: { userId: number; sessionId: number; weaponId: number; ammoTypeId: number; rounds: number; note?: string | null; occurredAt?: string }): Promise<RangeDayString> {
    const loaded = await this.getGunLoaded(data.sessionId)
    const have = loaded.get(`${data.weaponId}:${data.ammoTypeId}`) ?? 0
    if (data.rounds > have) throw new Error('overload')

    const occurredAt = new Date(data.occurredAt ?? new Date().toISOString())
    return db.transaction(async (tx) => {
      const [txRow] = await tx.insert(ammoTransactions).values({
        userId: data.userId,
        type: 'range_day_shot',
        note: data.note ?? null,
        occurredAt,
        rangeDaySessionId: data.sessionId,
        createdAt: new Date(),
      }).returning()
      await tx.insert(ammoLedgerEntries).values([
        { transactionId: txRow.id, ammoTypeId: data.ammoTypeId, weaponId: data.weaponId, quantity: -data.rounds, location: 'gun', isBalancing: false, createdAt: new Date() },
        { transactionId: txRow.id, ammoTypeId: data.ammoTypeId, weaponId: data.weaponId, quantity: data.rounds, location: 'equity', isBalancing: true, createdAt: new Date() },
      ])
      const [str] = await tx.insert(rangeDayStrings).values({
        sessionId: data.sessionId,
        transactionId: txRow.id,
        weaponId: data.weaponId,
        ammoTypeId: data.ammoTypeId,
        rounds: data.rounds,
        occurredAt,
        note: data.note ?? null,
      }).returning()
      return str
    })
  },

  async createReturn(data: { userId: number; sessionId: number; weaponId: number; ammoTypeId: number; rounds: number }): Promise<void> {
    const loaded = await this.getGunLoaded(data.sessionId)
    const have = loaded.get(`${data.weaponId}:${data.ammoTypeId}`) ?? 0
    if (data.rounds > have) throw new Error('overload')

    await db.transaction(async (tx) => {
      const [txRow] = await tx.insert(ammoTransactions).values({
        userId: data.userId,
        type: 'range_day_return',
        occurredAt: new Date(),
        rangeDaySessionId: data.sessionId,
        createdAt: new Date(),
      }).returning()
      await tx.insert(ammoLedgerEntries).values([
        { transactionId: txRow.id, ammoTypeId: data.ammoTypeId, weaponId: data.weaponId, quantity: -data.rounds, location: 'gun', isBalancing: false, createdAt: new Date() },
        { transactionId: txRow.id, ammoTypeId: data.ammoTypeId, quantity: data.rounds, location: 'bag', isBalancing: false, createdAt: new Date() },
      ])
    })
  },

  async listRangeDayStrings(sessionId: number): Promise<RangeDayString[]> {
    return db
      .select()
      .from(rangeDayStrings)
      .where(eq(rangeDayStrings.sessionId, sessionId))
      .orderBy(rangeDayStrings.occurredAt)
  },

  async deleteRangeDayString(id: number, userId: number): Promise<void> {
    const [str] = await db
      .select({ id: rangeDayStrings.id, transactionId: rangeDayStrings.transactionId })
      .from(rangeDayStrings)
      .innerJoin(ammoTransactions, eq(rangeDayStrings.transactionId, ammoTransactions.id))
      .where(and(eq(rangeDayStrings.id, id), eq(ammoTransactions.userId, userId)))
    if (!str) return
    await db.transaction(async (tx) => {
      await tx.delete(ammoLedgerEntries).where(eq(ammoLedgerEntries.transactionId, str.transactionId))
      await tx.delete(ammoTransactions).where(eq(ammoTransactions.id, str.transactionId))
      await tx.delete(rangeDayStrings).where(eq(rangeDayStrings.id, id))
    })
  },

  async updateRangeDayStringNote(id: number, sessionId: number, userId: number, note: string | null): Promise<RangeDayString | null> {
    const [str] = await db
      .select({ id: rangeDayStrings.id, transactionId: rangeDayStrings.transactionId })
      .from(rangeDayStrings)
      .innerJoin(ammoTransactions, eq(rangeDayStrings.transactionId, ammoTransactions.id))
      .where(and(
        eq(rangeDayStrings.id, id),
        eq(rangeDayStrings.sessionId, sessionId),
        eq(ammoTransactions.userId, userId),
      ))
    if (!str) return null
    return db.transaction(async (tx) => {
      await tx
        .update(ammoTransactions)
        .set({ note })
        .where(eq(ammoTransactions.id, str.transactionId))
      const [updated] = await tx
        .update(rangeDayStrings)
        .set({ note })
        .where(eq(rangeDayStrings.id, id))
        .returning()
      return updated ?? null
    })
  },
}
