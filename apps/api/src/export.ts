import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import { zipSync, unzipSync, strToU8, strFromU8, type Zippable } from 'fflate'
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
  ranges,
  type RangeDayGearPlan,
} from '@ay-armory/db'
import { eq, inArray } from 'drizzle-orm'
import { photosRepository, isPhotoEntityType } from './photos-repository'
import { generatePhotoKeys, getPhotoStorage } from './photo-storage'
import { documentsRepository, isDocumentCategory } from './documents-repository'
import { generateDocumentKey, getDocumentStorage } from './document-storage'
import path from 'node:path'

function isDocumentEntityType(value: unknown): value is 'weapon' | 'accessory' | 'user' | 'range' {
  return value === 'weapon' || value === 'accessory' || value === 'user' || value === 'range'
}

const MAX_ZIP_BYTES = 250 * 1024 * 1024 // 250 MB
const MAX_ZIP_ENTRIES = 5000

function isSafeArchivePath(entryPath: string): boolean {
  if (!entryPath || entryPath.startsWith('/') || entryPath.includes('\\') || entryPath.includes('..')) {
    return false
  }
  return true
}

function extFromMime(mimeType: string | undefined): string {
  if (mimeType === 'image/jpeg') return 'jpg'
  if (mimeType === 'image/png') return 'png'
  return 'webp'
}

const SENSITIVE_DOCUMENT_CATEGORIES = new Set(['eft_fingerprints', 'passport_photo', 'trust'])

function extFromFilename(filename: string | undefined, mimeType: string | undefined): string {
  const safe = path.basename(filename || '')
  const ext = path.extname(safe).replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (ext) return ext.slice(0, 16)
  const mime = (mimeType || '').toLowerCase()
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'application/octet-stream') return 'bin'
  return 'bin'
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = String(value)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function safeArchiveName(raw: string, fallback: string): string {
  const base = path.basename(raw || fallback).replace(/[^\w.\- ()]/g, '_').trim()
  return base || fallback
}

function cents(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return ''
  return (Number(n) / 100).toFixed(2)
}

function dateOnly(value: Date | string | null | undefined): string {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

function uniqueName(name: string, used: Set<string>): string {
  let out = name
  let i = 2
  while (used.has(out.toLowerCase())) {
    const ext = path.extname(name)
    const stem = ext ? name.slice(0, -ext.length) : name
    out = `${stem}_${i}${ext}`
    i++
  }
  used.add(out.toLowerCase())
  return out
}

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

async function buildExportPayload(userId: number) {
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
    rangesRows,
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
    db.select().from(ranges).where(eq(ranges.userId, userId)),
  ])
  const txIds = txRows.map(t => t.id)
  const [ledgerRows, rdWeaponsRows, rdStringsRows] = await Promise.all([
    txIds.length ? db.select().from(ammoLedgerEntries).where(inArray(ammoLedgerEntries.transactionId, txIds)) : Promise.resolve([] as any[]),
    sessionsRows.length ? db.select().from(rangeDayWeapons).where(inArray(rangeDayWeapons.sessionId, sessionsRows.map(s => s.id))) : Promise.resolve([] as any[]),
    sessionsRows.length ? db.select().from(rangeDayStrings).where(inArray(rangeDayStrings.sessionId, sessionsRows.map(s => s.id))) : Promise.resolve([] as any[]),
  ])
  return {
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
    ranges: rangesRows,
  }
}

app.get('/export', async (c) => {
  const userId = getUserId(c)
  return c.json(await buildExportPayload(userId))
})

app.get('/export/full', async (c) => {
  const userId = getUserId(c)
  const includeSensitiveRaw = c.req.query('includeSensitive')
  const includeSensitive = !(includeSensitiveRaw === 'false' || includeSensitiveRaw === '0')
  const payload = await buildExportPayload(userId)
  const userPhotos = await photosRepository.listPhotosForUser(userId)
  const storage = getPhotoStorage()
  const docStorage = getDocumentStorage()
  const userDocuments = await documentsRepository.listDocumentsForUser(userId)

  const files: Zippable = {}
  const exportedPhotos: any[] = []
  const exportedDocuments: any[] = []

  for (const p of userPhotos) {
    const ext = extFromMime(p.mimeType)
    const archivePath = `photos/${p.id}.${ext}`
    const thumbArchivePath = `photos/${p.id}_thumb.${ext}`

    const [mainBytes, thumbBytes] = await Promise.all([
      storage.get(p.storageKey),
      storage.get(p.thumbKey),
    ])
    if (!mainBytes) continue

    files[archivePath] = [mainBytes, { level: 0 }]
    files[thumbArchivePath] = [thumbBytes ?? mainBytes, { level: 0 }]

    exportedPhotos.push({
      id: p.id,
      entityType: p.entityType,
      entityId: p.entityId,
      archivePath,
      thumbArchivePath,
      isPrimary: p.isPrimary,
      sortOrder: p.sortOrder,
      caption: p.caption,
      mimeType: p.mimeType,
      sizeBytes: p.sizeBytes,
      width: p.width,
      height: p.height,
      createdAt: p.createdAt,
    })
  }

  for (const doc of userDocuments) {
    if (!includeSensitive && SENSITIVE_DOCUMENT_CATEGORIES.has(doc.category)) continue
    const bytes = await docStorage.get(doc.storageKey)
    if (!bytes) continue
    const ext = extFromFilename(doc.originalFilename, doc.mimeType)
    const archivePath = `documents/${doc.id}.${ext}`
    files[archivePath] = [bytes, { level: 0 }]
    exportedDocuments.push({
      id: doc.id,
      entityType: doc.entityType,
      entityId: doc.entityId,
      category: doc.category,
      title: doc.title,
      originalFilename: doc.originalFilename,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      sha256: doc.sha256,
      documentDate: doc.documentDate,
      expiresAt: doc.expiresAt,
      showInRangeWallet: doc.showInRangeWallet,
      notes: doc.notes,
      archivePath,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    })
  }

  const manifest = {
    ...payload,
    photos: exportedPhotos,
    documents: exportedDocuments,
  }
  files['backup.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }]

  const archive = zipSync(files)
  const dateStamp = new Date().toISOString().slice(0, 10)
  return new Response(new Uint8Array(archive), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="ay-armory-full-backup-${dateStamp}.zip"`,
    },
  })
})

app.get('/export/insurance', async (c) => {
  const userId = getUserId(c)
  const [weaponRows, accessoryRows, docRows, photoRows] = await Promise.all([
    db.select().from(weapons).where(eq(weapons.userId, userId)),
    db.select().from(weaponAccessories).where(eq(weaponAccessories.userId, userId)),
    documentsRepository.listDocumentsForUser(userId),
    photosRepository.listPhotosForUser(userId),
  ])

  const files: Zippable = {}
  const headers = [
    'Kind', 'Name', 'Brand', 'Type/Category', 'Caliber', 'Serial Number',
    'Purchase Date', 'Vendor', 'Purchase Price', 'FFL Name', 'FFL Transfer Fee', 'Total',
    'Order #', 'NFA Status', 'NFA Type', 'NFA Form', 'Control #', 'Notes',
  ]
  const csvLines: string[] = [headers.map(csvEscape).join(',')]

  let sumPrice = 0
  let sumFfl = 0
  let sumTotal = 0

  const addRow = (row: Record<string, unknown>) => {
    csvLines.push(headers.map((h) => csvEscape(row[h])).join(','))
  }

  for (const w of weaponRows) {
    const total = (w.purchasePriceCents ?? 0) + (w.fflTransferFeeCents ?? 0)
    if (w.purchasePriceCents != null) sumPrice += w.purchasePriceCents
    if (w.fflTransferFeeCents != null) sumFfl += w.fflTransferFeeCents
    if (w.purchasePriceCents != null || w.fflTransferFeeCents != null) sumTotal += total
    addRow({
      'Kind': 'weapon',
      'Name': w.name,
      'Brand': w.brand ?? '',
      'Type/Category': w.type,
      'Caliber': w.caliber,
      'Serial Number': w.serialNumber ?? '',
      'Purchase Date': dateOnly(w.purchasedAt),
      'Vendor': w.vendor ?? '',
      'Purchase Price': cents(w.purchasePriceCents),
      'FFL Name': w.fflName ?? '',
      'FFL Transfer Fee': cents(w.fflTransferFeeCents),
      'Total': (w.purchasePriceCents != null || w.fflTransferFeeCents != null) ? (total / 100).toFixed(2) : '',
      'Order #': w.orderNumber ?? '',
      'NFA Status': w.isNfa ? (w.nfaStatus ?? '') : '',
      'NFA Type': w.isNfa ? (w.nfaType ?? '') : '',
      'NFA Form': w.isNfa ? (w.nfaFormType ?? '') : '',
      'Control #': w.nfaControlNumber ?? '',
      'Notes': w.notes ?? '',
    })
  }

  for (const a of accessoryRows) {
    const total = (a.purchasePriceCents ?? 0) + (a.fflTransferFeeCents ?? 0)
    if (a.purchasePriceCents != null) sumPrice += a.purchasePriceCents
    if (a.fflTransferFeeCents != null) sumFfl += a.fflTransferFeeCents
    if (a.purchasePriceCents != null || a.fflTransferFeeCents != null) sumTotal += total
    addRow({
      'Kind': 'accessory',
      'Name': a.name,
      'Brand': a.brand ?? '',
      'Type/Category': a.category,
      'Caliber': '',
      'Serial Number': a.serialNumber ?? '',
      'Purchase Date': dateOnly(a.purchasedAt),
      'Vendor': a.vendor ?? '',
      'Purchase Price': cents(a.purchasePriceCents),
      'FFL Name': a.fflName ?? '',
      'FFL Transfer Fee': cents(a.fflTransferFeeCents),
      'Total': (a.purchasePriceCents != null || a.fflTransferFeeCents != null) ? (total / 100).toFixed(2) : '',
      'Order #': a.orderNumber ?? '',
      'NFA Status': a.isNfa ? (a.nfaStatus ?? '') : '',
      'NFA Type': a.isNfa ? (a.nfaType ?? '') : '',
      'NFA Form': a.isNfa ? (a.nfaFormType ?? '') : '',
      'Control #': a.nfaControlNumber ?? '',
      'Notes': a.notes ?? '',
    })
  }

  addRow({
    'Kind': 'TOTAL',
    'Name': '',
    'Brand': '',
    'Type/Category': '',
    'Caliber': '',
    'Serial Number': '',
    'Purchase Date': '',
    'Vendor': '',
    'Purchase Price': (sumPrice / 100).toFixed(2),
    'FFL Name': '',
    'FFL Transfer Fee': (sumFfl / 100).toFixed(2),
    'Total': (sumTotal / 100).toFixed(2),
    'Order #': '',
    'NFA Status': '',
    'NFA Type': '',
    'NFA Form': '',
    'Control #': '',
    'Notes': '',
  })

  files['inventory-valuation.csv'] = [strToU8(csvLines.join('\n')), { level: 6 }]

  const docStorage = getDocumentStorage()
  const usedReceiptNames = new Set<string>()
  const usedStampNames = new Set<string>()
  const sensitive = new Set(['eft_fingerprints', 'passport_photo', 'trust', 'permit'])

  for (const doc of docRows) {
    if (sensitive.has(doc.category)) continue
    const isReceipt = ['receipt', 'ffl_transfer', 'warranty'].includes(doc.category)
    const isStamp = doc.category === 'tax_stamp'
    if (!isReceipt && !isStamp) continue
    const bytes = await docStorage.get(doc.storageKey)
    if (!bytes) continue
    const dir = isStamp ? 'stamps' : 'receipts'
    const base = safeArchiveName(doc.originalFilename, `${doc.category}-${doc.id}.bin`)
    const name = uniqueName(base, isStamp ? usedStampNames : usedReceiptNames)
    files[`${dir}/${name}`] = [bytes, { level: 0 }]
  }

  const photoStorage = getPhotoStorage()
  const primaryByEntity = new Map<string, typeof photoRows[number]>()
  for (const p of photoRows) {
    if (p.entityType !== 'weapon' && p.entityType !== 'accessory') continue
    const key = `${p.entityType}:${p.entityId}`
    const cur = primaryByEntity.get(key)
    if (!cur || (p.isPrimary && !cur.isPrimary) || (p.isPrimary === cur.isPrimary && p.sortOrder < cur.sortOrder)) {
      primaryByEntity.set(key, p)
    }
  }
  for (const [, p] of primaryByEntity) {
    const bytes = await photoStorage.get(p.storageKey)
    if (!bytes) continue
    const ext = extFromMime(p.mimeType)
    files[`photos/${p.entityType}-${p.entityId}.${ext}`] = [bytes, { level: 0 }]
  }

  const archive = zipSync(files)
  const dateStamp = new Date().toISOString().slice(0, 10)
  return new Response(new Uint8Array(archive), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="ay-armory-insurance-${dateStamp}.zip"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

async function importBackupPayload(userId: number, data: any, mode: 'merge' | 'replace') {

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
  const rangesIn: any[] = Array.isArray(data.ranges) ? data.ranges : []

  if (mode === 'replace') {
    await photosRepository.deleteAllPhotosForUser(userId)
    await documentsRepository.deleteAllDocumentsForUser(userId)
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
    await db.delete(ranges).where(eq(ranges.userId, userId))
    await db.delete(weapons).where(eq(weapons.userId, userId))
    await db.delete(ammoTypes).where(eq(ammoTypes.userId, userId))
  }

  const weaponIdMap = new Map<number, number>()
  const ammoTypeIdMap = new Map<number, number>()
  const magazineIdMap = new Map<number, number>()
  const accessoryIdMap = new Map<number, number>()
  const rangeIdMap = new Map<number, number>()
  const sessionIdMap = new Map<number, number>()
  const txIdMap = new Map<number, number>()
  const scheduleIdMap = new Map<number, number>()
  const pendingWeaponTrustDocIds = new Map<number, number>()
  const pendingAccessoryTrustDocIds = new Map<number, number>()
  const pendingRangeCardPhotoDocIds = new Map<number, number>()

  const existingRanges = await db.select().from(ranges).where(eq(ranges.userId, userId))
  for (const r of rangesIn) {
    if (!r || typeof r.name !== 'string' || !r.name.trim()) continue
    const match = mode === 'merge'
      ? existingRanges.find(er => er.name.toLowerCase() === r.name.trim().toLowerCase())
      : undefined
    if (match) {
      rangeIdMap.set(r.id, match.id)
      continue
    }
    const [created] = await db.insert(ranges).values({
      userId,
      name: r.name.trim(),
      address: r.address ?? null,
      phone: r.phone ?? null,
      environment: r.environment === 'outdoor' || r.environment === 'both' ? r.environment : 'indoor',
      isHome: Boolean(r.isHome),
      ruleTags: Array.isArray(r.ruleTags) ? r.ruleTags.filter((t: unknown): t is string => typeof t === 'string') : [],
      caliberLimits: r.caliberLimits ?? null,
      bookingUrl: r.bookingUrl ?? null,
      hours: r.hours ?? null,
      notes: r.notes ?? null,
      hasMembership: Boolean(r.hasMembership),
      membershipTier: r.membershipTier ?? null,
      memberId: r.memberId ?? null,
      barcodeValue: r.barcodeValue ?? null,
      barcodeFormat: r.barcodeFormat === 'code128' || r.barcodeFormat === 'qr' ? r.barcodeFormat : 'code39',
      billingCycle: ['monthly', '6_month', 'annual', 'lifetime'].includes(r.billingCycle) ? r.billingCycle : null,
      membershipCostCents: typeof r.membershipCostCents === 'number' ? r.membershipCostCents : null,
      autoRenew: Boolean(r.autoRenew),
      renewalDate: r.renewalDate ? new Date(r.renewalDate) : null,
      waiverExpiresAt: r.waiverExpiresAt ? new Date(r.waiverExpiresAt) : null,
      perks: r.perks ?? null,
      cardPhotoDocumentId: null,
      createdAt: r.createdAt ? new Date(r.createdAt) : new Date(),
      updatedAt: r.updatedAt ? new Date(r.updatedAt) : new Date(),
    }).returning()
    rangeIdMap.set(r.id, created.id)
    if (r.cardPhotoDocumentId != null && Number.isInteger(Number(r.cardPhotoDocumentId))) {
      pendingRangeCardPhotoDocIds.set(created.id, Number(r.cardPhotoDocumentId))
    }
  }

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
      purchasedAt: w.purchasedAt ? new Date(w.purchasedAt) : null,
      vendor: w.vendor ?? null,
      purchasePriceCents: w.purchasePriceCents ?? null,
      fflName: w.fflName ?? null,
      fflTransferFeeCents: w.fflTransferFeeCents ?? null,
      orderNumber: w.orderNumber ?? null,
      isNfa: w.isNfa === true,
      nfaStatus: w.nfaStatus ?? null,
      nfaType: w.nfaType ?? null,
      nfaFormType: w.nfaFormType ?? null,
      nfaControlNumber: w.nfaControlNumber ?? null,
      nfaSubmittedAt: w.nfaSubmittedAt ? new Date(w.nfaSubmittedAt) : null,
      nfaApprovedAt: w.nfaApprovedAt ? new Date(w.nfaApprovedAt) : null,
      nfaRegistrationType: w.nfaRegistrationType ?? null,
      nfaTrustDocumentId: null,
      nfaEngravingText: w.nfaEngravingText ?? null,
      nfaBarrelLength: w.nfaBarrelLength ?? null,
      nfaOverallLength: w.nfaOverallLength ?? null,
      createdAt: w.createdAt ? new Date(w.createdAt) : new Date(),
      updatedAt: new Date(),
    }).returning()
    weaponIdMap.set(w.id, created.id)
    if (w.nfaTrustDocumentId != null) {
      const oldDocId = Number(w.nfaTrustDocumentId)
      if (Number.isInteger(oldDocId)) pendingWeaponTrustDocIds.set(created.id, oldDocId)
    }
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
      purchasedAt: a.purchasedAt ? new Date(a.purchasedAt) : null,
      vendor: a.vendor ?? null,
      purchasePriceCents: a.purchasePriceCents ?? null,
      fflName: a.fflName ?? null,
      fflTransferFeeCents: a.fflTransferFeeCents ?? null,
      orderNumber: a.orderNumber ?? null,
      isNfa: a.isNfa === true,
      nfaStatus: a.nfaStatus ?? null,
      nfaType: a.nfaType ?? null,
      nfaFormType: a.nfaFormType ?? null,
      nfaControlNumber: a.nfaControlNumber ?? null,
      nfaSubmittedAt: a.nfaSubmittedAt ? new Date(a.nfaSubmittedAt) : null,
      nfaApprovedAt: a.nfaApprovedAt ? new Date(a.nfaApprovedAt) : null,
      nfaRegistrationType: a.nfaRegistrationType ?? null,
      nfaTrustDocumentId: null,
      nfaEngravingText: a.nfaEngravingText ?? null,
      nfaBarrelLength: a.nfaBarrelLength ?? null,
      nfaOverallLength: a.nfaOverallLength ?? null,
      createdAt: a.createdAt ? new Date(a.createdAt) : new Date(),
      updatedAt: new Date(),
    }).returning()
    if (a.id != null) accessoryIdMap.set(a.id, created.id)
    if (a.nfaTrustDocumentId != null) {
      const oldDocId = Number(a.nfaTrustDocumentId)
      if (Number.isInteger(oldDocId)) pendingAccessoryTrustDocIds.set(created.id, oldDocId)
    }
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
      rangeId: s.rangeId != null ? (rangeIdMap.get(Number(s.rangeId)) ?? null) : null,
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

  return {
    imported: {
      weapons: weaponIdMap.size,
      weaponCleanings: cleaningsIn.length,
      weaponMaintenanceSchedules: importedScheduleCount,
      weaponMaintenanceLogs: importedLogCount,
      weaponMagazines: importedMagazineCount,
      weaponAccessories: importedAccessoryCount,
      ammoTypes: ammoTypeIdMap.size,
      ranges: rangeIdMap.size,
      rangeDaySessions: sessionIdMap.size,
      transactions: txIdMap.size,
    },
    maps: {
      weaponIdMap,
      accessoryIdMap,
      rangeIdMap,
      sessionIdMap,
      pendingWeaponTrustDocIds,
      pendingAccessoryTrustDocIds,
      pendingRangeCardPhotoDocIds,
    },
  }
}

app.post('/import', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const mode = body.mode === 'replace' ? 'replace' : 'merge'
  const data = body.data ?? body
  if (!data || data.version !== '1') return c.json({ error: 'Invalid backup: expected version 1' }, 400)

  const result = await importBackupPayload(userId, data, mode)
  return c.json({
    imported: result.imported,
    mode,
  })
})

app.post('/import/full', async (c) => {
  const userId = getUserId(c)
  const form = await c.req.formData()
  const fileRaw = form.get('file')
  const mode = form.get('mode') === 'replace' ? 'replace' : 'merge'

  if (!(fileRaw instanceof File)) {
    return c.json({ error: 'file (.zip) is required' }, 400)
  }

  const zipBytes = new Uint8Array(await fileRaw.arrayBuffer())
  if (zipBytes.byteLength === 0) {
    return c.json({ error: 'Zip archive cannot be empty' }, 400)
  }
  if (zipBytes.byteLength > MAX_ZIP_BYTES) {
    return c.json({ error: 'Zip archive exceeds 250 MB limit' }, 413)
  }

  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(zipBytes)
  } catch {
    return c.json({ error: 'Invalid or corrupted .zip archive' }, 400)
  }

  const entryNames = Object.keys(entries)
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    return c.json({ error: 'Zip archive contains too many entries' }, 400)
  }

  let totalUncompressed = 0
  for (const name of entryNames) {
    if (!isSafeArchivePath(name)) {
      return c.json({ error: `Invalid entry path in zip: ${name}` }, 400)
    }
    totalUncompressed += entries[name].byteLength
    if (totalUncompressed > MAX_ZIP_BYTES) {
      return c.json({ error: 'Uncompressed zip size exceeds 250 MB limit' }, 413)
    }
  }

  const manifestBytes = entries['backup.json']
  if (!manifestBytes) {
    return c.json({ error: 'Invalid full backup: missing backup.json' }, 400)
  }

  let data: any
  try {
    data = JSON.parse(strFromU8(manifestBytes))
  } catch {
    return c.json({ error: 'Invalid backup.json inside archive' }, 400)
  }

  if (!data || data.version !== '1') {
    return c.json({ error: 'Invalid backup: expected version 1' }, 400)
  }

  const result = await importBackupPayload(userId, data, mode)
  const { weaponIdMap, accessoryIdMap, rangeIdMap, sessionIdMap, pendingWeaponTrustDocIds, pendingAccessoryTrustDocIds, pendingRangeCardPhotoDocIds } = result.maps

  const photosIn: any[] = Array.isArray(data.photos) ? data.photos : []
  const storage = getPhotoStorage()
  let importedPhotoCount = 0

  for (const p of photosIn) {
    if (!isPhotoEntityType(p?.entityType)) continue
    const oldEntityId = Number(p.entityId)
    const newEntityId =
      p.entityType === 'weapon'
        ? weaponIdMap.get(oldEntityId)
        : p.entityType === 'accessory'
          ? accessoryIdMap.get(oldEntityId)
          : sessionIdMap.get(oldEntityId)
    if (!newEntityId) continue

    const archivePath = typeof p.archivePath === 'string' ? p.archivePath : ''
    const thumbArchivePath = typeof p.thumbArchivePath === 'string' ? p.thumbArchivePath : ''
    if (!archivePath || !isSafeArchivePath(archivePath)) continue

    const mainBytes = entries[archivePath]
    if (!mainBytes || mainBytes.byteLength === 0) continue
    const thumbBytes = (thumbArchivePath && isSafeArchivePath(thumbArchivePath) && entries[thumbArchivePath]) || mainBytes

    const mimeType = typeof p.mimeType === 'string' && p.mimeType.startsWith('image/') ? p.mimeType : 'image/webp'
    const ext = extFromMime(mimeType)
    const { storageKey, thumbKey } = generatePhotoKeys(userId, ext)

    await storage.put(storageKey, mainBytes, mimeType)
    await storage.put(thumbKey, thumbBytes, mimeType)

    // In merge mode, avoid clobbering an existing primary photo on a matched entity
    let wantPrimary = Boolean(p.isPrimary)
    if (mode === 'merge' && wantPrimary) {
      const existingPhotos = await photosRepository.listPhotos(userId, p.entityType, newEntityId)
      if (existingPhotos.some((ep) => ep.isPrimary)) {
        wantPrimary = false
      }
    }

    await photosRepository.createPhoto({
      userId,
      entityType: p.entityType,
      entityId: newEntityId,
      storageKey,
      thumbKey,
      isPrimary: wantPrimary,
      sortOrder: Number.isFinite(Number(p.sortOrder)) ? Math.floor(Number(p.sortOrder)) : 0,
      caption: typeof p.caption === 'string' && p.caption.trim() ? p.caption.trim() : null,
      mimeType,
      sizeBytes: mainBytes.byteLength,
      width: Number.isInteger(Number(p.width)) && Number(p.width) > 0 ? Number(p.width) : null,
      height: Number.isInteger(Number(p.height)) && Number(p.height) > 0 ? Number(p.height) : null,
      createdAt: p.createdAt ? new Date(p.createdAt) : new Date(),
    })
    importedPhotoCount++
  }

  const documentsIn: any[] = Array.isArray(data.documents) ? data.documents : []
  const docStorage = getDocumentStorage()
  const docIdMap = new Map<number, number>()
  let importedDocumentCount = 0

  for (const d of documentsIn) {
    if (!isDocumentEntityType(d?.entityType)) continue
    const oldEntityId = Number(d.entityId)
    const newEntityId =
      d.entityType === 'user'
        ? userId
        : d.entityType === 'weapon'
          ? weaponIdMap.get(oldEntityId)
          : d.entityType === 'range'
            ? rangeIdMap.get(oldEntityId)
            : accessoryIdMap.get(oldEntityId)
    if (!newEntityId) continue

    const archivePath = typeof d.archivePath === 'string' ? d.archivePath : ''
    if (!archivePath || !isSafeArchivePath(archivePath) || !archivePath.startsWith('documents/')) continue
    const bytes = entries[archivePath]
    if (!bytes || bytes.byteLength === 0) continue

    const ext = extFromFilename(d.originalFilename, d.mimeType)
    const storageKey = generateDocumentKey(userId, ext)
    const mimeType = typeof d.mimeType === 'string' && d.mimeType ? d.mimeType : 'application/octet-stream'
    await docStorage.put(storageKey, bytes, mimeType)

    const category = isDocumentCategory(d.category) ? d.category : 'other'
    const safeShowInRangeWallet =
      category === 'eft_fingerprints' || category === 'passport_photo' || mimeType === 'application/octet-stream'
        ? false
        : Boolean(d.showInRangeWallet)

    const created = await documentsRepository.createDocument({
      userId,
      entityType: d.entityType,
      entityId: newEntityId,
      category,
      title: typeof d.title === 'string' && d.title.trim() ? d.title : (typeof d.originalFilename === 'string' ? d.originalFilename : 'Document'),
      originalFilename: typeof d.originalFilename === 'string' && d.originalFilename ? d.originalFilename : `document.${ext}`,
      storageKey,
      mimeType,
      sizeBytes: bytes.byteLength,
      sha256: typeof d.sha256 === 'string' ? d.sha256 : '',
      documentDate: d.documentDate ? new Date(d.documentDate) : null,
      expiresAt: d.expiresAt ? new Date(d.expiresAt) : null,
      showInRangeWallet: safeShowInRangeWallet,
      notes: typeof d.notes === 'string' ? d.notes : (d.notes ?? null),
    })

    const oldDocId = Number(d.id)
    if (Number.isInteger(oldDocId)) docIdMap.set(oldDocId, created.id)
    importedDocumentCount++
  }

  for (const [newWeaponId, oldDocId] of pendingWeaponTrustDocIds.entries()) {
    const newDocId = docIdMap.get(oldDocId)
    if (!newDocId) continue
    await db.update(weapons).set({ nfaTrustDocumentId: newDocId, updatedAt: new Date() }).where(eq(weapons.id, newWeaponId))
  }
  for (const [newAccessoryId, oldDocId] of pendingAccessoryTrustDocIds.entries()) {
    const newDocId = docIdMap.get(oldDocId)
    if (!newDocId) continue
    await db.update(weaponAccessories).set({ nfaTrustDocumentId: newDocId, updatedAt: new Date() }).where(eq(weaponAccessories.id, newAccessoryId))
  }
  for (const [newRangeId, oldDocId] of pendingRangeCardPhotoDocIds.entries()) {
    const newDocId = docIdMap.get(oldDocId)
    if (!newDocId) continue
    await db.update(ranges).set({ cardPhotoDocumentId: newDocId, updatedAt: new Date() }).where(eq(ranges.id, newRangeId))
  }

  return c.json({
    imported: {
      ...result.imported,
      photos: importedPhotoCount,
      documents: importedDocumentCount,
    },
    mode,
  })
})

export default app
