import { useState, useEffect, useCallback, useMemo, useRef, createContext, useContext } from 'react'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar } from 'recharts'
import { OnboardingHomeCard, OnboardingWizard, isOnboardingDismissed, dismissOnboarding, type OnboardingStep } from './components/OnboardingWizard'
import { AppsHub } from './components/AppsHub'
import { AccountMenu } from './components/AccountMenu'
import { DocumentsVaultPage } from './components/DocumentsVaultPage'
import { RangesHubPage } from './components/RangesHubPage'
import { RangePassScanSheet } from './components/RangePassScanSheet'
import {
  listRanges,
  checkAmmoAgainstRangeRules,
  rangeRuleLabel,
  rangeRuleTone,
  rangeEnvironmentLabel,
  effectiveBarcodeValue,
  type SavedRange,
} from './lib/rangesApi'
import { AuthImage, evictPhotoCache } from './components/AuthImage'
import { PhotoGallery, fetchPrimaryPhotos, uploadCompressedPhoto, type PhotoItem, type PrimaryPhotoMap } from './components/PhotoGallery'
import { DocumentSection, DocumentViewerModal } from './components/DocumentSection'
import { fetchAllDocuments, fetchEntityDocuments, type DocumentItem } from './lib/documentsApi'
import { clearDocumentOfflineCache, getCachedDocumentIds, isCacheableForRange, precacheRangeDocuments } from './lib/documentOfflineCache'
import { RangeDayPaperworkSheet, type RangeDocNfaItem } from './components/RangeDayPaperworkSheet'
import { formatBaselineCaption, formatTargetStringCaption, getNextBaselineTargetNumber, parseTargetCaption } from './lib/targetGrouping'

type ConfirmOptions = {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn | null>(null)

function useConfirm(): ConfirmFn {
  const fn = useContext(ConfirmContext)
  if (!fn) throw new Error('useConfirm must be used within ConfirmProvider')
  return fn
}

function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<{ options: ConfirmOptions; resolve: (value: boolean) => void } | null>(null)

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      setPending({ options, resolve })
    })
  }, [])

  const finish = useCallback((value: boolean) => {
    setPending(curr => {
      if (curr) curr.resolve(value)
      return null
    })
  }, [])

  useEffect(() => {
    if (!pending) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pending, finish])

  const destructive = pending?.options.destructive ?? true

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 anim-backdrop"
          onClick={() => finish(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-700 shadow-xl max-w-sm w-full p-5 anim-dialog"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {pending.options.title}
            </h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2">
              {pending.options.message}
            </p>
            <div className="flex justify-end gap-2 mt-5">
              <button
                type="button"
                onClick={() => finish(false)}
                className="px-3.5 py-2 text-xs font-medium border border-neutral-300 dark:border-neutral-600 rounded-lg hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                {pending.options.cancelLabel ?? 'Cancel'}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => finish(true)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer ${destructive ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-black dark:bg-white text-white dark:text-black hover:opacity-80'}`}
              >
                {pending.options.confirmLabel ?? 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  )
}

const TOKEN_KEY = 'ay-armory-token'
const API_BASE = ''

// ── Last-backup tracker ─────────────────────────────────────────────────
// Backups are client-side downloads, so the app records the last
// export/import in localStorage for the Home widget to show.
const BACKUP_KEY = 'ay-armory-last-backup'
const BACKUP_EVENT = 'ay-armory-backup'

type BackupRecord = { at: string; kind: 'export' | 'import'; summary: string }

function getLastBackup(): BackupRecord | null {
  try {
    const raw = localStorage.getItem(BACKUP_KEY)
    if (!raw) return null
    const d = JSON.parse(raw)
    if (!d?.at) return null
    return d as BackupRecord
  } catch { return null }
}

function recordBackup(kind: 'export' | 'import', summary: string) {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify({ at: new Date().toISOString(), kind, summary }))
  } catch { /* private mode */ }
  window.dispatchEvent(new Event(BACKUP_EVENT))
}

// ── Live Range Day preferences ──────────────────────────────────────────
const SHOT_COOLDOWN_KEY = 'ay-armory-shot-cooldown-ms'
const DEFAULT_SHOT_COOLDOWN_MS = 2000
const SHOT_COOLDOWN_OPTIONS = [
  { ms: 0, label: 'Instant' },
  { ms: 1000, label: '1s' },
  { ms: 1500, label: '1.5s' },
  { ms: 2000, label: '2s' },
  { ms: 3000, label: '3s' },
  { ms: 4000, label: '4s' },
] as const

function getShotCooldownMs(): number {
  try {
    const raw = localStorage.getItem(SHOT_COOLDOWN_KEY)
    if (raw == null) return DEFAULT_SHOT_COOLDOWN_MS
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 0 || n > 10000) return DEFAULT_SHOT_COOLDOWN_MS
    return Math.round(n)
  } catch {
    return DEFAULT_SHOT_COOLDOWN_MS
  }
}

function saveShotCooldownMs(ms: number) {
  const clamped = Math.max(0, Math.min(10000, Math.round(ms)))
  try {
    localStorage.setItem(SHOT_COOLDOWN_KEY, String(clamped))
  } catch { /* private mode */ }
}

// ── Types ─────────────────────────────────────────────────────────────────

type User = { id: number; email: string; firstName?: string | null }

type AmmoType = {
  id: number; userId: number; name: string; caliber: string
  grain: number | null; brand: string | null; description: string | null
}

type InventoryItem = AmmoType & { balance: number }

type CaliberGroup = {
  caliber: string
  totalBalance: number
  items: InventoryItem[]
}

type Transaction = {
  id: number; type: string; note: string | null
  occurredAt: string; price: number | null; vendor: string | null
  rangeDaySessionId?: number | null
  entries?: { id: number; ammoTypeId: number; quantity: number; location: string; isBalancing: boolean }[]
}

type BagItem = { ammoTypeId: number; taken: number; acquired: number; inBag: number }

type RangeDayString = {
  id: number; sessionId: number; transactionId: number
  weaponId: number; ammoTypeId: number; rounds: number
  occurredAt: string; note: string | null
}

type GunLoaded = { weaponId: number; ammoTypeId: number; rounds: number; loadedAt?: string | null }

type RangeDayGearPlan = {
  magazines: {
    weaponId: number
    magazineId: number
    label: string
    quantity: number
    packed: boolean
  }[]
  accessories: {
    weaponId: number | null
    accessoryId: number
    name: string
    category: string
    mounted: boolean
    packed: boolean
  }[]
  essentials: {
    id: string
    label: string
    packed: boolean
  }[]
  packedWeaponIds?: number[]
  packedAmmoIds?: number[]
}

const DEFAULT_RANGE_ESSENTIALS: { id: string; label: string }[] = [
  { id: 'eyes', label: 'Eye protection' },
  { id: 'ears', label: 'Ear protection' },
  { id: 'targets', label: 'Targets' },
  { id: 'tape', label: 'Staple gun / tape' },
  { id: 'chamber-flags', label: 'Chamber flags' },
  { id: 'batteries', label: 'Spare batteries' },
  { id: 'lube-tools', label: 'Lube / tools' },
]

function computePackingProgress(detail: {
  weapons?: { id: number }[]
  bag?: { ammoTypeId: number }[]
  rangeGear?: RangeDayGearPlan | null
}): { packed: number; total: number } {
  const weapons = detail.weapons ?? []
  const bag = detail.bag ?? []
  const gear = detail.rangeGear
  const packedWeaponSet = new Set(gear?.packedWeaponIds ?? [])
  const packedAmmoSet = new Set(gear?.packedAmmoIds ?? [])
  const mags = (gear?.magazines ?? []).filter(m => m.quantity > 0)
  const rotationGear = (gear?.accessories ?? []).filter(a => !a.mounted)
  const essentials = gear?.essentials ?? []

  const total = weapons.length + mags.length + rotationGear.length + bag.length + essentials.length
  const packed =
    weapons.filter(w => packedWeaponSet.has(w.id)).length +
    mags.filter(m => m.packed).length +
    rotationGear.filter(a => a.packed).length +
    bag.filter(b => packedAmmoSet.has(b.ammoTypeId)).length +
    essentials.filter(e => e.packed).length

  return { packed, total }
}

type RangeDaySession = {
  id: number; rangeId?: number | null; note: string | null; startedAt: string | null; endedAt: string | null
  status?: 'staged' | 'active' | 'ended'
  bag?: BagItem[]; weapons?: Weapon[]; strings?: RangeDayString[]; gunLoaded?: GunLoaded[]
  rangeGear?: RangeDayGearPlan | null
}

type NfaStatus = 'pending' | 'approved'
type NfaType = 'sbr' | 'suppressor' | 'sbs' | 'aow' | 'dd' | 'mg'
type NfaFormType = 'form_1' | 'form_4' | 'form_5'
type NfaRegistrationType = 'individual' | 'trust'

type Weapon = {
  id: number; userId: number; name: string; brand: string | null; caliber: string
  type: string; serialNumber: string | null; notes: string | null
  cleaningIntervalRounds: number | null; cleaningIntervalDays: number | null
  initialRounds: number
  // Purchase / FFL
  purchasedAt: string | null
  vendor: string | null
  purchasePriceCents: number | null
  fflName: string | null
  fflTransferFeeCents: number | null
  orderNumber: string | null
  // NFA
  isNfa: boolean
  nfaStatus: NfaStatus | null
  nfaType: NfaType | null
  nfaFormType: NfaFormType | null
  nfaControlNumber: string | null
  nfaSubmittedAt: string | null
  nfaApprovedAt: string | null
  nfaRegistrationType: NfaRegistrationType | null
  nfaTrustDocumentId: number | null
  nfaEngravingText: string | null
  nfaBarrelLength: string | null
  nfaOverallLength: string | null
  createdAt: string; updatedAt: string
}
type WeaponMaintenanceSchedule = {
  id: number; weaponId: number; userId: number
  name: string; afterFiring: boolean
  intervalRounds: number | null; intervalDays: number | null
  instructions: string | null
  baselineRounds: number | null
  baselineAt: string | null
  supersedesScheduleIds: number[]
  sortOrder: number
  createdAt: string; updatedAt: string
}
type WeaponMaintenanceLog = {
  id: number; weaponId: number; userId: number
  scheduleId: number | null; title: string
  satisfiedScheduleIds: number[]
  performedAt: string; roundCountAtMaintenance: number
  note: string | null; legacyCleaningId: number | null
  createdAt: string
}
type WeaponMaintenanceData = {
  schedules: WeaponMaintenanceSchedule[]
  logs: WeaponMaintenanceLog[]
}
type WeaponMaintenanceSummary = Record<number, WeaponMaintenanceData>

type AccessoryCategory = 'optic' | 'holster' | 'light' | 'sling' | 'suppressor' | 'part' | 'other'

type WeaponMagazine = {
  id: number
  weaponId: number
  userId: number
  quantity: number
  capacity: number | null
  brand: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

type WeaponAccessory = {
  id: number
  userId: number
  weaponId: number | null
  mounted: boolean
  category: AccessoryCategory
  name: string
  brand: string | null
  serialNumber: string | null
  batteryType: string | null
  notes: string | null
  // Purchase / FFL
  purchasedAt: string | null
  vendor: string | null
  purchasePriceCents: number | null
  fflName: string | null
  fflTransferFeeCents: number | null
  orderNumber: string | null
  // NFA
  isNfa: boolean
  nfaStatus: NfaStatus | null
  nfaType: NfaType | null
  nfaFormType: NfaFormType | null
  nfaControlNumber: string | null
  nfaSubmittedAt: string | null
  nfaApprovedAt: string | null
  nfaRegistrationType: NfaRegistrationType | null
  nfaTrustDocumentId: number | null
  nfaEngravingText: string | null
  nfaBarrelLength: string | null
  nfaOverallLength: string | null
  createdAt: string
  updatedAt: string
}

type WeaponGearSummary = {
  magazinesByWeaponId: Record<number, WeaponMagazine[]>
  accessoriesByWeaponId: Record<number, WeaponAccessory[]>
  unassignedAccessories: WeaponAccessory[]
}

const ACCESSORY_CATEGORY_META: Record<AccessoryCategory, { label: string; badge: string; chipClass: string }> = {
  optic: { label: 'Optic', badge: 'OPTIC', chipClass: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300' },
  holster: { label: 'Holster', badge: 'HOLSTER', chipClass: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
  light: { label: 'Light', badge: 'LIGHT', chipClass: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300' },
  sling: { label: 'Sling', badge: 'SLING', chipClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' },
  suppressor: { label: 'Suppressor', badge: 'SUPPRESSOR', chipClass: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300' },
  part: { label: 'Part', badge: 'PART', chipClass: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200' },
  other: { label: 'Other', badge: 'OTHER', chipClass: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300' },
}

const ACCESSORY_CATEGORY_LIST: AccessoryCategory[] = ['optic', 'holster', 'light', 'sling', 'suppressor', 'part', 'other']

function getAccessoryCategoryMeta(category: string) {
  return ACCESSORY_CATEGORY_META[category as AccessoryCategory] ?? ACCESSORY_CATEGORY_META.other
}

type ViewMode = 'card' | 'list'

const FILTER_SELECT_CLASS = 'px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] cursor-pointer'

function usePersistedView(storageKey: string, fallback: ViewMode = 'card'): [ViewMode, (view: ViewMode) => void] {
  const [view, setViewState] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      return saved === 'list' || saved === 'card' ? saved : fallback
    } catch { return fallback }
  })
  const setView = useCallback((next: ViewMode) => {
    setViewState(next)
    try { localStorage.setItem(storageKey, next) } catch { /* private mode */ }
  }, [storageKey])
  return [view, setView]
}

function SearchIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

function GridViewIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  )
}

function ListViewIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  )
}

function ViewToggle({ value, onChange }: { value: ViewMode; onChange: (view: ViewMode) => void }) {
  const options: { value: ViewMode; label: string }[] = [
    { value: 'card', label: 'Cards' },
    { value: 'list', label: 'List' },
  ]
  return (
    <div className="inline-flex shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--well)] p-0.5 gap-0.5" role="group" aria-label="View mode">
      {options.map(option => {
        const active = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] rounded-full cursor-pointer transition-colors ${active ? 'bg-[var(--card)] text-[var(--fg)]' : 'text-[var(--muted)] hover:text-[var(--fg)]'}`}
          >
            {option.value === 'card' ? <GridViewIcon className="w-3 h-3" /> : <ListViewIcon className="w-3 h-3" />}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

function formatMagazineLabel(m: WeaponMagazine): string {
  const parts: string[] = []
  if (m.capacity != null) parts.push(`${m.capacity}rd`)
  if (m.brand) parts.push(m.brand)
  if (parts.length === 0) parts.push('Mag')
  return `${m.quantity}× ${parts.join(' ')}`
}

type ScheduleEval = {
  schedule: WeaponMaintenanceSchedule
  latestLog: WeaponMaintenanceLog | null
  roundsSince: number
  daysSince: number
  dueAfterFiring: boolean
  dueRounds: number | null
  dueDays: number | null
  overdueRounds: boolean
  overdueDays: boolean
  isDue: boolean
  pctRounds: number
  pctDays: number
  statusLabel: string
}

function evalScheduleStatus(
  schedule: WeaponMaintenanceSchedule,
  weaponCreatedAt: string,
  totalRounds: number,
  logs: WeaponMaintenanceLog[],
): ScheduleEval {
  let latestLog: WeaponMaintenanceLog | null = null
  for (const log of logs) {
    const sat = Array.isArray(log.satisfiedScheduleIds) && log.satisfiedScheduleIds.includes(schedule.id)
    if (!sat && log.scheduleId !== schedule.id) continue
    if (!latestLog) { latestLog = log; continue }
    const tCurr = new Date(log.performedAt).getTime()
    const tBest = new Date(latestLog.performedAt).getTime()
    if (tCurr > tBest || (tCurr === tBest && log.id > latestLog.id)) latestLog = log
  }
  const baselineRounds = latestLog?.roundCountAtMaintenance ?? schedule.baselineRounds ?? 0
  const baselineDate = latestLog
    ? new Date(latestLog.performedAt)
    : schedule.baselineAt
      ? new Date(schedule.baselineAt)
      : new Date(weaponCreatedAt)
  const roundsSince = Math.max(0, totalRounds - baselineRounds)
  const daysSince = Math.max(0, Math.floor((Date.now() - baselineDate.getTime()) / 86400000))
  const dueAfterFiring = schedule.afterFiring && roundsSince >= 1
  const dueRounds = schedule.intervalRounds != null ? schedule.intervalRounds - roundsSince : null
  const dueDays = schedule.intervalDays != null ? schedule.intervalDays - daysSince : null
  const overdueRounds = dueRounds != null && dueRounds <= 0
  const overdueDays = dueDays != null && dueDays <= 0
  const isDue = dueAfterFiring || overdueRounds || overdueDays
  const pctRounds = schedule.intervalRounds ? Math.min(100, Math.max(0, (roundsSince / schedule.intervalRounds) * 100)) : 0
  const pctDays = schedule.intervalDays ? Math.min(100, Math.max(0, (daysSince / schedule.intervalDays) * 100)) : 0

  let statusLabel = 'OK'
  if (overdueRounds || overdueDays) {
    const parts: string[] = []
    if (overdueRounds && dueRounds != null) parts.push(`${Math.abs(dueRounds).toLocaleString()} rds`)
    if (overdueDays && dueDays != null) parts.push(`${Math.abs(dueDays)}d`)
    statusLabel = `Overdue by ${parts.join(' · ')}`
  } else if (dueAfterFiring) {
    statusLabel = `Due · fired ${roundsSince.toLocaleString()} rds`
  } else if (dueRounds != null || dueDays != null) {
    const parts: string[] = []
    if (dueRounds != null) parts.push(`${dueRounds.toLocaleString()} rds`)
    if (dueDays != null) parts.push(`${dueDays}d`)
    statusLabel = `Due in ${parts.join(' · ')}`
  } else if (schedule.afterFiring) {
    statusLabel = 'Clean · after firing'
  } else {
    statusLabel = 'As needed'
  }

  return {
    schedule,
    latestLog,
    roundsSince,
    daysSince,
    dueAfterFiring,
    dueRounds,
    dueDays,
    overdueRounds,
    overdueDays,
    isDue,
    pctRounds,
    pctDays,
    statusLabel,
  }
}

function evalWeaponSchedules(
  weapon: Weapon,
  totalRounds: number,
  data?: WeaponMaintenanceData,
): ScheduleEval[] {
  const schedules = data?.schedules ?? []
  const logs = data?.logs ?? []
  return schedules
    .map(s => evalScheduleStatus(s, weapon.createdAt, totalRounds, logs))
    .sort((a, b) => {
      const aUrg = (a.overdueRounds || a.overdueDays) ? 2 : a.isDue ? 1 : 0
      const bUrg = (b.overdueRounds || b.overdueDays) ? 2 : b.isDue ? 1 : 0
      if (aUrg !== bUrg) return bUrg - aUrg
      if (a.schedule.sortOrder !== b.schedule.sortOrder) return a.schedule.sortOrder - b.schedule.sortOrder
      return a.schedule.id - b.schedule.id
    })
}

function countWeaponsMaintenanceDue(
  weapons: Weapon[],
  totals: Record<number, number>,
  maintenance: WeaponMaintenanceSummary,
): number {
  let count = 0
  for (const w of weapons) {
    const evals = evalWeaponSchedules(w, totals[w.id] ?? 0, maintenance[w.id])
    if (evals.some(e => e.isDue)) count++
  }
  return count
}

function formatMoneyCents(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return ''
  return (cents / 100).toLocaleString(undefined, { style: 'currency', currency: 'USD' })
}

function dollarsToCents(input: string): number | null {
  const raw = input.trim().replace(/[$,]/g, '')
  if (!raw) return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

function centsToDollarsInput(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return ''
  return (cents / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return ''
  if (/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.slice(0, 10)
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function nfaTypeLabel(v: string | null | undefined): string {
  const map: Record<string, string> = { sbr: 'SBR', suppressor: 'Suppressor', sbs: 'SBS', aow: 'AOW', dd: 'DD', mg: 'MG' }
  return v ? (map[v] ?? v.toUpperCase()) : 'NFA'
}

function nfaFormLabel(v: string | null | undefined): string {
  const map: Record<string, string> = { form_1: 'Form 1', form_4: 'Form 4', form_5: 'Form 5' }
  return v ? (map[v] ?? v) : 'Form'
}

function nfaWaitingDays(submittedAt: string | null | undefined): number | null {
  if (!submittedAt) return null
  const t = new Date(submittedAt).getTime()
  if (Number.isNaN(t)) return null
  return Math.max(0, Math.floor((Date.now() - t) / 86400000))
}

function formatMaintenanceChip(title: string): string {
  const trimmed = title.trim()
  if (!trimmed) return 'MAINTENANCE'
  const lower = trimmed.toLowerCase()
  if (lower === 'magazine maintenance') return 'MAG MAINT'
  return trimmed.toUpperCase()
}

function expandSupersedesClient(selectedIds: number[], schedules: WeaponMaintenanceSchedule[]): number[] {
  const byId = new Map(schedules.map(s => [s.id, Array.isArray(s.supersedesScheduleIds) ? s.supersedesScheduleIds : []]))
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
    for (const next of byId.get(curr) ?? []) {
      if (byId.has(next) && !visited.has(next)) {
        visited.add(next)
        queue.push(next)
      }
    }
  }
  return Array.from(visited)
}

// ── API helper ────────────────────────────────────────────────────────────

function apiFetch(path: string, options?: RequestInit) {
  const token = localStorage.getItem(TOKEN_KEY)
  return fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers as Record<string, string> ?? {}),
    },
  })
}

// ── Colour helpers ────────────────────────────────────────────────────────

function balanceColor(n: number): string {
  if (n <= 0) return 'text-red-600'
  if (n < 100) return 'text-yellow-600'
  return 'text-green-700'
}

function badgeColor(type: string): string {
  switch (type) {
    case 'acquisition': return 'bg-green-100 text-green-800'
    case 'expenditure': return 'bg-red-100 text-red-800'
    case 'adjustment': return 'bg-yellow-100 text-yellow-800'
    case 'transfer': return 'bg-blue-100 text-blue-800'
    case 'range_day_start': return 'bg-purple-100 text-purple-800'
    case 'range_day_end': return 'bg-indigo-100 text-indigo-800'
    case 'range_day_load': return 'bg-blue-100 text-blue-800'
    case 'range_day_shot': return 'bg-red-100 text-red-800'
    case 'range_day_return': return 'bg-amber-100 text-amber-800'
    default: return 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
  }
}

function txLabel(type: string): string {
  switch (type) {
    case 'acquisition': return 'Acquired'
    case 'expenditure': return 'Expended'
    case 'adjustment': return 'Adjusted'
    case 'transfer': return 'Transfer'
    case 'range_day_start': return 'Range Start'
    case 'range_day_end': return 'Range End'
    case 'range_day_load': return 'Loaded'
    case 'range_day_shot': return 'Shot'
    case 'range_day_return': return 'Returned'
    default: return type
  }
}

// Mechanical range-day transactions (bag/gun shuffling with no informational
// value on their own). Hidden from flat history lists; sessions surface them
// through the depletion ledger instead.
const MECHANICAL_TX_TYPES = new Set(['range_day_start', 'range_day_load', 'range_day_return'])

// Shared history grouping: range-day transactions collapse into session
// blocks, newest first; standalone transactions stay flat and interleave
// chronologically. Every block classifies as adding (in), depleting (out),
// or neutral (flat) by its net.
type HistoryRow = { tx: TxWithEntries; net: number; runningBalance: number }
type HistoryBlock =
  | { kind: 'single'; tx: TxWithEntries; net: number; runningBalance: number; newestAt: number }
  | { kind: 'session'; sessionId: number; txs: HistoryRow[]; net: number; newestAt: number }

type NetClass = 'in' | 'out' | 'flat'
function classifyNet(net: number): NetClass { return net > 0 ? 'in' : net < 0 ? 'out' : 'flat' }

function useHistoryBlocks(rows: HistoryRow[]): HistoryBlock[] {
  return useMemo<HistoryBlock[]>(() => {
    const sessionMap = new Map<number, HistoryRow[]>()
    const singles: HistoryBlock[] = []
    for (const r of rows) {
      const sid = r.tx.rangeDaySessionId
      if (sid != null) {
        if (!sessionMap.has(sid)) sessionMap.set(sid, [])
        sessionMap.get(sid)!.push(r)
      } else {
        singles.push({ kind: 'single', ...r, newestAt: new Date(r.tx.occurredAt).getTime() })
      }
    }
    const sessions: HistoryBlock[] = [...sessionMap.entries()].map(([sessionId, txs]) => ({
      kind: 'session' as const,
      sessionId,
      txs,
      net: txs.reduce((s, r) => s + r.net, 0),
      newestAt: Math.max(...txs.map(r => new Date(r.tx.occurredAt).getTime())),
    }))
    return [...sessions, ...singles].sort((a, b) => b.newestAt - a.newestAt)
  }, [rows])
}

function HistoryFilter({ value, counts, onChange }: {
  value: NetClass | 'all'
  counts: Record<NetClass | 'all', number>
  onChange: (v: NetClass | 'all') => void
}) {
  const opts: { v: NetClass | 'all'; label: string }[] = [
    { v: 'all', label: `All · ${counts.all}` },
    { v: 'in', label: `+ Adding · ${counts.in}` },
    { v: 'out', label: `− Depleting · ${counts.out}` },
    { v: 'flat', label: `= Neutral · ${counts.flat}` },
  ]
  return (
    <div className="flex gap-1.5 mb-3 flex-wrap">
      {opts.map(o => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)}
          className={`px-2.5 py-1 rounded-full text-xs border cursor-pointer transition-colors ${value === o.v ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white' : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-700 hover:border-neutral-400'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ── Shared history UI ───────────────────────────────────────────────────────
// One row language for every timeline in the app: date · chip · title ·
// subtitle · right-aligned amount, with an optional expandable body.

function TxChip({ type, label }: { type: string; label?: string }) {
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${badgeColor(type)}`}>
      {label ?? txLabel(type)}
    </span>
  )
}

function BurndownTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  const rows = payload.filter((p: any) => p.value != null)
  if (rows.length === 0) return null
  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 shadow-md text-xs min-w-[160px]">
      <p className="text-neutral-400 dark:text-neutral-500 mb-1">{label}</p>
      {rows.map((p: any) => (
        <div key={String(p.dataKey)} className="flex items-center gap-2 py-0.5">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: p.color ?? p.stroke }} />
          <span className="text-neutral-600 dark:text-neutral-400 truncate max-w-[140px]">{p.name}</span>
          <span className="ml-auto pl-3 font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{Number(p.value).toLocaleString()}</span>
        </div>
      ))}
    </div>
  )
}

function GunTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  const rows = payload.filter((p: any) => p.value > 0)
  if (rows.length === 0) return null
  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 py-2 text-xs shadow-lg">
      <p className="text-neutral-400 dark:text-neutral-500 mb-1">Wk of {label}</p>
      {rows.map((p: any) => (
        <div key={String(p.dataKey)} className="flex items-center gap-2 py-0.5">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: p.color ?? p.fill }} />
          <span className="text-neutral-600 dark:text-neutral-400 truncate max-w-[140px]">{p.name}</span>
          <span className="ml-auto pl-3 font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{Number(p.value).toLocaleString()}</span>
        </div>
      ))}
    </div>
  )
}

function ActivityTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  const rounds = Number(payload[0]?.value ?? 0)
  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 shadow-md text-xs">
      <p className="text-neutral-400 dark:text-neutral-500 mb-1">Wk of {label}</p>
      <div className="flex items-center gap-2 py-0.5">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: 'var(--chart-1)' }} />
        <span className="text-neutral-600 dark:text-neutral-400">Rounds</span>
        <span className="ml-auto pl-3 font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{rounds.toLocaleString()}</span>
      </div>
    </div>
  )
}


function HistoryRow({ date, chip, title, subtitle, right, expanded, onToggle, children }: {
  date: string
  chip: React.ReactNode
  title: React.ReactNode
  subtitle?: React.ReactNode
  right?: React.ReactNode
  expanded?: boolean
  onToggle?: () => void
  children?: React.ReactNode
}) {
  const body = (
    <>
      <div className="flex items-center gap-2 text-sm">
        <span className="text-neutral-400 dark:text-neutral-500 shrink-0">{date}</span>
        {chip}
        <span className="ml-auto font-semibold tabular-nums text-right">{right}</span>
        {onToggle && <span className={`text-xs text-neutral-400 dark:text-neutral-500 shrink-0 acc-chev${expanded ? ' open' : ''}`} aria-hidden="true">▾</span>}
      </div>
      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
        <span className="font-medium text-neutral-700 dark:text-neutral-300">{title}</span>
        {subtitle ? <span> · {subtitle}</span> : null}
      </p>
      {onToggle && children != null && (
        <div className={`acc-panel${expanded ? ' open' : ''}`}>
          <div className="acc-panel-inner">
            <div className="mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">{children}</div>
          </div>
        </div>
      )}
    </>
  )
  if (!onToggle) {
    return <div className="px-4 py-3">{body}</div>
  }
  return (
    <button type="button" onClick={onToggle}
      className="w-full text-left px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer transition-colors">
      {body}
      <span className="sr-only">{expanded ? 'Collapse' : 'Expand'}</span>
    </button>
  )
}

// ── Caliber data ──────────────────────────────────────────────────────────

const STANDARD_CALIBERS: { group: string; calibers: string[] }[] = [
  {
    group: 'Handgun',
    calibers: [
      '9mm', '.380 ACP', '.40 S&W', '.45 ACP',
      '.357 Magnum', '.357 SIG', '.38 Special',
      '10mm Auto', '.44 Magnum', '.22 LR',
    ],
  },
  {
    group: 'Rifle',
    calibers: [
      '5.56x45mm NATO', '.223 Remington', '.308 Winchester',
      '7.62x39mm', '6.5 Creedmoor', '.30-06 Springfield',
      '.300 Win Mag', '.300 Blackout', '.243 Winchester',
      '.270 Winchester', '7mm Rem Mag', '.338 Lapua Mag',
    ],
  },
  {
    group: 'Shotgun',
    calibers: ['12 Gauge', '20 Gauge', '.410 Bore'],
  },
]

const CUSTOM_CALIBERS_KEY = 'ay-armory-custom-calibers'

function getCustomCalibers(): string[] {
  try { return JSON.parse(localStorage.getItem(CUSTOM_CALIBERS_KEY) ?? '[]') }
  catch { return [] }
}

function saveCustomCalibers(list: string[]) {
  localStorage.setItem(CUSTOM_CALIBERS_KEY, JSON.stringify(list))
}

const ADD_CUSTOM_SENTINEL = '__add_custom__'

// ── CaliberSelect ─────────────────────────────────────────────────────────

function CaliberSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [customCalibers, setCustomCalibers] = useState<string[]>(getCustomCalibers)
  const [addingCustom, setAddingCustom] = useState(false)
  const [customInput, setCustomInput] = useState('')

  const allStandard = STANDARD_CALIBERS.flatMap(g => g.calibers)

  // If an existing ammo type has a caliber not in any list, surface it as custom.
  useEffect(() => {
    if (value && !allStandard.includes(value) && !customCalibers.includes(value)) {
      const updated = [...customCalibers, value]
      setCustomCalibers(updated)
      saveCustomCalibers(updated)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const handleSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === ADD_CUSTOM_SENTINEL) {
      setAddingCustom(true)
      setCustomInput('')
    } else {
      onChange(e.target.value)
    }
  }

  const commitCustom = () => {
    const trimmed = customInput.trim()
    if (!trimmed) { setAddingCustom(false); return }
    if (!allStandard.includes(trimmed) && !customCalibers.includes(trimmed)) {
      const updated = [...customCalibers, trimmed]
      setCustomCalibers(updated)
      saveCustomCalibers(updated)
    }
    onChange(trimmed)
    setAddingCustom(false)
    setCustomInput('')
  }

  if (addingCustom) {
    return (
      <div className="flex gap-2">
        <input
          type="text"
          autoFocus
          placeholder="e.g. .300 Blackout"
          value={customInput}
          onChange={e => setCustomInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); commitCustom() }
            if (e.key === 'Escape') { e.stopPropagation(); setAddingCustom(false) }
          }}
          className="flex-1 px-3 py-2 border rounded-lg text-sm"
        />
        <button type="button" onClick={commitCustom}
          className="px-3 py-2 bg-black text-white rounded-lg text-sm hover:opacity-80 cursor-pointer">
          Add
        </button>
        <button type="button" onClick={() => setAddingCustom(false)}
          className="px-3 py-2 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">
          Cancel
        </button>
      </div>
    )
  }

  return (
    <select value={value} onChange={handleSelect}
      className="px-3 py-2 border rounded-lg text-sm w-full bg-white dark:bg-neutral-900">
      {!value && <option value="" disabled>Select caliber…</option>}
      {STANDARD_CALIBERS.map(({ group, calibers }) => (
        <optgroup key={group} label={group}>
          {calibers.map(c => <option key={c} value={c}>{c}</option>)}
        </optgroup>
      ))}
      {customCalibers.length > 0 && (
        <optgroup label="Custom">
          {customCalibers.map(c => <option key={c} value={c}>{c}</option>)}
        </optgroup>
      )}
      <option value={ADD_CUSTOM_SENTINEL}>+ Add custom caliber…</option>
    </select>
  )
}

// ── BrandSelect ───────────────────────────────────────────────────────────

const STANDARD_WEAPON_BRANDS: string[] = [
  'Aero Precision',
  'Benelli',
  'Beretta',
  'Browning',
  'Canik',
  'Colt',
  'CZ',
  'Daniel Defense',
  'FN',
  'Glock',
  'Heckler & Koch',
  'Henry',
  'IWI',
  'Kel-Tec',
  'Kimber',
  'Marlin',
  'Mossberg',
  'Remington',
  'Ruger',
  'Savage',
  'Shadow Systems',
  'Sig Sauer',
  'Smith & Wesson',
  'Springfield Armory',
  'Staccato',
  'Steyr',
  'Taurus',
  'Tikka',
  'Walther',
  'Winchester',
  'ZEV Technologies',
]

const CUSTOM_WEAPON_BRANDS_KEY = 'ay_armory_custom_weapon_brands'

function getCustomWeaponBrands(): string[] {
  try {
    return JSON.parse(localStorage.getItem(CUSTOM_WEAPON_BRANDS_KEY) || '[]')
  } catch {
    return []
  }
}

function saveCustomWeaponBrands(list: string[]) {
  localStorage.setItem(CUSTOM_WEAPON_BRANDS_KEY, JSON.stringify(list))
}

function BrandSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [customBrands, setCustomBrands] = useState<string[]>(getCustomWeaponBrands)
  const [addingCustom, setAddingCustom] = useState(false)
  const [customInput, setCustomInput] = useState('')

  useEffect(() => {
    if (value && !STANDARD_WEAPON_BRANDS.includes(value) && !customBrands.includes(value)) {
      const updated = [...customBrands, value]
      setCustomBrands(updated)
      saveCustomWeaponBrands(updated)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const handleSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === ADD_CUSTOM_SENTINEL) {
      setAddingCustom(true)
      setCustomInput('')
    } else {
      onChange(e.target.value)
    }
  }

  const commitCustom = () => {
    const trimmed = customInput.trim()
    if (!trimmed) { setAddingCustom(false); return }
    if (!STANDARD_WEAPON_BRANDS.includes(trimmed) && !customBrands.includes(trimmed)) {
      const updated = [...customBrands, trimmed]
      setCustomBrands(updated)
      saveCustomWeaponBrands(updated)
    }
    onChange(trimmed)
    setAddingCustom(false)
    setCustomInput('')
  }

  if (addingCustom) {
    return (
      <div className="flex gap-2">
        <input
          type="text"
          autoFocus
          placeholder="e.g. Palmetto State Armory"
          value={customInput}
          onChange={e => setCustomInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); commitCustom() }
            if (e.key === 'Escape') { e.stopPropagation(); setAddingCustom(false) }
          }}
          className="flex-1 px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900"
        />
        <button type="button" onClick={commitCustom}
          className="px-3 py-2 bg-black text-white rounded-lg text-sm hover:opacity-80 cursor-pointer">
          Add
        </button>
        <button type="button" onClick={() => setAddingCustom(false)}
          className="px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">
          Cancel
        </button>
      </div>
    )
  }

  return (
    <select value={value} onChange={handleSelect}
      className="px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm w-full bg-white dark:bg-neutral-900">
      <option value="">None / Unspecified</option>
      <optgroup label="Manufacturers">
        {STANDARD_WEAPON_BRANDS.map(b => <option key={b} value={b}>{b}</option>)}
      </optgroup>
      {customBrands.length > 0 && (
        <optgroup label="Custom">
          {customBrands.map(b => <option key={b} value={b}>{b}</option>)}
        </optgroup>
      )}
      <option value={ADD_CUSTOM_SENTINEL}>+ Custom brand…</option>
    </select>
  )
}

// ── Components ────────────────────────────────────────────────────────────

// @ts-expect-error kept for future dashboard use
function InventoryCards({ inventory, onEmpty, onCaliberClick }: {
  inventory: InventoryItem[]
  onEmpty: () => void
  onCaliberClick: (group: CaliberGroup) => void
}) {
  const groups = useMemo<CaliberGroup[]>(() => {
    const map = new Map<string, InventoryItem[]>()
    for (const item of inventory) {
      const arr = map.get(item.caliber) ?? []
      arr.push(item)
      map.set(item.caliber, arr)
    }
    return [...map.entries()].map(([caliber, items]) => ({
      caliber,
      items,
      totalBalance: items.reduce((sum, i) => sum + i.balance, 0),
    }))
  }, [inventory])

  if (inventory.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 dark:border-neutral-600 p-10 text-center">
        <p className="text-neutral-500 dark:text-neutral-400 mb-4">No ammo types yet — create one to get started.</p>
        <button
          onClick={onEmpty}
          className="text-sm px-4 py-2 rounded-lg bg-black text-white hover:opacity-80 transition-opacity cursor-pointer"
        >
          + New Ammo Type
        </button>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
      {groups.map(group => (
        <button
          key={group.caliber}
          onClick={() => onCaliberClick(group)}
          className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 shadow-sm text-left hover:border-neutral-400 hover:shadow-md transition-all cursor-pointer group"
        >
          <div className="flex items-start justify-between mb-1">
            <p className="text-lg font-bold text-neutral-900 dark:text-neutral-100 group-hover:text-neutral-700 dark:group-hover:text-neutral-300">{group.caliber}</p>
            <span className="ml-2 shrink-0 text-xs bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 px-2 py-0.5 rounded-full">
              {group.items.length} type{group.items.length !== 1 ? 's' : ''}
            </span>
          </div>
          <p className={`text-3xl font-bold mt-2 ${balanceColor(group.totalBalance)}`}>
            {group.totalBalance.toLocaleString()}
          </p>
          <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1">rounds · tap for details</p>
        </button>
      ))}
    </div>
  )
}

// Quick action form wrapper
function QuickForm({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mt-4 anim-lift">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-neutral-900 dark:text-neutral-100">{title}</h3>
        <button onClick={onClose} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 cursor-pointer text-xl leading-none">&times;</button>
      </div>
      {children}
    </div>
  )
}

type AddAmmoRow =
  | { kind: 'existing'; ammoTypeId: number; quantity: number; price: string }
  | { kind: 'new'; name: string; caliber: string; brand: string; grain: string; quantity: number; price: string }

function ExpendForm({ ammoTypes, onSuccess, onClose: _onClose }: {
  ammoTypes: AmmoType[]; onSuccess: () => void; onClose: () => void
}) {
  const [ammoTypeId, setAmmoTypeId] = useState(ammoTypes[0]?.id ?? 0)
  const [quantity, setQuantity] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const res = await apiFetch('/ammo/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'expenditure',
        occurredAt: new Date().toISOString(),
        note: note || null,
        entries: [{ ammoTypeId: Number(ammoTypeId), quantity: -Math.abs(Number(quantity)) }],
      }),
    })
    if (!res.ok) { const d = await res.json(); setError(d.error || 'Error'); return }
    onSuccess()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <select value={ammoTypeId} onChange={e => setAmmoTypeId(Number(e.target.value))}
        className="px-3 py-2 border rounded-lg text-sm bg-white dark:bg-neutral-900">
        {ammoTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <input type="number" min="1" placeholder="Quantity" value={quantity} required
        onChange={e => setQuantity(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      <input type="text" placeholder="Note (e.g. Range day)" value={note}
        onChange={e => setNote(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      {error && <p className="text-red-500 text-sm">{error}</p>}
      <button type="submit" className="px-4 py-2 bg-black text-white rounded-lg text-sm hover:opacity-80 cursor-pointer">Record</button>
    </form>
  )
}

function AdjustForm({ ammoTypes, onSuccess, onClose }: {
  ammoTypes: AmmoType[]; onSuccess: () => void; onClose: () => void
}) {
  const [ammoTypeId, setAmmoTypeId] = useState(ammoTypes[0]?.id ?? 0)
  const [quantity, setQuantity] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const res = await apiFetch('/ammo/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'adjustment',
        occurredAt: new Date().toISOString(),
        note: note || null,
        entries: [{ ammoTypeId: Number(ammoTypeId), quantity: Number(quantity) }],
      }),
    })
    if (!res.ok) { const d = await res.json(); setError(d.error || 'Error'); return }
    onSuccess()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <select value={ammoTypeId} onChange={e => setAmmoTypeId(Number(e.target.value))}
        className="px-3 py-2 border rounded-lg text-sm bg-white dark:bg-neutral-900">
        {ammoTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <input type="number" placeholder="Quantity (+/-)" value={quantity} required
        onChange={e => setQuantity(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      <input type="text" placeholder="Reason (e.g. Miscount)" value={note}
        onChange={e => setNote(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      {error && <p className="text-red-500 text-sm">{error}</p>}
      <button type="submit" className="px-4 py-2 bg-black text-white rounded-lg text-sm hover:opacity-80 cursor-pointer">Adjust</button>
    </form>
  )
}

function NewTypeForm({ onSuccess, onClose, initialCaliber }: { onSuccess: () => void; onClose: () => void; initialCaliber?: string }) {
  const [name, setName] = useState('')
  const [caliber, setCaliber] = useState(initialCaliber ?? '')
  const [grain, setGrain] = useState('')
  const [brand, setBrand] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!caliber) { setError('Please select a caliber'); return }
    const res = await apiFetch('/ammo/types', {
      method: 'POST',
      body: JSON.stringify({
        name, caliber,
        grain: grain ? Number(grain) : null,
        brand: brand || null,
        description: description || null,
      }),
    })
    if (!res.ok) { const d = await res.json(); setError(d.error || 'Error'); return }
    onSuccess()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <input type="text" placeholder="Name (e.g. 9mm 115gr FMJ Federal)" value={name} required
        onChange={e => setName(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      <CaliberSelect value={caliber} onChange={setCaliber} />
      <div className="grid grid-cols-2 gap-2">
        <input type="number" placeholder="Grain (optional)" value={grain}
          onChange={e => setGrain(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
        <input type="text" placeholder="Brand (optional)" value={brand}
          onChange={e => setBrand(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      </div>
      <input type="text" placeholder="Description (optional)" value={description}
        onChange={e => setDescription(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
      {error && <p className="text-red-500 text-sm">{error}</p>}
      <button type="submit" className="px-4 py-2 bg-black text-white rounded-lg text-sm hover:opacity-80 cursor-pointer">Create</button>
    </form>
  )
}

type AmmoRow = { ammoTypeId: number; quantity: number }

type StageInitial = {
  id?: number
  rangeId?: number | null
  note: string | null
  weaponIds: number[]
  ammo: { ammoTypeId: number; quantity: number }[]
  rangeGear?: RangeDayGearPlan | null
}

// Pack detail (weapons + bag) → wizard initial, shared by every edit path so a
// staged reload always lands on the review step with everything filled.
function packDetailToInit(id: number, d: any): StageInitial {
  return {
    id,
    rangeId: d.rangeId ?? null,
    note: d.note ?? null,
    weaponIds: (d.weapons ?? []).map((w: any) => w.id),
    ammo: (d.bag ?? []).map((b: any) => ({ ammoTypeId: b.ammoTypeId, quantity: b.inBag ?? b.taken ?? b.quantity ?? 0 })),
    rangeGear: d.rangeGear ?? null,
  }
}

export type RecapLine = { name: string; sub?: string; qty?: string }

// The last gate before every start (openGym's Quick check-in): recap lines,
// an honesty line about the clock/stock, a blue primary Start and a ghost
// way back to editing. Purely presentational — callers own the confirm.
function RecapSheet({ title, dateLine, guns, ammoLines, total, busy, error, disabled, disabledReason, onConfirm, onCancel, onEdit }: {
  title: string
  dateLine: string
  guns: RecapLine[]
  ammoLines: RecapLine[]
  total: string
  busy: boolean
  error: string
  disabled?: boolean
  disabledReason?: string
  onConfirm: () => void
  onCancel: () => void
  onEdit: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 pt-[max(0.75rem,env(safe-area-inset-top))] px-0 pb-0 sm:p-4 anim-backdrop" onClick={onCancel}>
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-2xl border-t sm:border border-neutral-200 dark:border-neutral-700 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 max-w-sm w-full max-h-[85dvh] overflow-y-auto anim-sheet" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Ready to shoot?</h3>
          <button onClick={onCancel} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer" aria-label="Cancel">×</button>
        </div>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{title} · {dateLine}</p>
        <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 divide-y divide-neutral-100 dark:divide-neutral-800">
          <div className="px-4 py-3">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-500 uppercase tracking-wide mb-1.5">Guns · {guns.length}</p>
            {guns.length === 0 ? (
              <p className="text-sm text-neutral-400 dark:text-neutral-500">No guns packed</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {guns.map((g, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-neutral-100 dark:bg-neutral-800 rounded-full text-xs">
                    <span className="font-medium">{g.name}</span>
                    {g.sub && <span className="text-neutral-400 dark:text-neutral-500">{g.sub}</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="px-4 py-3">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-500 uppercase tracking-wide mb-1.5">Ammo · {total}</p>
            {ammoLines.length === 0 ? (
              <p className="text-sm text-neutral-400 dark:text-neutral-500">No ammo packed</p>
            ) : (
              <div className="space-y-1">
                {ammoLines.map((a, i) => (
                  <div key={i} className="flex justify-between text-xs gap-2">
                    <span className="text-neutral-600 dark:text-neutral-400 truncate">{a.name}{a.sub ? <span className="text-neutral-400 dark:text-neutral-500"> · {a.sub}</span> : null}</span>
                    <span className="tabular-nums text-neutral-700 dark:text-neutral-300 ml-2 shrink-0">{a.qty}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-3">Clock starts on Start — stock moves from storage to your bag.</p>
        {error && <p className="text-red-500 text-sm mt-2">{error}</p>}
        <button onClick={onConfirm} disabled={busy || disabled} title={disabled ? disabledReason : undefined}
          className="mt-3 w-full px-4 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
          {busy ? 'Starting…' : 'Start range day'}
        </button>
        <button onClick={onEdit} className="mt-2 w-full text-xs text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer">
          Keep editing →
        </button>
      </div>
    </div>
  )
}

// Recap for a staged pack: fetches the pack + type names, confirms with a
// POST start. One gate for the bottom nav, Home card and Range tab alike.
function PackRecapSheet({ packId, hasActive, onStarted, onClose, onEdit }: {
  packId: number
  hasActive: boolean
  onStarted: (s: RangeDaySession) => void
  onClose: () => void
  onEdit: (init: StageInitial) => void
}) {
  const [detail, setDetail] = useState<any>(null)
  const [types, setTypes] = useState<AmmoType[]>([])
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    apiFetch(`/ammo/range-days/${packId}`).then(r => r.ok ? r.json() : null).then(d => { if (!cancelled) setDetail(d) }).catch(() => {})
    apiFetch('/ammo/types').then(r => r.ok ? r.json() : []).then(t => { if (!cancelled) setTypes(Array.isArray(t) ? t : []) }).catch(() => {})
    return () => { cancelled = true }
  }, [packId])
  const typeById = new Map(types.map(t => [t.id, t]))
  const guns: RecapLine[] = (detail?.weapons ?? []).map((w: any) => ({ name: w.name ?? `Gun #${w.id}`, sub: w.caliber ?? undefined }))
  const ammoLines: RecapLine[] = (detail?.bag ?? []).map((b: any) => {
    const t = typeById.get(b.ammoTypeId)
    const qty = b.inBag ?? b.taken ?? b.quantity ?? 0
    return { name: t?.name ?? `Type #${b.ammoTypeId}`, sub: t?.caliber, qty: `${qty.toLocaleString()} rds` }
  })
  const totalQty = (detail?.bag ?? []).reduce((s: number, b: any) => s + (b.inBag ?? b.taken ?? b.quantity ?? 0), 0)
  const start = async () => {
    setError('')
    setStarting(true)
    const res = await apiFetch(`/ammo/range-days/${packId}/start`, { method: 'POST' })
    setStarting(false)
    if (!res.ok) { const d = await res.json().catch(() => ({})); setError(d.error || 'Could not start range day'); return }
    onStarted(await res.json())
  }
  if (detail == null) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 anim-backdrop" onClick={onClose}>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl p-6 text-sm text-neutral-500 dark:text-neutral-400 anim-dialog" onClick={e => e.stopPropagation()}>Loading pack…</div>
      </div>
    )
  }
  return (
    <RecapSheet
      title={detail.note || 'Untitled pack'}
      dateLine="Today"
      guns={guns}
      ammoLines={ammoLines}
      total={`${totalQty.toLocaleString()} rds`}
      busy={starting}
      error={error}
      disabled={hasActive}
      disabledReason="End the current range day first"
      onConfirm={start}
      onCancel={onClose}
      onEdit={() => onEdit(packDetailToInit(packId, detail))}
    />
  )
}


// Fade-in on scroll into view (pack page sections), staggered on first paint.
function Reveal({ children, delay = 0 }: { children: React.ReactNode; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(true); return }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setShown(true); io.disconnect() }
    }, { threshold: 0.1 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return <div ref={ref} className={`reveal${shown ? ' in' : ''}`} style={{ transitionDelay: `${delay}ms` }}>{children}</div>
}

function RangeDayStartWizard({ onComplete, onCancel, initial = null, staged = false }: {
  onComplete: (session: RangeDaySession) => void
  onCancel: () => void
  initial?: StageInitial | null
  staged?: boolean
}) {
  const [step, setStep] = useState<1 | 2>(initial?.id != null ? 2 : 1)
  const [note, setNote] = useState(initial?.note ?? '')
  const [savedRanges, setSavedRanges] = useState<SavedRange[]>([])
  const [selectedRangeId, setSelectedRangeId] = useState<number | null>(initial?.rangeId ?? null)
  const [showAllRanges, setShowAllRanges] = useState(false)
  const [selectedWeapons, setSelectedWeapons] = useState<number[]>(initial?.weaponIds ?? [])
  const [ammoTypes, setAmmoTypes] = useState<AmmoType[]>([])
  const [weapons, setWeapons] = useState<Weapon[]>([])
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [gearSummary, setGearSummary] = useState<WeaponGearSummary>({
    magazinesByWeaponId: {},
    accessoriesByWeaponId: {},
    unassignedAccessories: [],
  })
  const [maintSummary, setMaintSummary] = useState<WeaponMaintenanceSummary>({})
  const [firingTotals, setFiringTotals] = useState<Record<number, number>>({})
  const [magQtyById, setMagQtyById] = useState<Record<number, number>>({})
  const [selectedAccIds, setSelectedAccIds] = useState<number[]>(() =>
    (initial?.rangeGear?.accessories ?? []).filter(a => !a.mounted).map(a => a.accessoryId),
  )
  const [selectedEssentials, setSelectedEssentials] = useState<{ id: string; label: string; packed: boolean }[]>(() => {
    if (initial?.rangeGear) {
      return initial.rangeGear.essentials.map(e => ({ ...e }))
    }
    return [
      { id: 'eyes', label: 'Eye protection', packed: false },
      { id: 'ears', label: 'Ear protection', packed: false },
    ]
  })
  const [customEssentialText, setCustomEssentialText] = useState('')
  const [rows, setRows] = useState<AmmoRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [showRecap, setShowRecap] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      apiFetch('/ammo/types'),
      apiFetch('/weapons'),
      apiFetch('/ammo/inventory'),
      apiFetch('/weapons/gear-summary'),
      apiFetch('/weapons/maintenance-summary'),
      apiFetch('/weapons/firing-summary'),
      listRanges().catch(() => [] as SavedRange[]),
    ]).then(async ([t, w, i, g, m, f, rngs]) => {
      if (cancelled) return
      const types: AmmoType[] = t.ok ? await t.json() : []
      const wps: Weapon[] = w.ok ? await w.json() : []
      const inv: InventoryItem[] = i.ok ? await i.json() : []
      const gear: WeaponGearSummary = g.ok
        ? await g.json()
        : { magazinesByWeaponId: {}, accessoriesByWeaponId: {}, unassignedAccessories: [] }
      const maint: WeaponMaintenanceSummary = m.ok ? await m.json() : {}
      const firingArr: { weaponId: number; totalRounds: number }[] = f.ok ? await f.json() : []
      const totals: Record<number, number> = {}
      for (const row of firingArr) totals[row.weaponId] = row.totalRounds

      setAmmoTypes(types)
      setWeapons(wps)
      setInventory(inv)
      setGearSummary(gear)
      setMaintSummary(maint ?? {})
      setFiringTotals(totals)
      setSavedRanges(rngs)
      if (initial == null) {
        const homeRange = rngs.find((r) => r.isHome) ?? null
        if (homeRange) {
          setSelectedRangeId(homeRange.id)
          setNote((prev) => (prev.trim() === '' ? homeRange.name : prev))
        }
      }

      // Initialize magazine quantities from existing rangeGear when editing, or 0 for new packs so you intentionally pick what to bring
      const nextMagQty: Record<number, number> = {}
      const savedMagById = new Map((initial?.rangeGear?.magazines ?? []).map(x => [x.magazineId, x.quantity]))
      for (const wid of initial?.weaponIds ?? []) {
        const wMags = gear.magazinesByWeaponId[wid] ?? []
        for (const mag of wMags) {
          if (initial?.rangeGear) {
            nextMagQty[mag.id] = Math.min(mag.quantity, Math.max(0, savedMagById.get(mag.id) ?? 0))
          } else {
            nextMagQty[mag.id] = 0
          }
        }
      }
      setMagQtyById(nextMagQty)

      setRows([])
      if (initial?.ammo?.length) setRows(initial.ammo.map(a => ({ ammoTypeId: a.ammoTypeId, quantity: a.quantity })))
      setLoading(false)
    }).catch(() => setLoading(false))
    return () => { cancelled = true }
  }, [])

  const balanceByType = new Map(inventory.map(i => [i.id, i.balance]))
  const availableFor = (ammoTypeId: number) => balanceByType.get(ammoTypeId) ?? 0
  const stockedTypes = ammoTypes.filter(t => availableFor(t.id) > 0)
  // Only offer ammo whose caliber matches a weapon the user put in their range bag
  // (Step 1). If no weapons were picked, fall back to showing all stocked ammo.
  const bagCalibers = new Set(
    weapons.filter(w => selectedWeapons.includes(w.id)).map(w => w.caliber)
  )
  const ammoStepTypes = bagCalibers.size > 0
    ? stockedTypes.filter(t => bagCalibers.has(t.caliber))
    : stockedTypes

  const toggleWeapon = (id: number) => {
    setSelectedWeapons(prev => {
      const adding = !prev.includes(id)
      if (adding) {
        const wMags = gearSummary.magazinesByWeaponId[id] ?? []
        if (wMags.length > 0) {
          setMagQtyById(curr => {
            const next = { ...curr }
            for (const m of wMags) {
              if (next[m.id] === undefined) next[m.id] = 0
            }
            return next
          })
        }
        return [...prev, id]
      }
      return prev.filter(w => w !== id)
    })
  }
  const stepMagQty = (mag: WeaponMagazine, delta: number) => {
    setMagQtyById(prev => {
      const curr = prev[mag.id] ?? 0
      const next = Math.max(0, Math.min(mag.quantity, curr + delta))
      return { ...prev, [mag.id]: next }
    })
  }
  const toggleAccId = (accessoryId: number) => {
    setSelectedAccIds(prev => prev.includes(accessoryId) ? prev.filter(id => id !== accessoryId) : [...prev, accessoryId])
  }
  const toggleEssentialPreset = (preset: { id: string; label: string }) => {
    setSelectedEssentials(prev =>
      prev.some(e => e.id === preset.id)
        ? prev.filter(e => e.id !== preset.id)
        : [...prev, { id: preset.id, label: preset.label, packed: false }],
    )
  }
  const addCustomEssential = () => {
    const label = customEssentialText.trim()
    if (!label) return
    const slug = `custom-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item'}-${Date.now().toString(36)}`
    setSelectedEssentials(prev => [...prev, { id: slug, label, packed: false }])
    setCustomEssentialText('')
  }
  const removeEssential = (id: string) => {
    setSelectedEssentials(prev => prev.filter(e => e.id !== id))
  }

  useEffect(() => {
    const hasNfaWeapon = weapons.some((w) => selectedWeapons.includes(w.id) && w.isNfa)
    const hasNfaAccessory = selectedWeapons.some((wid) =>
      (gearSummary.accessoriesByWeaponId[wid] ?? []).some(
        (a) => a.isNfa && (a.mounted !== false || selectedAccIds.includes(a.id)),
      ),
    ) || gearSummary.unassignedAccessories.some((a) => a.isNfa && selectedAccIds.includes(a.id))
    const needsNfaPaperwork = hasNfaWeapon || hasNfaAccessory

    setSelectedEssentials((prev) => {
      const idx = prev.findIndex((e) => e.id === 'nfa-paperwork')
      if (needsNfaPaperwork) {
        if (idx !== -1) return prev
        return [...prev, { id: 'nfa-paperwork', label: 'NFA Paperwork / Stamps', packed: false }]
      }
      if (idx === -1) return prev
      if (prev[idx].packed) return prev
      return prev.filter((e) => e.id !== 'nfa-paperwork')
    })
  }, [weapons, selectedWeapons, gearSummary, selectedAccIds])

  const selectedRange = useMemo(
    () => (selectedRangeId != null ? savedRanges.find((r) => r.id === selectedRangeId) ?? null : null),
    [savedRanges, selectedRangeId],
  )

  useEffect(() => {
    const needsPass = Boolean(selectedRange?.hasMembership)
    const label = selectedRange ? `${selectedRange.name} Membership Pass` : 'Range Membership Pass'
    setSelectedEssentials((prev) => {
      const idx = prev.findIndex((e) => e.id === 'range-membership-pass')
      if (needsPass) {
        if (idx !== -1) {
          if (prev[idx].label === label) return prev
          return prev.map((e, i) => (i === idx ? { ...e, label } : e))
        }
        return [...prev, { id: 'range-membership-pass', label, packed: false }]
      }
      if (idx === -1) return prev
      if (prev[idx].packed) return prev
      return prev.filter((e) => e.id !== 'range-membership-pass')
    })
  }, [selectedRange])

  const buildRangeGearPlan = (): RangeDayGearPlan => {
    const prevMagPacked = new Map((initial?.rangeGear?.magazines ?? []).map(m => [m.magazineId, m.packed]))
    const prevAccPacked = new Map((initial?.rangeGear?.accessories ?? []).map(a => [a.accessoryId, a.packed]))
    const magazines: RangeDayGearPlan['magazines'] = []
    const accessories: RangeDayGearPlan['accessories'] = []

    for (const wid of selectedWeapons) {
      const wMags = gearSummary.magazinesByWeaponId[wid] ?? []
      for (const m of wMags) {
        const qty = magQtyById[m.id] ?? 0
        if (qty > 0) {
          magazines.push({
            weaponId: wid,
            magazineId: m.id,
            label: formatMagazineLabel(m),
            quantity: qty,
            packed: prevMagPacked.get(m.id) ?? false,
          })
        }
      }
      const wAccs = gearSummary.accessoriesByWeaponId[wid] ?? []
      for (const a of wAccs) {
        const isMounted = a.mounted !== false
        if (isMounted || selectedAccIds.includes(a.id)) {
          accessories.push({
            weaponId: wid,
            accessoryId: a.id,
            name: a.name,
            category: a.category,
            mounted: isMounted,
            packed: isMounted ? true : (prevAccPacked.get(a.id) ?? false),
          })
        }
      }
    }

    for (const a of gearSummary.unassignedAccessories) {
      if (selectedAccIds.includes(a.id)) {
        accessories.push({
          weaponId: null,
          accessoryId: a.id,
          name: a.name,
          category: a.category,
          mounted: false,
          packed: prevAccPacked.get(a.id) ?? false,
        })
      }
    }

    const ammoIds = new Set(rows.filter(r => r.quantity > 0).map(r => r.ammoTypeId))
    const weaponIdSet = new Set(selectedWeapons)

    return {
      magazines,
      accessories,
      essentials: selectedEssentials.map(e => ({ ...e })),
      packedWeaponIds: (initial?.rangeGear?.packedWeaponIds ?? []).filter(id => weaponIdSet.has(id)),
      packedAmmoIds: (initial?.rangeGear?.packedAmmoIds ?? []).filter(id => ammoIds.has(id)),
    }
  }
  // ── Ammo "cart" helpers ──────────────────────────────────────────────
  const toggleAmmo = (id: number) => {
    setRows(prev => prev.some(r => r.ammoTypeId === id)
      ? prev.filter(r => r.ammoTypeId !== id)
      : [...prev, { ammoTypeId: id, quantity: 0 }])
  }
  const stepAmmo = (id: number, delta: number) => {
    setRows(prev => prev.flatMap(r => {
      if (r.ammoTypeId !== id) return [r]
      const next = Math.max(0, Math.min(availableFor(id), r.quantity + delta))
      return next === 0 ? [] : [{ ...r, quantity: next }]
    }))
  }
  const setAmmoQty = (id: number, val: number) => {
    if (!Number.isFinite(val) || val <= 0) { setRows(prev => prev.filter(r => r.ammoTypeId !== id)); return }
    const clamped = Math.min(availableFor(id), Math.floor(val))
    setRows(prev => prev.some(r => r.ammoTypeId === id)
      ? prev.map(r => r.ammoTypeId === id ? { ...r, quantity: clamped } : r)
      : [...prev, { ammoTypeId: id, quantity: clamped }])
  }

  const validatePack = (): string | null => {
    const ammo = rows.filter(r => r.quantity > 0)
    if (ammo.length === 0) return 'Add at least one ammo type with quantity > 0'
    if (ammo.some(r => r.quantity > availableFor(r.ammoTypeId))) return 'One or more calibers exceed what you have in storage'
    return null
  }
  const packPayload = () => {
    const ammo = rows.filter(r => r.quantity > 0)
    return { rangeId: selectedRangeId, note: note || null, ammo, weapons: selectedWeapons, rangeGear: buildRangeGearPlan() }
  }
  const doStage = async () => {
    const err = validatePack()
    if (err) { setError(err); return }
    setError('')
    setSubmitting(true)
    const res = initial?.id != null
      ? await apiFetch(`/ammo/range-days/${initial.id}`, {
        method: 'PATCH',
        body: JSON.stringify(packPayload()),
      })
      : await apiFetch('/ammo/range-days', {
        method: 'POST',
        body: JSON.stringify({ ...packPayload(), staged: true }),
      })
    setSubmitting(false)
    if (!res.ok) { const d = await res.json(); setError(d.error || 'Error'); return }
    onComplete(await res.json())
  }
  const doStart = async () => {
    const err = validatePack()
    if (err) { setError(err); return }
    setError('')
    setSubmitting(true)
    if (initial?.id != null) {
      const saveRes = await apiFetch(`/ammo/range-days/${initial.id}`, {
        method: 'PATCH',
        body: JSON.stringify(packPayload()),
      })
      if (!saveRes.ok) { const d = await saveRes.json(); setError(d.error || 'Error'); setSubmitting(false); return }
      const startRes = await apiFetch(`/ammo/range-days/${initial.id}/start`, { method: 'POST' })
      setSubmitting(false)
      if (!startRes.ok) { const d = await startRes.json(); setError(d.error || 'Error'); return }
      onComplete(await startRes.json())
      return
    }
    const res = await apiFetch('/ammo/range-days', {
      method: 'POST',
      body: JSON.stringify(packPayload()),
    })
    setSubmitting(false)
    if (!res.ok) { const d = await res.json(); setError(d.error || 'Error'); return }
    onComplete(await res.json())
  }
  const packedTotal = rows.filter(r => r.quantity > 0).reduce((s, r) => s + r.quantity, 0)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (step === 1) {
      const err = validatePack()
      if (err) { setError(err); return }
      setError('')
      setStep(2)
      return
    }
    setShowRecap(true)
  }

  return (
    <div className="min-h-[100dvh] bg-neutral-50 dark:bg-neutral-950">
      <header className="border-b border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 sticky top-0 z-10 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto max-w-3xl flex items-center justify-between px-4 sm:px-6 h-14 sm:h-16">
          <button onClick={onCancel} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 cursor-pointer">← Cancel</button>
          <h1 className="text-base sm:text-lg font-bold tracking-tight truncate">{initial?.id != null ? 'Edit pack list' : staged ? 'Pack for later' : 'Start Range Day'}</h1>
          <div className="w-16" />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 sm:px-6 py-5 sm:py-8">
        {/* Step heading */}
        <h2 className="text-xl font-semibold text-center text-neutral-900 dark:text-neutral-100 mb-6">
          {step === 1 ? 'Pack your bag' : 'Review your pack'}
        </h2>

        {loading ? (
          <p className="text-neutral-500 dark:text-neutral-400 text-sm">Loading…</p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-6">
            {step === 1 && (
              <div className="flex flex-col gap-8">
                <Reveal>
                  <p className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">1 · Where to</p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-3">
                    {savedRanges.length > 0
                      ? 'Pick a saved range for automatic ammo-rule checks & pass quick-access, or choose a custom location.'
                      : 'Give this range day a name — usually where you’re shooting.'}
                  </p>
                  {savedRanges.length > 0 && (() => {
                    const homeRange = savedRanges.find((r) => r.isHome) ?? null
                    const otherRanges = savedRanges.filter((r) => r.id !== homeRange?.id)
                    const visibleOthers = showAllRanges ? otherRanges : otherRanges.slice(0, 4)
                    const selectSavedRange = (r: SavedRange) => {
                      const prevRange = savedRanges.find((x) => x.id === selectedRangeId)
                      setSelectedRangeId(r.id)
                      setNote((prev) => (!prev.trim() || (prevRange && prev.trim() === prevRange.name) ? r.name : prev))
                    }
                    const selectCustom = () => {
                      const prevRange = savedRanges.find((x) => x.id === selectedRangeId)
                      setSelectedRangeId(null)
                      setNote((prev) => (prevRange && prev.trim() === prevRange.name ? '' : prev))
                    }
                    return (
                      <div className="space-y-3 mb-3">
                        {homeRange && (
                          <button
                            type="button"
                            onClick={() => selectSavedRange(homeRange)}
                            className={`w-full text-left rounded-2xl border p-4 transition-[colors,transform] active:scale-[0.99] cursor-pointer ${
                              selectedRangeId === homeRange.id
                                ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/20 ring-1 ring-amber-500'
                                : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:border-amber-400'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                    ★ Home Range
                                  </span>
                                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                                    {rangeEnvironmentLabel(homeRange.environment)}
                                  </span>
                                  {homeRange.hasMembership && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                                      Pass Ready{homeRange.memberId ? ` · ${homeRange.memberId}` : ''}
                                    </span>
                                  )}
                                </div>
                                <p className="text-base font-semibold text-neutral-900 dark:text-neutral-100 mt-1.5">{homeRange.name}</p>
                                {homeRange.address && (
                                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{homeRange.address}</p>
                                )}
                              </div>
                              <span className={`w-5 h-5 rounded-full border flex items-center justify-center text-[11px] shrink-0 ${
                                selectedRangeId === homeRange.id
                                  ? 'bg-amber-500 text-white border-amber-500'
                                  : 'border-neutral-300 dark:border-neutral-600 text-transparent'
                              }`}>✓</span>
                            </div>
                            {homeRange.ruleTags.length > 0 && (
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {homeRange.ruleTags.map((tag) => (
                                  <span
                                    key={tag}
                                    className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                                      rangeRuleTone(tag) === 'warn'
                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                        : rangeRuleTone(tag) === 'good'
                                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                          : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
                                    }`}
                                  >
                                    {rangeRuleLabel(tag)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </button>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {visibleOthers.map((r) => {
                            const active = selectedRangeId === r.id
                            return (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => selectSavedRange(r)}
                                className={`text-left rounded-xl border p-3.5 transition-[colors,transform] active:scale-[0.985] cursor-pointer ${
                                  active
                                    ? 'border-black bg-neutral-50 dark:bg-neutral-800 ring-1 ring-black dark:border-white dark:ring-white'
                                    : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:border-neutral-400'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{r.name}</p>
                                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                                      {rangeEnvironmentLabel(r.environment)}
                                      {r.hasMembership ? ' · Member Pass' : ''}
                                    </p>
                                  </div>
                                  <span className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] shrink-0 ${
                                    active ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white' : 'border-neutral-300 dark:border-neutral-600 text-transparent'
                                  }`}>✓</span>
                                </div>
                                {r.ruleTags.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {r.ruleTags.slice(0, 3).map((tag) => (
                                      <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                                        {rangeRuleLabel(tag)}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </button>
                            )
                          })}

                          <button
                            type="button"
                            onClick={selectCustom}
                            className={`text-left rounded-xl border border-dashed p-3.5 transition cursor-pointer ${
                              selectedRangeId === null
                                ? 'border-black bg-neutral-50 dark:bg-neutral-800 dark:border-white'
                                : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:border-neutral-400'
                            }`}
                          >
                            <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">+ Custom / Other Location</p>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                              Outdoor spot, BLM land, or a one-off range
                            </p>
                          </button>
                        </div>

                        {otherRanges.length > 4 && (
                          <button
                            type="button"
                            onClick={() => setShowAllRanges((v) => !v)}
                            className="text-xs font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer"
                          >
                            {showAllRanges ? 'Show fewer ranges' : `Show all ${savedRanges.length} saved ranges`}
                          </button>
                        )}
                      </div>
                    )
                  })()}
                  <input type="text" autoFocus={savedRanges.length === 0} placeholder={selectedRange ? `Session name / note (e.g. ${selectedRange.name} Friday)` : 'e.g. Burro Canyon'} value={note}
                    onChange={e => setNote(e.target.value)}
                    className="w-full px-4 py-3 border border-neutral-300 dark:border-neutral-600 rounded-xl text-base bg-white dark:bg-neutral-900" />
                </Reveal>
                <Reveal delay={60}>
                  <p className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">2 · Guns</p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-3">Tap the weapons you&apos;re bringing. You can add more later on the Weapons tab.</p>
                {weapons.length === 0 ? (
                  <p className="text-sm text-neutral-400 dark:text-neutral-500">No weapons yet — you can skip this and add them later.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {weapons.map(w => {
                      const selected = selectedWeapons.includes(w.id)
                      return (
                        <button type="button" key={w.id} onClick={() => toggleWeapon(w.id)}
                          className={`text-left rounded-xl border p-4 flex flex-col gap-3 transition-[colors,transform] active:scale-[0.98] cursor-pointer ${
                            selected ? 'border-black bg-neutral-50 dark:bg-neutral-800 ring-1 ring-black' : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:border-neutral-400'
                          }`}>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-neutral-900 dark:text-neutral-100">{w.name}</p>
                              <p className="text-xs text-neutral-400 dark:text-neutral-500 capitalize mt-0.5">{w.type} · {w.caliber}</p>
                            </div>
                            <span className="shrink-0 text-xs bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 px-2 py-0.5 rounded-full">{w.caliber}</span>
                          </div>
                          <div className="flex items-center gap-2 text-sm">
                            <span className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] ${selected ? 'bg-black text-white border-black' : 'border-neutral-300 dark:border-neutral-600 text-transparent'}`}>✓</span>
                            <span className={selected ? 'text-neutral-900 dark:text-neutral-100 font-medium' : 'text-neutral-400 dark:text-neutral-500'}>
                              {selected ? 'In your range bag' : 'Add to range bag'}
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
                </Reveal>
                <Reveal delay={120}>
                  <p className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">3 · Ammo</p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-3">Filtered to the calibers of your guns{selectedWeapons.length === 0 ? ' — pick a gun above to narrow it down' : ''}.</p>
                  {selectedRange && selectedRange.ruleTags.length > 0 && (() => {
                    const packedRuleConflicts = rows
                      .filter((r) => r.quantity > 0)
                      .map((r) => {
                        const t = ammoTypes.find((x) => x.id === r.ammoTypeId)
                        if (!t) return null
                        const warns = checkAmmoAgainstRangeRules(t, selectedRange.ruleTags)
                        return warns.length > 0 ? { name: t.name, warns } : null
                      })
                      .filter((x): x is { name: string; warns: string[] } => x !== null)
                    if (packedRuleConflicts.length === 0) return null
                    return (
                      <div className="mb-3 rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                        <p className="font-semibold">Heads up — {selectedRange.name} ammo rules</p>
                        <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                          {packedRuleConflicts.map((c) => `${c.name} (${c.warns.join(', ')})`).join(' · ')}. Double-check before heading out — you can still pack it if allowed.
                        </p>
                      </div>
                    )
                  })()}
                  <div>
                  {ammoStepTypes.length === 0 ? (
                    <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-2">
                      {bagCalibers.size > 0
                        ? 'No ammo in storage matches the calibers of the weapons in your range bag.'
                        : 'No rounds in storage — add inventory on the Ammo tab first.'}
                    </p>
                  ) : (
                <div className="flex flex-col gap-2">
                      {ammoStepTypes.map(t => {
                        const row = rows.find(r => r.ammoTypeId === t.id)
                        const inCart = !!row
                        const qty = row?.quantity ?? 0
                        const avail = availableFor(t.id)
                        const over = qty > avail
                        const ruleWarnings = selectedRange ? checkAmmoAgainstRangeRules(t, selectedRange.ruleTags) : []
                        return (
                          <div key={t.id}
                            onClick={() => { if (!inCart) toggleAmmo(t.id) }}
                            className={`rounded-xl border p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                              inCart
                                ? ruleWarnings.length > 0
                                  ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                                  : 'border-black bg-neutral-50 dark:bg-neutral-800'
                                : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:border-neutral-400'
                            }`}>
                            <div>
                              <p className="font-semibold text-neutral-900 dark:text-neutral-100">{t.name}</p>
                              <div className="flex items-center gap-2 mt-1 flex-wrap">
                                <span className={`text-xs px-2 py-0.5 rounded-full ${over ? 'bg-red-100 text-red-700' : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'}`}>{t.caliber}</span>
                                <span className={`text-xs ${over ? 'text-red-500' : 'text-neutral-400 dark:text-neutral-500'}`}>{avail.toLocaleString()} in storage</span>
                                {ruleWarnings.map((w) => (
                                  <span key={w} className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                    ⚠ {w}
                                  </span>
                                ))}
                              </div>
                            </div>
                            {inCart ? (
                              <div className="flex items-center gap-3 anim-lift" onClick={e => e.stopPropagation()}>
                                <QuickAdd rounds={qty} cap={avail}
                                  onChange={(n) => setAmmoQty(t.id, n)}
                                  onStep={(d) => stepAmmo(t.id, d)}
                                  steps={[5, 10, 50, 100]} step={1} inline />
                                <button type="button" onClick={() => toggleAmmo(t.id)} title="Remove"
                                  className="w-9 h-9 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-400 dark:text-neutral-500 hover:text-red-500 hover:border-red-200 cursor-pointer">×</button>
                              </div>
                            ) : (
                              <span className="text-sm text-neutral-400 dark:text-neutral-500">Add</span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
                </Reveal>

                <Reveal delay={180}>
                  <p className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">4 · Gear, Mags &amp; Essentials</p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-3">Pick magazines, rotation gear/holsters, and range essentials to bring.</p>

                  {selectedWeapons.length > 0 && (
                    <div className="flex flex-col gap-3 mb-4">
                      {weapons.filter(w => selectedWeapons.includes(w.id)).map(w => {
                        const wMags = gearSummary.magazinesByWeaponId[w.id] ?? []
                        const wAccs = gearSummary.accessoriesByWeaponId[w.id] ?? []
                        const mountedAccs = wAccs.filter(a => a.mounted !== false)
                        const unmountedAccs = wAccs.filter(a => a.mounted === false)
                        const dueEvals = evalWeaponSchedules(w, firingTotals[w.id] ?? 0, maintSummary[w.id]).filter(e => e.isDue)

                        return (
                          <div key={w.id} className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 min-w-0">
                                <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{w.name}</p>
                                <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400">{w.caliber}</span>
                              </div>
                              {dueEvals.length > 0 && (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                  Maintenance due ({dueEvals.length})
                                </span>
                              )}
                            </div>

                            {/* Magazines */}
                            <div>
                              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1.5">Magazines</p>
                              {wMags.length === 0 ? (
                                <p className="text-xs text-neutral-400 dark:text-neutral-500">No magazines tracked for this weapon yet.</p>
                              ) : (
                                <div className="space-y-1.5">
                                  {wMags.map(m => {
                                    const qty = magQtyById[m.id] ?? 0
                                    const label = formatMagazineLabel(m)
                                    return (
                                      <div key={m.id} className="flex items-center justify-between gap-3 rounded-lg bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
                                        <div className="min-w-0">
                                          <p className="text-sm text-neutral-800 dark:text-neutral-200 truncate">
                                            <span className="tabular-nums font-semibold">{qty} of {m.quantity}</span>
                                            <span className="text-neutral-400 dark:text-neutral-500"> · </span>
                                            <span>{label}</span>
                                          </p>
                                          {m.notes && <p className="text-xs text-neutral-400 dark:text-neutral-500 truncate">{m.notes}</p>}
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => stepMagQty(m, -1)}
                                            disabled={qty <= 0}
                                            className="w-7 h-7 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-35 cursor-pointer"
                                            aria-label={`Decrease ${label}`}
                                          >
                                            −
                                          </button>
                                          <span className="w-6 text-center text-sm tabular-nums font-semibold text-neutral-900 dark:text-neutral-100">{qty}</span>
                                          <button
                                            type="button"
                                            onClick={() => stepMagQty(m, 1)}
                                            disabled={qty >= m.quantity}
                                            className="w-7 h-7 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-35 cursor-pointer"
                                            aria-label={`Increase ${label}`}
                                          >
                                            +
                                          </button>
                                        </div>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}
                            </div>

                            {/* Mounted Gear (read-only confirmation pills) */}
                            {mountedAccs.length > 0 && (
                              <div>
                                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1.5">Mounted gear</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {mountedAccs.map(a => (
                                    <span key={a.id} className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                                      <span>{a.name}</span>
                                      {a.batteryType && <span className="text-[10px] text-neutral-400 dark:text-neutral-500">({a.batteryType})</span>}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Unmounted / Rotation Gear (toggleable checkboxes) */}
                            {unmountedAccs.length > 0 && (
                              <div>
                                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1.5">Rotation gear &amp; holsters</p>
                                <div className="flex flex-col gap-1.5">
                                  {unmountedAccs.map(a => {
                                    const checked = selectedAccIds.includes(a.id)
                                    const meta = getAccessoryCategoryMeta(a.category)
                                    return (
                                      <label key={a.id} className="flex items-center gap-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => toggleAccId(a.id)}
                                          className="w-4 h-4 rounded accent-black dark:accent-white cursor-pointer"
                                        />
                                        <span className="text-sm text-neutral-800 dark:text-neutral-200 flex-1 truncate">{a.name}</span>
                                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${meta.chipClass}`}>{meta.badge}</span>
                                      </label>
                                    )
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Unassigned / Safe Gear (optional) */}
                  {gearSummary.unassignedAccessories.length > 0 && (
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 mb-4">
                      <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Safe / Shared Gear</p>
                      <div className="flex flex-col gap-1.5">
                        {gearSummary.unassignedAccessories.map(a => {
                          const checked = selectedAccIds.includes(a.id)
                          const meta = getAccessoryCategoryMeta(a.category)
                          return (
                            <label key={a.id} className="flex items-center gap-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAccId(a.id)}
                                className="w-4 h-4 rounded accent-black dark:accent-white cursor-pointer"
                              />
                              <span className="text-sm text-neutral-800 dark:text-neutral-200 flex-1 truncate">{a.name}</span>
                              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${meta.chipClass}`}>{meta.badge}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* Range Essentials */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
                    <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Range Essentials</p>
                    <div className="flex flex-wrap gap-2 mb-3">
                      {DEFAULT_RANGE_ESSENTIALS.map(preset => {
                        const active = selectedEssentials.some(e => e.id === preset.id)
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => toggleEssentialPreset(preset)}
                            className={`text-xs px-3 py-1.5 rounded-full border transition-colors cursor-pointer ${
                              active
                                ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white font-medium'
                                : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-300 dark:border-neutral-600 hover:border-neutral-500'
                            }`}
                          >
                            {active ? '✓ ' : '+ '}{preset.label}
                          </button>
                        )
                      })}
                      {selectedEssentials
                        .filter(e => !DEFAULT_RANGE_ESSENTIALS.some(p => p.id === e.id))
                        .map(custom => (
                          <span
                            key={custom.id}
                            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full bg-black text-white dark:bg-white dark:text-black font-medium"
                          >
                            <span>✓ {custom.label}</span>
                            <button
                              type="button"
                              onClick={() => removeEssential(custom.id)}
                              className="opacity-70 hover:opacity-100 cursor-pointer leading-none"
                              aria-label={`Remove ${custom.label}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Add custom item (e.g. Shot timer, IFAK)…"
                        value={customEssentialText}
                        onChange={e => setCustomEssentialText(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            addCustomEssential()
                          }
                        }}
                        className="flex-1 px-3 py-2 text-sm border border-neutral-300 dark:border-neutral-600 rounded-lg bg-white dark:bg-neutral-900"
                      />
                      <button
                        type="button"
                        onClick={addCustomEssential}
                        disabled={!customEssentialText.trim()}
                        className="px-3 py-2 text-xs font-medium rounded-lg border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
                      >
                        + Add
                      </button>
                    </div>
                  </div>
                </Reveal>

                {error && <p className="text-red-500 text-sm">{error}</p>}

                <div className="mt-2">
                  <div className="flex justify-between text-sm mb-2">
                    <span className="font-medium text-neutral-700 dark:text-neutral-300">Total packed</span>
                    <span className="tabular-nums font-bold text-neutral-900 dark:text-neutral-100">{packedTotal.toLocaleString()} rds</span>
                  </div>
                  <button type="button" onClick={() => {
                    const err = validatePack()
                    if (err) { setError(err); return }
                    setError('')
                    setStep(2)
                  }}
                    className="w-full px-4 py-3 bg-black text-white rounded-xl text-base font-semibold hover:opacity-80 cursor-pointer">
                    Review pack →
                  </button>
                </div>
              </div>
            )}
            {step === 2 && (
              <div key="step-2" className="flex flex-col gap-4 anim-stagger-children">
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Where to</p>
                    <button type="button" onClick={() => setStep(1)}
                      className="text-xs text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 cursor-pointer">Edit</button>
                  </div>
                  <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{note !== '' ? `“${note}”` : 'Untitled range day'}</p>
                </div>
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Weapons</p>
                  {selectedWeapons.length === 0 ? (
                    <p className="text-sm text-neutral-400 dark:text-neutral-500">No weapons selected</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {weapons.filter(w => selectedWeapons.includes(w.id)).map(w => (
                        <span key={w.id} className="inline-flex items-center gap-2 px-3 py-1.5 bg-neutral-100 dark:bg-neutral-800 rounded-full text-sm">
                          <span className="font-medium text-neutral-800 dark:text-neutral-200">{w.name}</span>
                          <span className="text-xs text-neutral-400 dark:text-neutral-500">{w.caliber}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Ammo</p>
                  {rows.filter(r => r.quantity > 0).length === 0 ? (
                    <p className="text-sm text-neutral-400 dark:text-neutral-500">No ammo packed</p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {rows.filter(r => r.quantity > 0).map(r => {
                        const t = ammoTypes.find(x => x.id === r.ammoTypeId)
                        return (
                          <div key={r.ammoTypeId} className="flex justify-between text-sm">
                            <span className="text-neutral-700 dark:text-neutral-300 truncate">{t?.name ?? `Type #${r.ammoTypeId}`} <span className="text-neutral-400 dark:text-neutral-500">· {t?.caliber ?? ''}</span></span>
                            <span className="tabular-nums font-semibold text-neutral-900 dark:text-neutral-100 ml-2 shrink-0">{r.quantity.toLocaleString()} rds</span>
                          </div>
                        )
                      })}
                      <div className="flex justify-between text-sm border-t border-neutral-100 dark:border-neutral-800 pt-1.5 mt-1">
                        <span className="font-medium text-neutral-700 dark:text-neutral-300">Total</span>
                        <span className="tabular-nums font-bold text-neutral-900 dark:text-neutral-100">{rows.filter(r => r.quantity > 0).reduce((s, r) => s + r.quantity, 0).toLocaleString()} rds</span>
                      </div>
                    </div>
                  )}
                </div>
                {(() => {
                  const plan = buildRangeGearPlan()
                  const rotationGear = plan.accessories.filter(a => !a.mounted)
                  const hasGear = plan.magazines.length > 0 || rotationGear.length > 0 || plan.essentials.length > 0
                  if (!hasGear) return null
                  return (
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 space-y-2.5">
                      <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Gear, Mags &amp; Essentials</p>
                      {plan.magazines.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[11px] font-medium text-neutral-400 dark:text-neutral-500 uppercase">Magazines</p>
                          {plan.magazines.map(m => {
                            const w = weapons.find(x => x.id === m.weaponId)
                            return (
                              <div key={m.magazineId} className="flex justify-between text-sm">
                                <span className="text-neutral-700 dark:text-neutral-300 truncate">
                                  {m.label}{w ? <span className="text-neutral-400 dark:text-neutral-500"> · {w.name}</span> : null}
                                </span>
                                <span className="tabular-nums font-semibold text-neutral-900 dark:text-neutral-100 ml-2 shrink-0">×{m.quantity}</span>
                              </div>
                            )
                          })}
                        </div>
                      )}
                      {rotationGear.length > 0 && (
                        <div>
                          <p className="text-[11px] font-medium text-neutral-400 dark:text-neutral-500 uppercase mb-1">Rotation Gear</p>
                          <div className="flex flex-wrap gap-1.5">
                            {rotationGear.map(a => (
                              <span key={a.accessoryId} className="text-xs px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">{a.name}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {plan.essentials.length > 0 && (
                        <div>
                          <p className="text-[11px] font-medium text-neutral-400 dark:text-neutral-500 uppercase mb-1">Essentials</p>
                          <div className="flex flex-wrap gap-1.5">
                            {plan.essentials.map(e => (
                              <span key={e.id} className="text-xs px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">{e.label}</span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })()}
                {error && <p className="text-red-500 text-sm">{error}</p>}
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setStep(1)}
                    className="px-4 py-2 rounded-lg text-sm cursor-pointer bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700">
                    ← Back
                  </button>
                  <button type="button" onClick={() => void doStage()} disabled={submitting}
                    className="flex-1 px-4 py-2 rounded-lg text-sm cursor-pointer bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40">
                    {initial?.id != null ? 'Save changes' : 'Stage for later'}
                  </button>
                  <button type="button" onClick={() => setShowRecap(true)} disabled={submitting}
                    className="flex-1 px-4 py-2 bg-black text-white rounded-lg text-sm hover:opacity-80 cursor-pointer disabled:opacity-40">
                    Start range day
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </main>
      {showRecap && (
        <RecapSheet
          title={note !== '' ? `“${note}”` : 'Untitled range day'}
          dateLine="Today"
          guns={weapons.filter(w => selectedWeapons.includes(w.id)).map(w => ({ name: w.name, sub: w.caliber }))}
          ammoLines={rows.filter(r => r.quantity > 0).map(r => {
            const t = ammoTypes.find(x => x.id === r.ammoTypeId)
            return { name: t?.name ?? `Type #${r.ammoTypeId}`, sub: t?.caliber, qty: `${r.quantity.toLocaleString()} rds` }
          })}
          total={`${rows.filter(r => r.quantity > 0).reduce((s, r) => s + r.quantity, 0).toLocaleString()} rds`}
          busy={submitting}
          error={error}
          onConfirm={() => void doStart()}
          onCancel={() => { setError(''); setShowRecap(false) }}
          onEdit={() => { setError(''); setShowRecap(false) }}
        />
      )}
    </div>
  )
}

// ── Ammo Type Manager ─────────────────────────────────────────────────────

function AmmoTypeManager({ ammoTypes, onRefresh }: {
  ammoTypes: AmmoType[]; onRefresh: () => void
}) {
  const confirmDialog = useConfirm()
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editData, setEditData] = useState<Partial<AmmoType>>({})
  const [error, setError] = useState('')

  const startEdit = (t: AmmoType) => { setEditingId(t.id); setEditData({ name: t.name, caliber: t.caliber, grain: t.grain, brand: t.brand, description: t.description }) }

  const saveEdit = async () => {
    if (editingId == null) return
    const res = await apiFetch(`/ammo/types/${editingId}`, {
      method: 'PATCH',
      body: JSON.stringify(editData),
    })
    if (!res.ok) { const d = await res.json(); setError(d.error || 'Error'); return }
    setEditingId(null)
    onRefresh()
  }

  const deleteType = async (id: number) => {
    const ok = await confirmDialog({
      title: 'Delete ammo type?',
      message: 'This removes the ammo type from your catalog.',
      confirmLabel: 'Delete',
    })
    if (!ok) return
    const res = await apiFetch(`/ammo/types/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const d = await res.json()
      alert(d.error || 'Cannot delete')
      return
    }
    onRefresh()
  }

  if (ammoTypes.length === 0) {
    return <p className="text-sm text-neutral-500 dark:text-neutral-400">No ammo types yet.</p>
  }

  return (
    <div className="overflow-x-auto">
      {error && <p className="text-red-500 text-sm mb-2">{error}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-neutral-200 dark:border-neutral-700 text-left text-neutral-500 dark:text-neutral-400">
            <th className="py-2 pr-4">Name</th>
            <th className="py-2 pr-4">Caliber</th>
            <th className="py-2 pr-4">Grain</th>
            <th className="py-2 pr-4">Brand</th>
            <th className="py-2"></th>
          </tr>
        </thead>
        <tbody>
          {ammoTypes.map(t => (
            <tr key={t.id} className="border-b border-neutral-100 dark:border-neutral-800 last:border-0">
              {editingId === t.id ? (
                <>
                  <td className="py-2 pr-4"><input value={editData.name ?? ''} onChange={e => setEditData(d => ({ ...d, name: e.target.value }))} className="px-2 py-1 border rounded text-sm w-full" /></td>
                  <td className="py-2 pr-4 min-w-[160px]"><CaliberSelect value={editData.caliber ?? ''} onChange={v => setEditData(d => ({ ...d, caliber: v }))} /></td>
                  <td className="py-2 pr-4"><input type="number" value={editData.grain ?? ''} onChange={e => setEditData(d => ({ ...d, grain: e.target.value ? Number(e.target.value) : null }))} className="px-2 py-1 border rounded text-sm w-20" /></td>
                  <td className="py-2 pr-4"><input value={editData.brand ?? ''} onChange={e => setEditData(d => ({ ...d, brand: e.target.value || null }))} className="px-2 py-1 border rounded text-sm w-24" /></td>
                  <td className="py-2 flex gap-2">
                    <button onClick={saveEdit} className="text-xs px-2 py-1 bg-black text-white rounded cursor-pointer hover:opacity-80">Save</button>
                    <button onClick={() => setEditingId(null)} className="text-xs px-2 py-1 border rounded cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800">Cancel</button>
                  </td>
                </>
              ) : (
                <>
                  <td className="py-2 pr-4 font-medium">{t.name}</td>
                  <td className="py-2 pr-4 text-neutral-500 dark:text-neutral-400">{t.caliber}</td>
                  <td className="py-2 pr-4 text-neutral-500 dark:text-neutral-400">{t.grain ?? '—'}</td>
                  <td className="py-2 pr-4 text-neutral-500 dark:text-neutral-400">{t.brand ?? '—'}</td>
                  <td className="py-2 flex gap-2">
                    <button onClick={() => startEdit(t)} className="text-xs px-2 py-1 border rounded cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800">Edit</button>
                    <button onClick={() => deleteType(t.id)} className="text-xs px-2 py-1 border border-red-200 text-red-600 rounded cursor-pointer hover:bg-red-50">Delete</button>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Transaction History ───────────────────────────────────────────────────

function TransactionHistory({ ammoTypes }: { ammoTypes: AmmoType[] }) {
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [filterType, setFilterType] = useState('')
  const [filterAmmoTypeId, setFilterAmmoTypeId] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (filterType) params.set('type', filterType)
    if (filterAmmoTypeId) params.set('ammoTypeId', filterAmmoTypeId)
    const res = await apiFetch(`/ammo/transactions?${params}`)
    if (res.ok) setTransactions(await res.json())
    setLoading(false)
  }, [filterType, filterAmmoTypeId])

  useEffect(() => { load() }, [load])

  const loadEntries = async (id: number) => {
    if (expandedId === id) { setExpandedId(null); return }
    const res = await apiFetch(`/ammo/transactions/${id}`)
    if (res.ok) {
      const tx = await res.json()
      setTransactions(prev => prev.map(t => t.id === id ? { ...t, entries: tx.entries } : t))
    }
    setExpandedId(id)
  }

  const typeForId = (id: number) => ammoTypes.find(t => t.id === id)?.name ?? `Type #${id}`

  return (
    <div>
      <div className="flex gap-3 mb-4 flex-wrap">
        <select value={filterType} onChange={e => setFilterType(e.target.value)}
          className="px-3 py-1.5 border rounded-lg text-sm bg-white dark:bg-neutral-900">
          <option value="">All types</option>
          {['acquisition', 'expenditure', 'adjustment', 'transfer', 'range_day_start', 'range_day_end'].map(t => (
            <option key={t} value={t}>{txLabel(t)}</option>
          ))}
        </select>
        <select value={filterAmmoTypeId} onChange={e => setFilterAmmoTypeId(e.target.value)}
          className="px-3 py-1.5 border rounded-lg text-sm bg-white dark:bg-neutral-900">
          <option value="">All ammo types</option>
          {ammoTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      {loading ? (
        <p className="text-neutral-400 dark:text-neutral-500 text-sm">Loading...</p>
      ) : transactions.length === 0 ? (
        <p className="text-neutral-400 dark:text-neutral-500 text-sm">No transactions yet.</p>
      ) : (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm divide-y divide-neutral-100 dark:divide-neutral-800">
          {transactions.map(tx => {
            const expanded = expandedId === tx.id
            return (
              <HistoryRow key={tx.id}
                date={new Date(tx.occurredAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                chip={<TxChip type={tx.type} />}
                title={tx.note ?? txLabel(tx.type)}
                expanded={expanded}
                onToggle={() => loadEntries(tx.id)}
              >
                {tx.entries && (
                  <div className="space-y-1">
                    {tx.entries.filter(e => !e.isBalancing).map(e => (
                      <div key={e.id} className="flex items-center gap-2 text-sm">
                        <span className="text-neutral-500 dark:text-neutral-400">{typeForId(e.ammoTypeId)}</span>
                        <span className={e.quantity > 0 ? 'text-green-700 font-medium' : 'text-red-600 font-medium'}>
                          {e.quantity > 0 ? `+${e.quantity}` : e.quantity}
                        </span>
                        <span className="text-neutral-400 dark:text-neutral-500 text-xs">[{e.location}]</span>
                      </div>
                    ))}
                    {tx.price != null && (
                      <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                        Price: ${(tx.price / 100).toFixed(2)}{tx.vendor ? ` · ${tx.vendor}` : ''}
                      </div>
                    )}
                  </div>
                )}
              </HistoryRow>
            )
          })}
        </div>
      )}
    </div>
  )
}

function relativeTime(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime())
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

// Ticking clock for "Xm ago" labels. Display-only: it just re-renders, no API
// traffic, and all math derives from server-persisted occurredAt timestamps,
// so a refresh or phone restart self-corrects on the next fetch.
function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

function PprCalculatorModal({ onClose }: { onClose: () => void }) {
  const [roundsStr, setRoundsStr] = useState('')
  const [totalStr, setTotalStr] = useState('')
  const roundsRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    roundsRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rounds = Number(roundsStr.replace(/,/g, '').trim())
  const total = Number(totalStr.replace(/[$,\s]/g, '').trim())
  const valid = Number.isFinite(rounds) && Number.isFinite(total) && rounds > 0 && total >= 0
  const ppr = valid ? total / rounds : null
  const headline = ppr == null
    ? '— per round'
    : ppr < 1
      ? `${(ppr * 100).toFixed(1)}¢ per round`
      : `$${ppr.toFixed(2)} per round`
  const detail = ppr == null
    ? 'Enter rounds + total above'
    : `$${ppr.toFixed(4)} / rd · $${(ppr * 1000).toFixed(2)} per 1000`

  return (
    <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4 anim-backdrop"
      onClick={onClose}>
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl shadow-xl max-w-sm w-full p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 anim-sheet"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">Price per Round</h3>
          <button onClick={onClose} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer">×</button>
        </div>
        <label className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1">Rounds</label>
        <input ref={roundsRef} type="text" inputMode="numeric" placeholder="e.g. 1000"
          value={roundsStr} onChange={e => setRoundsStr(e.target.value)}
          className="w-full px-4 py-3 border rounded-xl text-lg tabular-nums mb-4" />
        <label className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1">Total cost</label>
        <input type="text" inputMode="decimal" placeholder="e.g. 45.99"
          value={totalStr} onChange={e => setTotalStr(e.target.value)}
          className="w-full px-4 py-3 border rounded-xl text-lg tabular-nums" />
        <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 p-4 text-center">
          <p className="text-2xl font-bold tabular-nums">{headline}</p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums mt-1">{detail}</p>
        </div>
        <button type="button" onClick={() => { setRoundsStr(''); setTotalStr(''); roundsRef.current?.focus() }}
          className="mt-4 w-full px-4 py-2 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">Clear</button>
      </div>
    </div>
  )
}

function fmtDuration(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(mins / 60)
  return h > 0 ? `${h}h ${mins % 60}m` : `${mins}m`
}

// Day-complete summary (openGym FinishSummary): locked sheet after the end
// POST lands — duration/fired/guns/returned tiles, caliber bars, per-gun
// today + lifetime rows, then Nice! back to the dashboard.
function DayCompleteSheet({ note, startedAt, endedAt, strings, weapons, ammoTypes, bag, totals, estimatedAmmoCostCents, pricedRounds, onDone }: {
  note: string | null
  startedAt: string | null
  endedAt: string
  strings: RangeDayString[]
  weapons: Weapon[]
  ammoTypes: AmmoType[]
  bag: BagItem[]
  totals: Record<number, number>
  estimatedAmmoCostCents?: number | null
  pricedRounds?: number
  onDone: () => void
}) {
  const typeById = new Map(ammoTypes.map(t => [t.id, t]))
  const totalFired = strings.reduce((s, x) => s + x.rounds, 0)
  const returned = bag.reduce((s, b) => s + b.inBag, 0)
  const firedGuns = [...new Set(strings.map(s => s.weaponId))]
  const byGun = firedGuns.map(id => ({
    id,
    name: weapons.find(w => w.id === id)?.name ?? `Gun #${id}`,
    today: strings.filter(s => s.weaponId === id).reduce((s, x) => s + x.rounds, 0),
    lifetime: totals[id] ?? 0,
  })).sort((a, b) => b.today - a.today)
  const byCaliber = (() => {
    const map = new Map<string, number>()
    for (const s of strings) {
      const cal = typeById.get(s.ammoTypeId)?.caliber ?? 'Unknown'
      map.set(cal, (map.get(cal) ?? 0) + s.rounds)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  })()
  const maxCal = Math.max(...byCaliber.map(([, n]) => n), 1)
  const when = new Date(endedAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4 anim-backdrop">
      <div className="bg-[var(--card)] text-[var(--fg)] rounded-t-2xl sm:rounded-2xl border-t sm:border border-[var(--border)] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 max-w-sm w-full max-h-[85dvh] overflow-y-auto anim-sheet">
        <div className="text-center">
          <div className="flex justify-center text-[var(--accent)]"><TabIcon name="range" size={44} /></div>
          <p className="recon-micro text-[var(--accent)] mt-2">● SESSION COMPLETE</p>
          <h3 className="text-lg font-bold tracking-tight text-[var(--fg)] mt-1">Range day complete!</h3>
          <p className="text-sm text-[var(--muted)] mt-0.5">{note ? `“${note}” · ` : ''}{when}</p>
        </div>
        <div className="grid grid-cols-4 gap-2 mt-4 text-center">
          {[
            { label: 'Time', value: startedAt ? fmtDuration(new Date(endedAt).getTime() - new Date(startedAt).getTime()) : '–' },
            { label: 'Fired', value: totalFired.toLocaleString() },
            { label: 'Guns', value: `${firedGuns.length}` },
            { label: 'Back', value: returned.toLocaleString() },
          ].map(t => (
            <div key={t.label} className="rounded-xl border border-[var(--border)] bg-[var(--well)] px-1 py-2.5">
              <p className="recon-micro">{t.label}</p>
              <p className="font-mono text-base font-bold tabular-nums text-[var(--fg)] mt-0.5">{t.value}</p>
            </div>
          ))}
        </div>
        {estimatedAmmoCostCents != null && (
          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--well)] px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <p className="recon-micro">Est. ammo cost</p>
              <span className="relative inline-flex items-center group">
                <button
                  type="button"
                  aria-label="How estimated ammo cost is calculated"
                  className="inline-flex items-center justify-center w-4 h-4 rounded-full border border-[var(--border)] text-[10px] font-bold text-[var(--subtle)] hover:text-[var(--fg)] hover:border-[var(--muted)] cursor-help focus:outline-none"
                >
                  i
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-52 rounded-lg bg-[var(--fg)] text-[var(--bg)] text-[11px] leading-snug font-normal normal-case tracking-normal px-2.5 py-2 shadow-lg z-20"
                >
                  {pricedRounds != null && pricedRounds < totalFired
                    ? `Locked at your average round cost when shot (${pricedRounds.toLocaleString()} of ${totalFired.toLocaleString()} rds had pricing). Later purchases won't change this.`
                    : 'Locked at your average round cost when shot. Adding cheaper or free rounds later won’t change this.'}
                </span>
              </span>
            </div>
            <p className="font-mono text-lg font-bold tabular-nums text-[var(--fg)]">
              ~${(estimatedAmmoCostCents / 100).toFixed(2)}
            </p>
          </div>
        )}
        {byCaliber.length > 0 && (
          <div className="mt-4">
            <p className="recon-micro mb-1.5">What you just shot</p>
            <div className="flex flex-col gap-1.5">
              {byCaliber.map(([cal, n]) => (
                <div key={cal}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-[var(--fg)] truncate">{cal}</span>
                    <span className="font-mono text-sm font-semibold tabular-nums text-[var(--fg)] shrink-0">{n.toLocaleString()}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--well)] mt-1 overflow-hidden">
                    <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(4, Math.round((n / maxCal) * 100))}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-4">
          <p className="recon-micro mb-1.5">Per gun</p>
          {byGun.length === 0 ? (
            <p className="text-sm text-[var(--subtle)]">No shots logged this time.</p>
          ) : (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--well)] divide-y divide-[var(--border)]">
              {byGun.map(g => (
                <div key={g.id} className="flex items-baseline justify-between gap-2 px-3 py-2">
                  <span className="text-sm font-medium text-[var(--fg)] truncate">{g.name}</span>
                  <span className="font-mono text-xs text-[var(--muted)] tabular-nums shrink-0">
                    {g.today.toLocaleString()} today{g.lifetime > 0 ? ` · ${g.lifetime.toLocaleString()} all-time` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <button onClick={onDone}
          className="mt-5 w-full px-4 py-2.5 bg-[var(--accent)] text-[var(--accent-fg)] rounded-xl text-sm font-bold hover:opacity-90 active:scale-[0.99] transition cursor-pointer">
          Done
        </button>
      </div>
    </div>
  )
}

function ConfirmEndModal({ bag, gunLoaded = [], strings, weapons, ammoTypes, rangeGear, onConfirm, onCancel }: {
  bag: BagItem[]
  gunLoaded?: GunLoaded[]
  strings: RangeDayString[]
  weapons: Weapon[]
  ammoTypes: AmmoType[]
  rangeGear?: RangeDayGearPlan | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(() => new Set())
  const toggleCheck = (key: string) => {
    setCheckedKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const remainingByAmmo = new Map<number, { inBag: number; inGun: number }>()
  for (const b of bag) {
    if (b.inBag > 0) {
      const cur = remainingByAmmo.get(b.ammoTypeId) ?? { inBag: 0, inGun: 0 }
      cur.inBag += b.inBag
      remainingByAmmo.set(b.ammoTypeId, cur)
    }
  }
  for (const g of gunLoaded) {
    if (g.rounds > 0) {
      const cur = remainingByAmmo.get(g.ammoTypeId) ?? { inBag: 0, inGun: 0 }
      cur.inGun += g.rounds
      remainingByAmmo.set(g.ammoTypeId, cur)
    }
  }
  const leftover = [...remainingByAmmo.values()].reduce((s, r) => s + r.inBag + r.inGun, 0)
  const totalAcquired = bag.reduce((s, b) => s + b.acquired, 0)

  const firedByWeapon = new Map<number, Map<number, number>>()
  let totalFired = 0
  for (const s of strings) {
    totalFired += s.rounds
    if (!firedByWeapon.has(s.weaponId)) firedByWeapon.set(s.weaponId, new Map())
    const m = firedByWeapon.get(s.weaponId)!
    m.set(s.ammoTypeId, (m.get(s.ammoTypeId) ?? 0) + s.rounds)
  }

  // Group magazines by weapon for "Nothing Left Behind" pack-up summary
  const magsByWeapon = new Map<number, { total: number; items: RangeDayGearPlan['magazines'] }>()
  for (const m of (rangeGear?.magazines ?? []).filter(x => x.quantity > 0)) {
    const cur = magsByWeapon.get(m.weaponId) ?? { total: 0, items: [] }
    cur.total += m.quantity
    cur.items.push(m)
    magsByWeapon.set(m.weaponId, cur)
  }
  const mountedByWeapon = new Map<number, string[]>()
  for (const a of (rangeGear?.accessories ?? []).filter(x => x.mounted && x.weaponId != null)) {
    const list = mountedByWeapon.get(a.weaponId!) ?? []
    list.push(a.name)
    mountedByWeapon.set(a.weaponId!, list)
  }
  const rotationGear = (rangeGear?.accessories ?? []).filter(a => !a.mounted)
  const essentials = rangeGear?.essentials ?? []

  const packUpItems: { key: string; label: string; sub?: string }[] = []
  for (const w of weapons) {
    const mountedNames = mountedByWeapon.get(w.id)
    packUpItems.push({
      key: `weapon:${w.id}`,
      label: w.name,
      sub: mountedNames?.length ? `Mounted: ${mountedNames.join(' · ')}` : w.caliber,
    })
  }
  for (const [ammoTypeId, rem] of remainingByAmmo.entries()) {
    const totalRem = rem.inBag + rem.inGun
    if (totalRem <= 0) continue
    const t = ammoTypes.find(a => a.id === ammoTypeId)
    const parts: string[] = []
    if (t?.caliber) parts.push(t.caliber)
    if (rem.inGun > 0) parts.push(`${rem.inGun.toLocaleString()} still loaded`)
    parts.push('Returning to storage')
    packUpItems.push({
      key: `ammo:${ammoTypeId}`,
      label: `${t?.name ?? `Type #${ammoTypeId}`} · ${totalRem.toLocaleString()} rds`,
      sub: parts.join(' · '),
    })
  }
  for (const [wid, group] of magsByWeapon.entries()) {
    const w = weapons.find(x => x.id === wid)
    const breakdown = group.items.map(m => `${m.quantity}× ${m.label}`).join(', ')
    packUpItems.push({
      key: `mags:${wid}`,
      label: `${group.total} mag${group.total === 1 ? '' : 's'} for ${w?.name ?? `Weapon #${wid}`}`,
      sub: breakdown,
    })
  }
  for (const a of rotationGear) {
    const w = a.weaponId != null ? weapons.find(x => x.id === a.weaponId) : null
    packUpItems.push({
      key: `acc:${a.accessoryId}`,
      label: a.name,
      sub: w ? `${getAccessoryCategoryMeta(a.category).label} · ${w.name}` : getAccessoryCategoryMeta(a.category).label,
    })
  }
  for (const e of essentials) {
    packUpItems.push({
      key: `ess:${e.id}`,
      label: e.label,
    })
  }

  const allPackedUp = packUpItems.length > 0 && checkedKeys.size === packUpItems.length

  return (
    <div className="fixed inset-0 bg-black/55 flex items-end sm:items-center justify-center z-50 p-0 sm:p-4 anim-backdrop">
      <div className="bg-[var(--card)] text-[var(--fg)] rounded-t-2xl sm:rounded-2xl shadow-xl border-t sm:border border-[var(--border)] max-w-lg w-full max-h-[85dvh] overflow-y-auto p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 anim-sheet">
        <h3 className="text-lg font-bold tracking-tight text-[var(--fg)] mb-1">End Range Day</h3>
        <p className="text-sm text-[var(--muted)] mb-3">
          Any ammo left in the bag (<span className="font-mono font-semibold text-[var(--fg)] tabular-nums">{leftover}</span> rounds) will be returned to storage.
          Rounds already fired are recorded as expended.
        </p>

        <div className="border border-[var(--border)] bg-[var(--well)] rounded-xl divide-y divide-[var(--border)] max-h-56 overflow-y-auto">
          <div className="px-3 py-2 flex justify-between text-sm">
            <span className="font-medium text-[var(--muted)]">Fired this session</span>
            <span className="font-mono font-bold tabular-nums text-[var(--fg)]">{totalFired}</span>
          </div>
          {[...firedByWeapon.entries()].map(([weaponId, byType]) => {
            const w = weapons.find(x => x.id === weaponId)
            const weaponTotal = [...byType.values()].reduce((a, b) => a + b, 0)
            return (
              <div key={weaponId} className="px-3 py-2">
                <div className="flex justify-between text-sm">
                  <span className="font-medium text-[var(--fg)]">{w?.name ?? `Weapon #${weaponId}`}</span>
                  <span className="font-mono text-[var(--muted)] tabular-nums">{weaponTotal}</span>
                </div>
                <div className="mt-1 space-y-0.5">
                  {[...byType.entries()].map(([ammoTypeId, rounds]) => {
                    const t = ammoTypes.find(a => a.id === ammoTypeId)
                    return (
                      <div key={ammoTypeId} className="flex justify-between text-xs text-[var(--muted)] pl-3">
                        <span>{t?.name ?? `Type #${ammoTypeId}`}</span>
                        <span className="font-mono tabular-nums">{rounds}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}

          <div className="px-3 py-2 flex justify-between text-sm">
            <span className="font-medium text-[var(--muted)]">Bought this session</span>
            <span className="font-mono font-bold tabular-nums text-[var(--fg)]">{totalAcquired}</span>
          </div>
          {bag.filter(b => b.acquired > 0).map(b => {
            const t = ammoTypes.find(a => a.id === b.ammoTypeId)
            return (
              <div key={b.ammoTypeId} className="px-3 py-1.5 flex justify-between text-xs text-[var(--muted)]">
                <span>{t?.name ?? `Type #${b.ammoTypeId}`}</span>
                <span className="font-mono tabular-nums">{b.acquired}</span>
              </div>
            )
          })}

          <div className="px-3 py-2 flex justify-between text-sm">
            <span className="font-medium text-[var(--muted)]">Returning to storage</span>
            <span className="font-mono font-bold tabular-nums text-[var(--fg)]">{leftover}</span>
          </div>
          {bag.filter(b => b.inBag > 0).map(b => {
            const t = ammoTypes.find(a => a.id === b.ammoTypeId)
            return (
              <div key={b.ammoTypeId} className="px-3 py-1.5 flex justify-between text-xs text-[var(--muted)]">
                <span>{t?.name ?? `Type #${b.ammoTypeId}`}</span>
                <span className="font-mono tabular-nums">{b.inBag}</span>
              </div>
            )
          })}
        </div>

        {packUpItems.length > 0 && (
          <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--well)] p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="recon-micro">
                Pack-Up Check (Nothing Left Behind)
              </p>
              <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                allPackedUp
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'bg-[var(--warn-soft)] text-[var(--warn)]'
              }`}>
                {checkedKeys.size}/{packUpItems.length}{allPackedUp ? ' ✓' : ''}
              </span>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {packUpItems.map(item => {
                const checked = checkedKeys.has(item.key)
                return (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCheck(item.key)}
                      className="mt-0.5 w-4 h-4 rounded accent-[var(--accent)] cursor-pointer shrink-0"
                    />
                    <div className="min-w-0">
                      <p className={`text-sm ${checked ? 'line-through text-[var(--subtle)]' : 'text-[var(--fg)] font-medium'}`}>
                        {item.label}
                      </p>
                      {item.sub && (
                        <p className="text-xs text-[var(--muted)] truncate">{item.sub}</p>
                      )}
                    </div>
                  </label>
                )
              })}
            </div>
          </div>
        )}

        <div className="flex gap-3 mt-4">
          <button type="button" onClick={onCancel}
            className="flex-1 px-4 py-2.5 border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] rounded-xl text-sm font-semibold hover:opacity-90 cursor-pointer transition">Keep shooting</button>
          <button type="button" onClick={onConfirm}
            className="flex-1 px-4 py-2.5 bg-[var(--danger)] text-white rounded-xl text-sm font-bold hover:opacity-90 cursor-pointer transition">End Range Day</button>
        </div>
      </div>
    </div>
  )
}

const QUICK_DRILL_PRESETS = ['Doubles', 'Bill Drill', 'Slow Fire', 'Zero', 'Weak Hand'] as const

type RecentShotConfirm = {
  rounds: number
  stringId?: number
  nonce: number
  undone?: boolean
}

function WeaponRangeCard({ weapon, bag, gunLoaded, strings, onAction, typeForId, lastLoad, onSetLastLoad, deckPosition, recentShot, onUndoShot, onDismissShot, shotCooldownMs = DEFAULT_SHOT_COOLDOWN_MS, primaryPhotoId, onSnapTarget, snappingTarget, activeTarget = 1, lastShotPhotoTarget = null, onOpenPaperwork, nfaDocCount = 0, hasMountedNfa = false, activeDrill = '' }: {
  weapon: Weapon
  bag: BagItem[]
  gunLoaded: GunLoaded[]
  strings: RangeDayString[]
  onAction: (action: 'load' | 'shoot' | 'return', weaponId: number, ammoTypeId: number, rounds: number, note: string) => Promise<string | null>
  typeForId: (id: number) => AmmoType | undefined
  lastLoad: { ammoTypeId: number; quantity: number } | null
  onSetLastLoad: (v: { ammoTypeId: number; quantity: number } | null) => void
  deckPosition?: { index: number; total: number }
  recentShot?: RecentShotConfirm | null
  onUndoShot?: (stringId: number) => Promise<void>
  onDismissShot?: () => void
  shotCooldownMs?: number
  primaryPhotoId?: number | null
  onSnapTarget?: (caption: string, stringId?: number) => void
  snappingTarget?: boolean
  activeTarget?: number
  lastShotPhotoTarget?: number | null
  onOpenPaperwork?: () => void
  nfaDocCount?: number
  hasMountedNfa?: boolean
  activeDrill?: string
}) {
  const [ammoTypeId, setAmmoTypeId] = useState<number>(bag[0]?.ammoTypeId ?? 0)
  const [rounds, setRounds] = useState(0)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [stage, setStage] = useState<'load' | 'shoot'>(
    gunLoaded.some(g => g.weaponId === weapon.id && g.rounds > 0) ? 'shoot' : 'load'
  )
  const [showEndDialog, setShowEndDialog] = useState(false)
  const [showPartial, setShowPartial] = useState(false)
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [adjustLoadOpen, setAdjustLoadOpen] = useState(false)
  const [topOffOpen, setTopOffOpen] = useState(false)
  const [topOffAmmoId, setTopOffAmmoId] = useState<number>(0)
  const [topOffRounds, setTopOffRounds] = useState(0)
  const [undoing, setUndoing] = useState(false)
  const busyRef = useRef(false)
  const holdTimeoutRef = useRef<number | null>(null)
  const holdIntervalRef = useRef<number | null>(null)
  const [pendingAction, setPendingAction] = useState<'load' | 'repeat' | 'topoff' | 'shoot' | 'partial-shoot' | 'return' | null>(null)
  const isBusy = pendingAction !== null
  useNow(30000)

  const stopHoldStep = () => {
    if (holdTimeoutRef.current != null) {
      window.clearTimeout(holdTimeoutRef.current)
      holdTimeoutRef.current = null
    }
    if (holdIntervalRef.current != null) {
      window.clearInterval(holdIntervalRef.current)
      holdIntervalRef.current = null
    }
  }
  useEffect(() => () => stopHoldStep(), [])

  const spinnerIcon = (
    <svg aria-hidden="true" className="w-4 h-4 animate-spin shrink-0" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
      <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )

  const holdingShotConfirm = !!recentShot && !recentShot.undone

  useEffect(() => {
    if (stage === 'load') {
      setTopOffOpen(false)
      if (!bag.some(b => b.ammoTypeId === ammoTypeId)) {
        const matches = bag.filter(b => {
          const t = typeForId(b.ammoTypeId)
          return !!t && t.caliber === weapon.caliber && b.inBag > 0
        })
        setAmmoTypeId(matches.length > 0 ? matches[0].ammoTypeId : 0)
      }
    } else if (stage === 'shoot') {
      const activeLoaded = loaded.find(g => g.ammoTypeId === ammoTypeId)?.rounds ?? 0
      if (loaded.length && (activeLoaded === 0 || !loaded.some(g => g.ammoTypeId === ammoTypeId))) {
        const next = loaded.find(g => g.rounds > 0)
        if (next) setAmmoTypeId(next.ammoTypeId)
      }
    }
  }, [bag, gunLoaded, ammoTypeId, stage])

  const loaded = gunLoaded.filter(g => g.weaponId === weapon.id)
  const hasLoadedRounds = loaded.some(g => g.rounds > 0)
  useEffect(() => {
    if (stage === 'shoot' && !hasLoadedRounds && !holdingShotConfirm) {
      setStage('load')
      setTopOffOpen(false)
    }
  }, [hasLoadedRounds, stage, holdingShotConfirm])
  useEffect(() => {
    if (stage === 'load' && hasLoadedRounds && recentShot?.undone) {
      setStage('shoot')
    }
  }, [hasLoadedRounds, stage, recentShot?.undone])
  const availableMatch = bag.filter(b => {
    const t = typeForId(b.ammoTypeId)
    return !!t && t.caliber === weapon.caliber && b.inBag > 0
  })
  const selectOptions = stage === 'shoot' ? loaded : availableMatch
  const selectedValid = selectOptions.some(o => o.ammoTypeId === ammoTypeId)
  const activeTypeId = selectedValid ? ammoTypeId : (selectOptions[0]?.ammoTypeId ?? 0)
  const autoMatch = availableMatch.length === 1 ? availableMatch[0] : null
  const loadTypeId = autoMatch ? autoMatch.ammoTypeId : activeTypeId
  const inBag = bag.find(b => b.ammoTypeId === loadTypeId)?.inBag ?? 0
  const loadedForAmmo = loaded.find(g => g.ammoTypeId === activeTypeId)?.rounds ?? 0
  const bagForActiveShootAmmo = bag.find(b => b.ammoTypeId === activeTypeId)?.inBag ?? 0
  const cap = stage === 'shoot' ? loadedForAmmo : inBag
  const setRoundsClamped = (n: number) => {
    if (!Number.isFinite(n) || n < 0) setRounds(0)
    else setRounds(Math.min(cap, Math.floor(n)))
  }
  const step = (d: number) => setRoundsClamped(rounds + d)
  const startHoldStep = (d: number) => {
    if (isBusy) return
    stopHoldStep()
    setRounds(prev => Math.max(0, Math.min(cap, prev + d)))
    holdTimeoutRef.current = window.setTimeout(() => {
      holdIntervalRef.current = window.setInterval(() => {
        setRounds(prev => Math.max(0, Math.min(cap, prev + d)))
      }, 85)
    }, 320)
  }

  // Top-off load adjuster (when already in shoot stage)
  const resolvedTopOffId = availableMatch.some(b => b.ammoTypeId === topOffAmmoId)
    ? topOffAmmoId
    : availableMatch.some(b => b.ammoTypeId === activeTypeId)
      ? activeTypeId
      : (availableMatch[0]?.ammoTypeId ?? 0)
  const topOffCap = bag.find(b => b.ammoTypeId === resolvedTopOffId)?.inBag ?? 0
  const setTopOffClamped = (n: number) => {
    if (!Number.isFinite(n) || n < 0) setTopOffRounds(0)
    else setTopOffRounds(Math.min(topOffCap, Math.floor(n)))
  }
  const openTopOff = () => {
    if (topOffOpen) { setTopOffOpen(false); return }
    const preferredId = availableMatch.some(b => b.ammoTypeId === activeTypeId)
      ? activeTypeId
      : (availableMatch[0]?.ammoTypeId ?? 0)
    const avail = bag.find(b => b.ammoTypeId === preferredId)?.inBag ?? 0
    const suggested = lastLoad && lastLoad.ammoTypeId === preferredId
      ? Math.min(lastLoad.quantity, avail)
      : Math.min(15, avail)
    setTopOffAmmoId(preferredId)
    setTopOffRounds(suggested)
    setShowPartial(false)
    setTopOffOpen(true)
  }
  const submitTopOff = async () => {
    if (busyRef.current || !resolvedTopOffId || topOffRounds <= 0 || topOffRounds > topOffCap) return
    setError('')
    busyRef.current = true
    setPendingAction('topoff')
    try {
      const err = await onAction('load', weapon.id, resolvedTopOffId, topOffRounds, '')
      if (err) { setError(err); return }
      onSetLastLoad({ ammoTypeId: resolvedTopOffId, quantity: topOffRounds })
      setTopOffOpen(false)
      setTopOffRounds(0)
    } finally {
      busyRef.current = false
      setPendingAction(null)
    }
  }

  const act = async (action: 'load' | 'shoot' | 'return', useAll = false) => {
    if (busyRef.current) return
    setError('')
    const id = stage === 'load' ? loadTypeId : activeTypeId
    const amount = useAll ? (action === 'load' ? inBag : loadedForAmmo) : rounds
    if (!id) { setError('Select an ammo type'); return }
    if (action === 'load') {
      if (inBag === 0) { setError('No ammo of this type in the bag'); return }
      if (amount <= 0) { setError('Enter a positive round count'); return }
      if (amount > inBag) { setError(`Only ${inBag} in the bag`); return }
    } else {
      if (loadedForAmmo === 0) { setError('Nothing loaded for this ammo'); return }
      if (amount <= 0) { setError('Enter a positive round count'); return }
      if (amount > loadedForAmmo) { setError(`Only ${loadedForAmmo} loaded`); return }
    }
    const effectiveNote = action === 'shoot'
      ? (useAll ? (activeDrill.trim() || '') : (note.trim() || activeDrill.trim() || ''))
      : note
    busyRef.current = true
    setPendingAction(action === 'shoot' && !useAll ? 'partial-shoot' : action)
    try {
      const err = await onAction(action, weapon.id, id, amount, effectiveNote)
      if (err) { setError(err); return }
      if (action === 'load') {
        onSetLastLoad({ ammoTypeId: id, quantity: amount })
        setAdjustLoadOpen(false)
      }
      setRounds(0)
      setNote('')
      setShowPartial(false)
      if (action === 'load') {
        setStage('shoot')
      }
    } finally {
      busyRef.current = false
      setPendingAction(null)
    }
  }
  const repeatLastLoad = async () => {
    if (!lastLoad || repeatQty <= 0 || busyRef.current) return
    setError('')
    busyRef.current = true
    setPendingAction('repeat')
    try {
      const err = await onAction('load', weapon.id, lastLoad.ammoTypeId, repeatQty, '')
      if (err) { setError(err); return }
      if (repeatQty !== lastLoad.quantity) {
        onSetLastLoad({ ammoTypeId: lastLoad.ammoTypeId, quantity: repeatQty })
      }
      setAdjustLoadOpen(false)
      setRounds(0)
      setStage('shoot')
    } finally {
      busyRef.current = false
      setPendingAction(null)
    }
  }
  const handleUndo = async () => {
    if (!recentShot?.stringId || !onUndoShot || undoing) return
    setUndoing(true)
    try {
      await onUndoShot(recentShot.stringId)
    } finally {
      setUndoing(false)
    }
  }
  const endRound = () => {
    if (busyRef.current) return
    const remaining = loaded.filter(g => g.rounds > 0)
    if (remaining.length === 0) { setStage('load'); return }
    setShowEndDialog(true)
  }
  const confirmEndRound = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setPendingAction('return')
    setError('')
    try {
      for (const g of loaded) {
        if (g.rounds <= 0) continue
        const err = await onAction('return', weapon.id, g.ammoTypeId, g.rounds, note)
        if (err) { setError(err); return }
      }
      setShowEndDialog(false)
      setNote('')
      setRounds(0)
      setShowPartial(false)
      setTopOffOpen(false)
      setStage('load')
    } finally {
      busyRef.current = false
      setPendingAction(null)
    }
  }
  const remainingEntries = loaded.filter(g => g.rounds > 0)
  const remainingTotal = remainingEntries.reduce((s, g) => s + g.rounds, 0)
  const firedTotal = strings.filter(s => s.weaponId === weapon.id).reduce((s, x) => s + x.rounds, 0)
  const inventoryItems = (stage === 'load'
    ? availableMatch.map(b => ({ ammoTypeId: b.ammoTypeId, rounds: b.inBag }))
    : loaded.map(g => ({ ammoTypeId: g.ammoTypeId, rounds: g.rounds }))
  ).filter(x => x.rounds > 0)
  const selectedTypeId = stage === 'load' ? loadTypeId : activeTypeId
  const redoAmmo = lastLoad ? typeForId(lastLoad.ammoTypeId) : null
  const redoAvail = lastLoad ? (bag.find(b => b.ammoTypeId === lastLoad.ammoTypeId)?.inBag ?? 0) : 0
  const repeatQty = lastLoad ? Math.min(lastLoad.quantity, redoAvail) : 0
  const hasQuickRepeat = !!lastLoad && repeatQty > 0
  const showLoadAdjuster = adjustLoadOpen || !hasQuickRepeat
  const isSameAsLastLoad = hasQuickRepeat && !!lastLoad && loadTypeId === lastLoad.ammoTypeId && rounds === repeatQty && rounds > 0

  const weaponStrings = strings.filter(s => s.weaponId === weapon.id)
  const lastShot = weaponStrings.length
    ? weaponStrings.reduce((a, b) => (new Date(a.occurredAt) > new Date(b.occurredAt) ? a : b))
    : null
  const loadedAtList = loaded.map(g => g.loadedAt).filter((x): x is string => !!x)
  const lastLoadAt = loadedAtList.length ? loadedAtList.reduce((a, b) => (a > b ? a : b)) : null

  const isHot = (stage === 'shoot' && loadedForAmmo > 0) || holdingShotConfirm
  const displayAmmo = typeForId(stage === 'load' && !showLoadAdjuster && redoAmmo ? redoAmmo.id : selectedTypeId)
  const displayBagForAmmo = stage === 'load'
    ? (!showLoadAdjuster && hasQuickRepeat ? redoAvail : inBag)
    : bagForActiveShootAmmo

  const snapCountdownIcon = (
    <svg width="16" height="16" viewBox="0 0 18 18" className="-rotate-90 shrink-0" aria-hidden="true">
      <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.2" />
      <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray="44" className="snap-ring-run" />
    </svg>
  )

  const targetPhotoBar = onSnapTarget && lastShot ? (
    <button
      type="button"
      onClick={() => onSnapTarget(formatTargetStringCaption(activeTarget, weapon.name, lastShot.rounds), lastShot.id)}
      disabled={isBusy || snappingTarget}
      aria-busy={snappingTarget}
      aria-label={
        snappingTarget
          ? `Saving photo for Target ${activeTarget}`
          : lastShotPhotoTarget != null
            ? `Photo saved for Target ${lastShotPhotoTarget} — tap to snap another`
            : `Snap Target ${activeTarget} Photo`
      }
      className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border font-mono text-[11px] font-bold tracking-[0.02em] active:scale-[0.99] transition-[background-color,border-color,color,transform] duration-150 cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
        snappingTarget
          ? 'bg-[var(--warn-soft)] border-[var(--warn)]/45 text-[var(--warn)]'
          : lastShotPhotoTarget != null
            ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)] anim-pop'
            : 'bg-[var(--well)] hover:bg-[var(--bg)] border-[var(--border)] text-[var(--fg)]'
      }`}
    >
      {snappingTarget ? (
        <>
          {snapCountdownIcon}
          <span>Saving Target {activeTarget}…</span>
        </>
      ) : lastShotPhotoTarget != null ? (
        <>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
            <path d="m9 13 2 2 4-4" />
          </svg>
          <span>T{lastShotPhotoTarget} Photo Saved · Snap Another</span>
        </>
      ) : (
        <>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
            <circle cx="12" cy="13" r="3" />
          </svg>
          <span>Snap Target {activeTarget} Photo</span>
        </>
      )}
    </button>
  ) : null

  return (
    <>
    <div className={`relative overflow-hidden rounded-2xl border bg-[var(--card)] p-4 flex flex-col gap-3 transition-colors ${
      isHot ? 'border-[var(--accent)]/40' : 'border-[var(--border)]'
    }`}>
      {isHot && (
        <div className="absolute top-0 left-0 right-0 h-[3px] bg-[var(--accent)]" aria-hidden="true" />
      )}

      {/* Weapon header */}
      <div className="flex items-start gap-3">
        {primaryPhotoId != null && (
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--well)] shrink-0">
            <AuthImage photoId={primaryPhotoId} variant="thumb" alt={weapon.name} className="w-full h-full object-cover" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-base sm:text-lg font-bold tracking-tight text-[var(--fg)] truncate leading-tight">{weapon.name}</p>
              <p className="font-mono text-[11px] text-[var(--muted)] mt-1 tabular-nums truncate">
                {weapon.caliber}
                <span className="capitalize"> · {weapon.type}</span>
                {deckPosition && deckPosition.total > 1 ? ` · ${deckPosition.index + 1}/${deckPosition.total}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(weapon.isNfa || hasMountedNfa) && onOpenPaperwork && (
                <button
                  type="button"
                  onClick={onOpenPaperwork}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border)] bg-[var(--well)] font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer shrink-0 transition-colors"
                  title="Open NFA paperwork"
                >
                  <span>Stamp</span>
                  {nfaDocCount > 0 && <span className="tabular-nums text-[var(--fg)]">{nfaDocCount}</span>}
                </button>
              )}
              {holdingShotConfirm ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--accent-soft)] border border-[var(--accent)]/40 font-mono text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--accent)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                  LOGGED
                </span>
              ) : stage === 'shoot' && loadedForAmmo > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--accent-soft)] border border-[var(--accent)]/40 font-mono text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--accent)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" aria-hidden="true" />
                  LOADED · T{activeTarget}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--well)] border border-[var(--border)] font-mono text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--muted)]">
                  <span className="w-1.5 h-1.5 rounded-full border border-[var(--subtle)]" aria-hidden="true" />
                  UNLOADED
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Multi-ammo loaded switcher (when >1 ammo type is loaded in gun) */}
      {stage === 'shoot' && inventoryItems.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {inventoryItems.map(it => {
            const t = typeForId(it.ammoTypeId)
            const sel = it.ammoTypeId === selectedTypeId
            return (
              <button type="button" key={it.ammoTypeId}
                onClick={() => { setAmmoTypeId(it.ammoTypeId); setRounds(0) }}
                className={`px-2.5 py-1 rounded-full border font-mono text-[11px] font-semibold cursor-pointer transition-colors ${sel ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]' : 'bg-[var(--well)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)]'}`}>
                {t?.name ?? `Type #${it.ammoTypeId}`} · {it.rounds}
              </button>
            )
          })}
        </div>
      )}

      {/* Option 1 Top 2-Cell Bento Row: IN GUN | FIRED */}
      <div className="grid grid-cols-2 gap-2">
        <div
          role="status"
          className={`rounded-xl border px-3 py-2.5 flex flex-col gap-0.5 min-w-0 ${
            stage === 'shoot' && loadedForAmmo > 0
              ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)]'
              : 'border-[var(--border)] bg-[var(--well)]'
          }`}
        >
          <span className={`recon-micro ${stage === 'shoot' && loadedForAmmo > 0 ? 'text-[var(--accent)]' : ''}`}>
            IN GUN
          </span>
          <p className={`font-mono text-2xl font-extrabold tabular-nums leading-tight ${
            stage === 'shoot' && loadedForAmmo > 0 ? 'text-[var(--accent)]' : 'text-[var(--subtle)]'
          }`}>
            {(stage === 'shoot' ? loadedForAmmo : 0).toLocaleString()}
            <span className="text-[10px] font-bold ml-1 opacity-75">RDS</span>
          </p>
          <p className={`font-mono text-[10px] truncate ${
            stage === 'shoot' && loadedForAmmo > 0 ? 'text-[var(--accent)]/90' : 'text-[var(--subtle)]'
          }`}>
            {stage === 'shoot' && loadedForAmmo > 0
              ? (lastLoadAt ? `Ready · ${relativeTime(lastLoadAt)}` : 'Ready to fire')
              : 'Ready to load'}
          </p>
        </div>

        <button
          type="button"
          disabled={firedTotal === 0}
          onClick={() => firedTotal > 0 && setShowBreakdown(v => !v)}
          className={`rounded-xl border border-[var(--border)] bg-[var(--well)] px-3 py-2.5 flex flex-col gap-0.5 text-left min-w-0 transition-colors ${
            firedTotal > 0 ? 'cursor-pointer hover:border-[var(--muted)]' : 'cursor-default'
          }`}
        >
          <span className="flex items-center justify-between gap-1">
            <span className="recon-micro">FIRED</span>
            {firedTotal > 0 && (
              <span className="font-mono text-[10px] text-[var(--subtle)]">{showBreakdown ? '▴' : '▾'}</span>
            )}
          </span>
          <p className="font-mono text-2xl font-extrabold tabular-nums leading-tight text-[var(--fg)]">
            {firedTotal.toLocaleString()}
            <span className="text-[10px] font-bold ml-1 text-[var(--muted)]">RDS</span>
          </p>
          <p className="font-mono text-[10px] text-[var(--muted)] truncate flex items-center gap-1.5">
            {lastShot ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" aria-hidden="true" />
                <span className="truncate">Last: {lastShot.rounds} · {relativeTime(lastShot.occurredAt)}</span>
              </>
            ) : (
              <span className="text-[var(--subtle)]">No shots yet</span>
            )}
          </p>
        </button>
      </div>

      {showBreakdown && firedTotal > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {(() => {
            const byAmmo = new Map<number, number>()
            for (const s of strings) if (s.weaponId === weapon.id) byAmmo.set(s.ammoTypeId, (byAmmo.get(s.ammoTypeId) ?? 0) + s.rounds)
            return [...byAmmo.entries()].map(([aid, rds]) => {
              const t = typeForId(aid)
              return (
                <span key={aid} className="font-mono text-[10.5px] bg-[var(--well)] text-[var(--fg)] px-2.5 py-0.5 rounded-full border border-[var(--border)] tabular-nums">
                  {t?.name ?? `Type #${aid}`} · {rds} RDS
                </span>
              )
            })
          })()}
        </div>
      )}

      {/* Telemetry Strip: BAG + Ammo | Custom load / + Top off */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--well)] px-3 py-2 font-mono text-[11px] tabular-nums">
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate text-[var(--muted)]">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--subtle)] shrink-0">BAG</span>
          <span className={`font-bold shrink-0 ${
            displayBagForAmmo <= 0
              ? 'text-[var(--danger)]'
              : displayBagForAmmo < 100
                ? 'text-[var(--warn)]'
                : 'text-[var(--fg)]'
          }`}>
            {displayBagForAmmo.toLocaleString()}
          </span>
          {displayAmmo && (
            <span className="text-[var(--muted)] truncate">· {displayAmmo.name}</span>
          )}
        </span>
        {stage === 'load' && hasQuickRepeat && lastLoad && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              if (!adjustLoadOpen) {
                setAmmoTypeId(lastLoad.ammoTypeId)
                setRounds(repeatQty)
                setAdjustLoadOpen(true)
              } else {
                setAdjustLoadOpen(false)
              }
            }}
            className="font-mono text-[11px] font-bold text-[var(--fg)] underline underline-offset-2 hover:opacity-80 cursor-pointer disabled:opacity-50 shrink-0"
          >
            {adjustLoadOpen ? 'Done ▴' : 'Custom load ▾'}
          </button>
        )}
        {stage === 'shoot' && !holdingShotConfirm && availableMatch.length > 0 && (
          <button
            type="button"
            disabled={isBusy}
            onClick={openTopOff}
            className="font-mono text-[11px] font-bold text-[var(--fg)] underline underline-offset-2 hover:opacity-80 cursor-pointer disabled:opacity-50 shrink-0"
          >
            {topOffOpen ? 'Close' : '+ Top off'}
          </button>
        )}
      </div>

      {/* Stage 1: Unloaded / Load */}
      {stage === 'load' ? (
        <>
          {showLoadAdjuster && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--well)] p-3 flex flex-col gap-3">
              {inventoryItems.length > 1 && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {inventoryItems.map(it => {
                    const t = typeForId(it.ammoTypeId)
                    const sel = it.ammoTypeId === selectedTypeId
                    return (
                      <button type="button" key={it.ammoTypeId}
                        disabled={isBusy}
                        onClick={() => {
                          setAmmoTypeId(it.ammoTypeId)
                          setRounds(prev => Math.min(it.rounds, prev))
                        }}
                        className={`px-3 py-1 rounded-full border font-mono text-[11px] font-semibold cursor-pointer disabled:opacity-50 transition-colors ${sel ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]' : 'bg-[var(--card)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)]'}`}>
                        {t?.name ?? `Type #${it.ammoTypeId}`} ·{' '}
                        <span className={!sel && it.rounds < 100 ? 'text-[var(--warn)]' : ''}>{it.rounds}</span>
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="flex items-center justify-center gap-3.5">
                <button
                  type="button"
                  onPointerDown={() => startHoldStep(-1)}
                  onPointerUp={stopHoldStep}
                  onPointerLeave={stopHoldStep}
                  onPointerCancel={stopHoldStep}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(-1) } }}
                  disabled={isBusy || rounds <= 0}
                  aria-label="Decrease rounds by 1"
                  className="w-11 h-11 flex items-center justify-center border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-xl font-bold hover:opacity-85 active:scale-95 transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  −
                </button>
                <div className="flex flex-col items-center gap-1">
                  <QtyInput
                    value={rounds}
                    onCommit={setRoundsClamped}
                    selectOnFocus
                    ariaLabel="Rounds to load"
                    className="w-24 h-11 text-center font-mono text-2xl font-extrabold tabular-nums text-[var(--fg)] bg-[var(--card)] border border-[var(--border)] focus:border-[var(--fg)] rounded-xl focus:outline-none transition-colors"
                  />
                  <p className="recon-micro text-[9px]">
                    {isSameAsLastLoad ? 'Same as last load' : 'Tap number to type'}
                  </p>
                </div>
                <button
                  type="button"
                  onPointerDown={() => startHoldStep(1)}
                  onPointerUp={stopHoldStep}
                  onPointerLeave={stopHoldStep}
                  onPointerCancel={stopHoldStep}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(1) } }}
                  disabled={isBusy || rounds >= cap}
                  aria-label="Increase rounds by 1"
                  className="w-11 h-11 flex items-center justify-center border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-xl font-bold hover:opacity-85 active:scale-95 transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  +
                </button>
              </div>

              <div className="grid grid-cols-6 gap-1.5">
                {[-10, -5, -1, 1, 5, 10].map(delta => {
                  const isNeg = delta < 0
                  const disabled = isBusy || (isNeg ? rounds <= 0 : rounds >= cap)
                  return (
                    <button
                      type="button"
                      key={delta}
                      onClick={() => setRoundsClamped(rounds + delta)}
                      disabled={disabled}
                      className={`py-2 px-1 rounded-lg border border-[var(--border)] bg-[var(--card)] font-mono text-xs font-bold tabular-nums hover:opacity-85 active:scale-95 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                        isNeg ? 'text-[var(--muted)]' : 'text-[var(--fg)]'
                      }`}
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[var(--muted)]">
                <span>
                  {hasQuickRepeat && lastLoad && !isSameAsLastLoad ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setAmmoTypeId(lastLoad.ammoTypeId)
                        setRounds(repeatQty)
                      }}
                      className="text-[var(--fg)] font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer disabled:opacity-50"
                    >
                      ↺ Reset ({repeatQty})
                    </button>
                  ) : hasQuickRepeat && redoAmmo ? (
                    `Last: ${repeatQty} RDS`
                  ) : (
                    'Hold − / + or type directly'
                  )}
                </span>
                {cap > 0 && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setRoundsClamped(cap)}
                    className="text-[var(--fg)] font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer disabled:opacity-50 tabular-nums"
                  >
                    Fill All ({cap})
                  </button>
                )}
              </div>
            </div>
          )}

          {error && <p className="text-[var(--danger)] text-xs">{error}</p>}

          {!showLoadAdjuster && hasQuickRepeat && lastLoad ? (
            <button
              type="button"
              onClick={repeatLastLoad}
              disabled={isBusy || repeatQty <= 0}
              aria-busy={pendingAction === 'repeat'}
              aria-label={`Reload ${repeatQty} rounds${redoAmmo ? ` of ${redoAmmo.name}` : ''}`}
              className="w-full min-h-[52px] py-3 px-4 rounded-xl border border-[var(--warn)]/45 bg-[var(--warn-soft)] text-[var(--warn)] text-sm sm:text-base font-extrabold hover:opacity-90 active:scale-[0.99] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {pendingAction === 'repeat' ? (
                <>{spinnerIcon}<span>Loading {repeatQty} RDS…</span></>
              ) : (
                <>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M17 2l4 4-4 4" /><path d="M3 11v-1a4 4 0 014-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 01-4 4H3" /></svg>
                  <span>Reload {repeatQty} RDS</span>
                  {redoAmmo && <span className="text-xs font-semibold opacity-90 truncate max-w-[140px]">· {redoAmmo.name}</span>}
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => act('load')}
              disabled={isBusy || rounds === 0 || inBag === 0}
              aria-busy={pendingAction === 'load'}
              className={`w-full min-h-[52px] py-3 px-4 rounded-xl text-sm sm:text-base font-bold active:scale-[0.99] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
                isSameAsLastLoad
                  ? 'border border-[var(--warn)]/45 bg-[var(--warn-soft)] text-[var(--warn)] hover:opacity-90'
                  : 'bg-[var(--fg)] text-[var(--bg)] hover:opacity-90'
              }`}
            >
              {pendingAction === 'load' ? (
                <>{spinnerIcon}<span>Loading {rounds} RDS…</span></>
              ) : isSameAsLastLoad ? (
                <>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M17 2l4 4-4 4" /><path d="M3 11v-1a4 4 0 014-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 01-4 4H3" /></svg>
                  <span>Reload {rounds} RDS</span>
                </>
              ) : (
                <span>Load {rounds > 0 ? `${rounds} RDS` : 'Rounds'}</span>
              )}
            </button>
          )}

          {targetPhotoBar}
        </>
      ) : (
        /* Stage 2: Loaded & Ready to Fire (or Cooldown/Undo) */
        <>
          {topOffOpen && !holdingShotConfirm && availableMatch.length > 0 && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--well)] p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="recon-micro">TOP OFF FROM BAG</span>
                <span className="font-mono text-[10px] text-[var(--muted)] tabular-nums">{topOffCap} avail</span>
              </div>
              {availableMatch.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {availableMatch.map(b => {
                    const t = typeForId(b.ammoTypeId)
                    const sel = b.ammoTypeId === resolvedTopOffId
                    return (
                      <button
                        type="button"
                        key={b.ammoTypeId}
                        disabled={isBusy}
                        onClick={() => { setTopOffAmmoId(b.ammoTypeId); setTopOffRounds(prev => Math.min(b.inBag, prev || Math.min(15, b.inBag))) }}
                        className={`px-2.5 py-1 rounded-full border font-mono text-[10.5px] font-semibold cursor-pointer ${sel ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]' : 'bg-[var(--card)] text-[var(--muted)] border-[var(--border)]'}`}
                      >
                        {t?.name ?? `Type #${b.ammoTypeId}`} · {b.inBag}
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="flex items-center justify-center gap-3">
                <button type="button" onClick={() => setTopOffClamped(topOffRounds - 1)} disabled={isBusy || topOffRounds <= 0}
                  className="w-10 h-10 flex items-center justify-center border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-lg font-bold cursor-pointer disabled:opacity-35">−</button>
                <QtyInput
                  value={topOffRounds}
                  onCommit={setTopOffClamped}
                  selectOnFocus
                  ariaLabel="Additional rounds to load"
                  className="w-20 h-10 text-center font-mono text-xl font-extrabold tabular-nums text-[var(--fg)] bg-[var(--card)] border border-[var(--border)] focus:border-[var(--fg)] rounded-xl focus:outline-none"
                />
                <button type="button" onClick={() => setTopOffClamped(topOffRounds + 1)} disabled={isBusy || topOffRounds >= topOffCap}
                  className="w-10 h-10 flex items-center justify-center border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-lg font-bold cursor-pointer disabled:opacity-35">+</button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[5, 10, 15].map(n => (
                  <button key={n} type="button" onClick={() => setTopOffClamped(topOffRounds + n)} disabled={isBusy || topOffRounds >= topOffCap}
                    className="py-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] font-mono text-xs font-bold text-[var(--fg)] cursor-pointer disabled:opacity-35">+{n}</button>
                ))}
                <button type="button" onClick={() => setTopOffClamped(topOffCap)} disabled={isBusy || topOffCap <= 0}
                  className="py-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] font-mono text-xs font-bold text-[var(--fg)] cursor-pointer disabled:opacity-35">Max</button>
              </div>
              <button
                type="button"
                onClick={submitTopOff}
                disabled={isBusy || topOffRounds <= 0 || topOffRounds > topOffCap}
                className="w-full py-2.5 rounded-xl bg-[var(--fg)] text-[var(--bg)] text-sm font-bold hover:opacity-90 cursor-pointer disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {pendingAction === 'topoff' ? <>{spinnerIcon}<span>Adding {topOffRounds} RDS…</span></> : `Add ${topOffRounds} RDS to Loaded`}
              </button>
            </div>
          )}

          {holdingShotConfirm && recentShot ? (
            <div
              role="status"
              aria-live="polite"
              className="relative overflow-hidden rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] px-4 py-3.5 pb-4 text-base font-extrabold flex items-center justify-between gap-2.5 min-h-[56px]"
            >
              <button
                type="button"
                onClick={() => onDismissShot?.()}
                className="inline-flex items-center gap-2 cursor-pointer focus:outline-none text-left"
                title="Dismiss confirmation"
              >
                <svg key={recentShot.nonce} width="18" height="18" viewBox="0 0 18 18" className="-rotate-90 shrink-0" aria-hidden="true">
                  <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.3" />
                  <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.3" strokeDasharray="44" className="range-ring-run" style={{ animationDuration: `${shotCooldownMs}ms` }} />
                </svg>
                <span>✓ Shot {recentShot.rounds.toLocaleString()} RDS</span>
              </button>
              {recentShot.stringId != null && onUndoShot && (
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoing}
                  className="px-3 py-1 rounded-lg border border-[var(--border)] bg-[var(--card)] hover:opacity-90 font-mono text-xs font-bold text-[var(--fg)] cursor-pointer disabled:opacity-50 transition shrink-0"
                >
                  {undoing ? 'Undoing…' : 'Undo'}
                </button>
              )}
              <div key={recentShot.nonce} className="absolute inset-x-0 bottom-0 h-[3px] bg-[var(--accent)] range-undo-bar" style={{ animationDuration: `${shotCooldownMs}ms` }} />
            </div>
          ) : (
            <div className="flex rounded-xl overflow-hidden">
              <button type="button" onClick={() => act('shoot', true)}
                disabled={isBusy || loadedForAmmo === 0}
                aria-busy={pendingAction === 'shoot'}
                className="flex-1 py-3.5 px-4 bg-[var(--accent)] text-[var(--accent-fg)] text-base font-extrabold hover:opacity-92 active:scale-[0.99] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[56px]">
                {pendingAction === 'shoot' ? (
                  <>{spinnerIcon}<span>Recording {loadedForAmmo.toLocaleString()} RDS…</span></>
                ) : recentShot?.undone ? (
                  `Undone — Shoot All — ${loadedForAmmo.toLocaleString()} RDS`
                ) : (
                  `Shoot All — ${loadedForAmmo.toLocaleString()} RDS`
                )}
              </button>
              <button type="button" onClick={() => { setShowPartial(v => !v); setTopOffOpen(false) }} disabled={isBusy} aria-label="Partial shoot options"
                className="w-12 bg-[var(--accent)] brightness-90 hover:brightness-95 text-[var(--accent-fg)] flex items-center justify-center border-l border-black/15 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 transition">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className={`transition-transform ${showPartial ? 'rotate-180' : ''}`}><path d="M6 9l6 6 6-6" /></svg>
              </button>
            </div>
          )}

          {error && <p className="text-[var(--danger)] text-xs">{error}</p>}

          {showPartial && !holdingShotConfirm && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--well)] p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-center gap-4">
                <button type="button" onClick={() => step(-1)} disabled={rounds <= 0}
                  className="w-10 h-10 flex items-center justify-center border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-lg font-bold hover:opacity-85 cursor-pointer disabled:opacity-40">−</button>
                <QtyInput
                  value={rounds}
                  onCommit={setRoundsClamped}
                  selectOnFocus
                  ariaLabel="Partial rounds to shoot"
                  className="w-20 h-10 text-center font-mono text-2xl font-bold tabular-nums text-[var(--fg)] bg-[var(--card)] border border-[var(--border)] focus:border-[var(--fg)] rounded-xl focus:outline-none"
                />
                <button type="button" onClick={() => step(1)} disabled={rounds >= cap}
                  className="w-10 h-10 flex items-center justify-center border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-lg font-bold hover:opacity-85 cursor-pointer disabled:opacity-40">+</button>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {[5, 10].map(n => (
                  <button type="button" key={n} onClick={() => setRoundsClamped(rounds + n)} disabled={rounds + n > cap}
                    className="px-3 py-1.5 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-lg font-mono text-xs font-bold hover:opacity-85 cursor-pointer disabled:opacity-40">+{n}</button>
                ))}
                <button type="button" onClick={() => setRoundsClamped(cap)}
                  className="px-3 py-1.5 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-lg font-mono text-xs font-bold hover:opacity-85 cursor-pointer">All</button>
              </div>
              <input type="text" placeholder={activeDrill ? `Drill: ${activeDrill} (or type custom note)` : 'Drill or note for this string (optional)'} value={note}
                onChange={e => setNote(e.target.value)} className="px-3 py-2 border border-[var(--border)] rounded-xl text-sm w-full bg-[var(--card)] text-[var(--fg)] focus:outline-none focus:border-[var(--fg)]" />
              <div className="flex gap-2">
                <button type="button" onClick={() => act('shoot')}
                  disabled={isBusy || rounds === 0 || loadedForAmmo === 0}
                  aria-busy={pendingAction === 'partial-shoot'}
                  className="flex-1 py-2.5 bg-[var(--accent)] text-[var(--accent-fg)] rounded-xl text-sm sm:text-base font-extrabold hover:opacity-90 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                  {pendingAction === 'partial-shoot' ? (
                    <>{spinnerIcon}<span>Recording {rounds} RDS…</span></>
                  ) : (
                    <>Shoot {rounds > 0 ? `${rounds} RDS` : ''}</>
                  )}
                </button>
                <button type="button" onClick={endRound} disabled={isBusy}
                  className="px-3.5 py-2.5 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-xs font-semibold hover:opacity-85 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">Unload</button>
              </div>
            </div>
          )}

          {!showPartial && !holdingShotConfirm && remainingTotal > 0 && (
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--muted)] px-0.5">
              <span>{activeDrill ? `Drill: ${activeDrill}` : 'Finishes string automatically'}</span>
              <button
                type="button"
                onClick={endRound}
                disabled={isBusy}
                className="font-bold text-[var(--fg)] underline underline-offset-2 hover:opacity-80 cursor-pointer disabled:opacity-50 shrink-0 ml-2"
              >
                Unload {remainingTotal}
              </button>
            </div>
          )}
        </>
      )}
    </div>
    {showEndDialog && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 anim-backdrop">
        <div className="bg-[var(--card)] text-[var(--fg)] rounded-2xl border border-[var(--border)] p-5 max-w-sm w-full anim-dialog">
          <h3 className="text-base font-bold text-[var(--fg)]">Unload weapon?</h3>
          <p className="text-sm text-[var(--muted)] mt-2">Return <span className="font-mono font-bold text-[var(--fg)]">{remainingTotal}</span> loaded round{remainingTotal === 1 ? '' : 's'} from {weapon.name} back to your range bag?</p>
          {remainingEntries.length > 0 && (
            <ul className="mt-3 space-y-1 rounded-xl border border-[var(--border)] bg-[var(--well)] p-2.5">
              {remainingEntries.map(g => {
                const t = typeForId(g.ammoTypeId)
                return <li key={g.ammoTypeId} className="text-sm text-[var(--muted)] flex justify-between"><span>{t?.name ?? `Type #${g.ammoTypeId}`}</span><span className="font-mono font-semibold text-[var(--fg)] tabular-nums">{g.rounds}</span></li>
              })}
            </ul>
          )}
          {firedTotal > 0 && <p className="font-mono text-[11px] text-[var(--subtle)] mt-3">Fired {firedTotal} round{firedTotal === 1 ? '' : 's'} so far this session.</p>}
          <div className="flex gap-2 mt-4">
            <button type="button" onClick={() => setShowEndDialog(false)} disabled={isBusy} className="flex-1 px-3 py-2 border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] rounded-xl text-sm font-semibold hover:opacity-85 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">Cancel</button>
            <button type="button" onClick={confirmEndRound} disabled={isBusy} aria-busy={pendingAction === 'return'} className="flex-1 px-3 py-2 bg-[var(--fg)] text-[var(--bg)] rounded-xl text-sm font-bold hover:opacity-90 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
              {pendingAction === 'return' ? <>{spinnerIcon}<span>Returning…</span></> : 'Return to bag'}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  )
}



function QuickAdd({ rounds, cap, onChange, onStep, onMax, steps = [5, 10, 30], step = 1, inline = false }: {
  rounds: number
  cap: number
  onChange: (n: number) => void
  onStep: (d: number) => void
  onMax?: () => void
  steps?: number[]
  step?: number
  inline?: boolean
}) {
  const chip = "px-3 py-1.5 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
  const stepBtn = "w-9 h-9 border rounded-lg text-lg leading-none hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
  if (inline) {
    return (
      <div className="flex flex-col gap-1.5 items-end sm:flex-row sm:items-center sm:gap-2">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => onStep(-step)} disabled={rounds <= 0} className={stepBtn} aria-label="Decrease">−</button>
          <QtyInput value={rounds} onCommit={onChange} />
          <button type="button" onClick={() => onStep(step)} disabled={rounds >= cap} className={stepBtn} aria-label="Increase">+</button>
        </div>
        <div className="flex flex-wrap gap-1.5 justify-end">
          {steps.map(n => (
            <button type="button" key={n} onClick={() => onChange(rounds + n)} disabled={rounds + n > cap} className={chip}>+{n}</button>
          ))}
          {onMax && (
            <button type="button" onClick={onMax} disabled={cap === 0} className={chip}>All</button>
          )}
        </div>
      </div>
    )
  }
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {steps.map(n => (
          <button type="button" key={n} onClick={() => onChange(rounds + n)} disabled={rounds + n > cap}
            className="px-3 py-1.5 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">+{n}</button>
        ))}
        {onMax && (
          <button type="button" onClick={onMax} disabled={cap === 0}
            className="px-3 py-1.5 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">All</button>
        )}
      </div>
      <div className="flex items-center gap-1 mt-2">
        <button type="button" onClick={() => onStep(-step)} disabled={rounds <= 0}
          className="px-3 py-1.5 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">−</button>
        <QtyInput value={rounds} onCommit={onChange} />
        <button type="button" onClick={() => onStep(step)} disabled={rounds >= cap}
          className="px-3 py-1.5 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">+</button>
      </div>
      {rounds === 0 && <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1">No rounds selected</p>}
    </div>
  )
}

// Quantity field with deferred commit: typing only edits local text and
// commits on blur/Enter, so clearing the field to retype never deletes the
// row out from under you. Empty/invalid reverts to the last value.
function QtyInput({ value, onCommit, className, selectOnFocus = false, ariaLabel }: { value: number; onCommit: (n: number) => void; className?: string; selectOnFocus?: boolean; ariaLabel?: string }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => { setText(null) }, [value])
  const commit = (raw: string) => {
    setText(null)
    const trimmed = raw.trim()
    if (trimmed === '') return
    const n = Math.floor(Number(trimmed))
    if (!Number.isFinite(n) || n < 0) return
    onCommit(n)
  }
  return (
    <input
      type="text" inputMode="numeric" pattern="[0-9]*"
      aria-label={ariaLabel}
      value={text ?? String(value)}
      onFocus={e => { if (selectOnFocus) e.currentTarget.select() }}
      onChange={e => setText(e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))}
      onBlur={e => commit(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      className={className ?? 'w-20 px-2 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-lg text-base text-center tabular-nums'}
    />
  )
}

function AddAmmoModal({ ammoTypes, caption, onSubmit, onClose, allowNew = true }: {
  ammoTypes: AmmoType[]
  caption: string
  onSubmit: (rows: AddAmmoRow[], note: string) => void
  onClose: () => void
  allowNew?: boolean
}) {
  const [qty, setQty] = useState<Record<number, string>>({})
  const [price, setPrice] = useState<Record<number, string>>({})
  const [note, setNote] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [newTypes, setNewTypes] = useState<Extract<AddAmmoRow, { kind: 'new' }>[]>([])
  const [draft, setDraft] = useState({ name: '', caliber: '', brand: '', grain: '', quantity: '', price: '' })

  const existingRows: AddAmmoRow[] = ammoTypes
    .map(t => ({ kind: 'existing' as const, ammoTypeId: t.id, quantity: Number(qty[t.id] || 0), price: price[t.id] ?? '' }))
    .filter(r => r.quantity > 0)

  const submit = () => {
    const rows = [...existingRows, ...newTypes.filter(r => r.quantity > 0)]
    if (rows.length === 0) return
    onSubmit(rows, note)
  }

  const addNewType = () => {
    const quantity = Number(draft.quantity) || 0
    if (!draft.name || !draft.caliber || quantity <= 0) return
    setNewTypes(prev => [...prev, {
      kind: 'new', name: draft.name, caliber: draft.caliber,
      brand: draft.brand, grain: draft.grain, quantity, price: draft.price,
    }])
    setDraft({ name: '', caliber: '', brand: '', grain: '', quantity: '', price: '' })
    setShowNew(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4 anim-backdrop">
      <div className="bg-[var(--card)] text-[var(--fg)] rounded-t-2xl sm:rounded-2xl border-t sm:border border-[var(--border)] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 max-w-sm w-full max-h-[85dvh] overflow-y-auto anim-sheet">
        <h3 className="text-lg font-bold tracking-tight text-[var(--fg)]">Add Ammo</h3>
        <p className="text-sm text-[var(--muted)] mt-1">{caption}</p>

        <div className="mt-4 space-y-2.5 max-h-80 overflow-y-auto">
          {ammoTypes.map(t => (
            <div key={t.id} className="rounded-xl border border-[var(--border)] bg-[var(--well)] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="font-medium text-sm text-[var(--fg)] truncate">{t.name}</p>
                <p className="font-mono text-xs text-[var(--subtle)] shrink-0">{t.caliber}</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <label className="block recon-micro mb-1">Rounds</label>
                  <input type="text" inputMode="numeric" pattern="[0-9]*" value={qty[t.id] ?? ''} placeholder="1000"
                    onChange={e => {
                      const v = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
                      setQty(prev => ({ ...prev, [t.id]: v }))
                    }}
                    className="w-full px-3 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-base font-mono tabular-nums focus:outline-none focus:border-[var(--fg)]" />
                </div>
                <div className="flex-1">
                  <label className="block recon-micro mb-1">Total cost</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--subtle)] text-base pointer-events-none">$</span>
                    <input type="text" inputMode="decimal" value={price[t.id] ?? ''} placeholder="0.00"
                      onChange={e => {
                        let v = e.target.value.replace(/[^0-9.]/g, '')
                        const p = v.split('.')
                        if (p.length > 2) v = p[0] + '.' + p.slice(1).join('')
                        if (p[1]?.length > 2) v = p[0] + '.' + p[1].slice(0, 2)
                        setPrice(prev => ({ ...prev, [t.id]: v }))
                      }}
                      className="w-full pl-7 pr-3 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-base font-mono tabular-nums focus:outline-none focus:border-[var(--fg)]" />
                  </div>
                </div>
              </div>
            </div>
          ))}

          {newTypes.length > 0 && (
            <div className="pt-1 space-y-1">
              {newTypes.map((nt, i) => (
                <div key={i} className="flex items-center justify-between text-sm bg-[var(--well)] border border-[var(--border)] rounded-lg px-3 py-2">
                  <span className="font-medium text-[var(--fg)]">{nt.name} <span className="text-[var(--muted)] font-normal">· {nt.caliber}</span></span>
                  <span className="font-mono text-[var(--muted)] tabular-nums">{nt.quantity} · {nt.price ? `$${Number(nt.price).toFixed(2)}` : '—'}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {showNew && (
          <div className="mt-3 border border-[var(--border)] bg-[var(--well)] rounded-xl p-3 space-y-2">
            <input placeholder="Name" value={draft.name}
              onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} className="px-3 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-sm w-full" />
            <div className="flex gap-2">
              <CaliberSelect value={draft.caliber} onChange={v => setDraft(d => ({ ...d, caliber: v }))} />
              <input placeholder="Brand" value={draft.brand}
                onChange={e => setDraft(d => ({ ...d, brand: e.target.value }))} className="px-3 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-sm w-24" />
            </div>
            <div className="flex gap-2">
              <input placeholder="Grain" value={draft.grain}
                onChange={e => setDraft(d => ({ ...d, grain: e.target.value.replace(/\D/g, '') }))} className="px-3 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-sm w-20" />
              <input type="text" inputMode="numeric" pattern="[0-9]*" placeholder="Qty" value={draft.quantity}
                onChange={e => setDraft(d => ({ ...d, quantity: e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '') }))} className="px-3 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-sm w-20" />
              <div className="relative w-20">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--subtle)] text-sm pointer-events-none">$</span>
                <input type="text" inputMode="decimal" placeholder="0.00" value={draft.price}
                  onChange={e => {
                    let v = e.target.value.replace(/[^0-9.]/g, '')
                    const p = v.split('.')
                    if (p.length > 2) v = p[0] + '.' + p.slice(1).join('')
                    if (p[1]?.length > 2) v = p[0] + '.' + p[1].slice(0, 2)
                    setDraft(d => ({ ...d, price: v }))
                  }} className="w-full pl-5 pr-2 py-2 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-xl text-sm" />
              </div>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={addNewType}
                className="flex-1 px-2 py-1.5 bg-[var(--fg)] text-[var(--bg)] rounded-lg text-sm font-semibold cursor-pointer hover:opacity-85">Add</button>
              <button type="button" onClick={() => setShowNew(false)}
                className="px-2 py-1.5 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-lg text-sm cursor-pointer hover:opacity-85">Cancel</button>
            </div>
          </div>
        )}
        {allowNew && !showNew && (
          <button type="button" onClick={() => setShowNew(true)}
            className="text-sm text-[var(--muted)] mt-3 cursor-pointer hover:text-[var(--fg)]">+ Add a new ammo type</button>
        )}

        <input type="text" placeholder="Note (optional)" value={note}
          onChange={e => setNote(e.target.value)} className="px-4 py-2.5 border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] rounded-xl text-sm w-full mt-4 focus:outline-none focus:border-[var(--fg)]" />

        {ammoTypes.length === 1 && (() => {
          const t = ammoTypes[0]
          const q = Number(qty[t.id] ?? 0)
          const c = Number(price[t.id] ?? NaN)
          if (!(q > 0) || !Number.isFinite(c) || c < 0) return null
          const ppr = c / q
          return (
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--well)] p-4 text-center">
              <p className="font-mono text-2xl font-bold tabular-nums text-[var(--fg)]">{ppr < 1 ? `${(ppr * 100).toFixed(1)}¢ per round` : `$${ppr.toFixed(2)} per round`}</p>
              <p className="font-mono text-xs text-[var(--muted)] tabular-nums mt-1">{q.toLocaleString()} rds · ${c.toFixed(2)} total</p>
            </div>
          )
        })()}

        <div className="flex gap-2 mt-4">
          <button type="button" onClick={onClose}
            className="flex-1 px-3 py-2.5 border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] rounded-xl text-sm font-semibold hover:opacity-85 cursor-pointer">Cancel</button>
          <button type="button" onClick={submit}
            className="flex-1 px-3 py-2.5 bg-[var(--fg)] text-[var(--bg)] rounded-xl text-sm font-bold hover:opacity-85 cursor-pointer">Add</button>
        </div>
      </div>
    </div>
  )
}

// Full-card empty state for a gun with nothing left (0 loaded + 0 in bag for
// its caliber). Rendered INSTEAD of the firing card — a state, not a modal —
// so it shows once and never nags. Offers the next gun with ammo in one tap.
function OutOfAmmoCard({ weapon, firedTotal, lastShotAt, next, onNext, onBuyMore, deckPosition }: {
  weapon: Weapon
  firedTotal: number
  lastShotAt: string | null
  next: { weapon: Weapon; readyRounds: number } | null
  onNext: () => void
  onBuyMore: () => void
  deckPosition?: { index: number; total: number }
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-[var(--danger)]/40 bg-[var(--card)] p-4 flex flex-col">
      <div className="absolute top-0 left-0 right-0 h-[3px] bg-[var(--danger)]" aria-hidden="true" />
      <div className="rounded-xl border border-[var(--border)] bg-[var(--well)] px-5 py-5 text-center flex flex-col items-center">
        <p className="text-lg font-bold tracking-tight text-[var(--fg)]">{weapon.name}</p>
        <div className="flex items-center justify-center flex-wrap gap-1.5 mt-2">
          <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--card)] border border-[var(--border)] text-[var(--fg)] tabular-nums">
            {weapon.caliber}{deckPosition && deckPosition.total > 1 ? ` · ${deckPosition.index + 1}/${deckPosition.total}` : ''}
          </span>
          <span className="font-mono text-[11px] bg-[var(--card)] text-[var(--muted)] px-2.5 py-0.5 rounded-full capitalize">{weapon.type}</span>
        </div>
        <span className="mt-3.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--danger-soft)] border border-[var(--danger)]/35 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--danger)]">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--danger)]" aria-hidden="true" />
          Out of Ammo
        </span>
        <p className="font-mono text-xs text-[var(--muted)] mt-2 tabular-nums">0 loaded · 0 in bag for {weapon.caliber}</p>
        {firedTotal > 0 && (
          <p className="font-mono text-[11px] text-[var(--subtle)] mt-1 tabular-nums">
            Fired {firedTotal.toLocaleString()} RDS this session{lastShotAt ? ` · last ${relativeTime(lastShotAt)}` : ''}
          </p>
        )}
      </div>
      {next ? (
        <button type="button" onClick={onNext}
          className="w-full mt-3.5 min-h-[52px] py-3.5 px-4 bg-[var(--fg)] text-[var(--bg)] rounded-xl text-sm sm:text-base font-bold hover:opacity-90 active:scale-[0.99] transition cursor-pointer flex items-center justify-center gap-2">
          <span className="truncate">Next: {next.weapon.name} · {next.readyRounds} RDS ready</span>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0"><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></svg>
        </button>
      ) : (
        <>
          <div className="mt-3.5 rounded-xl border border-[var(--border)] bg-[var(--well)] px-3 py-2.5 text-sm text-center text-[var(--muted)]">
            All guns are out of ammo.
          </div>
          <button type="button" onClick={onBuyMore}
            className="w-full mt-2 min-h-[48px] py-3 bg-[var(--fg)] text-[var(--bg)] rounded-xl text-sm sm:text-base font-bold hover:opacity-90 active:scale-[0.99] transition cursor-pointer">
            + Buy More Ammo
          </button>
        </>
      )}
    </div>
  )
}

function RangeDayView({ session: initialSession, ammoTypes: initialAmmoTypes, onSessionEnd, onBack }: {
  session: RangeDaySession
  ammoTypes: AmmoType[]
  onSessionEnd: () => void
  onBack: () => void
}) {
  const [session, setSession] = useState(initialSession)
  const [bag, setBag] = useState<BagItem[]>(initialSession.bag ?? [])
  const [weapons] = useState<Weapon[]>(initialSession.weapons ?? [])
  const [gunLoaded, setGunLoaded] = useState<GunLoaded[]>(initialSession.gunLoaded ?? [])
  const [strings, setStrings] = useState<RangeDayString[]>(initialSession.strings ?? [])
  const [ammoTypes, setAmmoTypes] = useState<AmmoType[]>(initialAmmoTypes)

  const [showEndModal, setShowEndModal] = useState(false)
  const [completeData, setCompleteData] = useState<{
    endedAt: string
    totals: Record<number, number>
    estimatedAmmoCostCents?: number | null
    pricedRounds?: number
  } | null>(null)
  const [showAcquire, setShowAcquire] = useState(false)
  const [bagOpen, setBagOpen] = useState(false)
  const [gearOpen, setGearOpen] = useState(false)
  const gearSectionRef = useRef<HTMLElement | null>(null)
  const [activeWeaponId, setActiveWeaponId] = useState<number | null>(null)
  const [recentShotByWeapon, setRecentShotByWeapon] = useState<Record<number, RecentShotConfirm>>({})
  const shotTimersRef = useRef<Record<number, number>>({})
  const deckViewportRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    locked: 'x' | 'y' | null
    dx: number
  } | null>(null)
  const [dragOffsetPx, setDragOffsetPx] = useState(0)
  const [isDraggingDeck, setIsDraggingDeck] = useState(false)
  const [weaponPhotos, setWeaponPhotos] = useState<PrimaryPhotoMap>({})
  const [targetPhotosKey, setTargetPhotosKey] = useState(0)
  const [sessionPhotos, setSessionPhotos] = useState<PhotoItem[]>([])
  const [snappingTarget, setSnappingTarget] = useState(false)
  const [snappingBaseline, setSnappingBaseline] = useState(false)
  const [snappedTargetByStringId, setSnappedTargetByStringId] = useState<Record<number, number>>({})
  const [paperworkOpen, setPaperworkOpen] = useState(false)
  const [paperworkDocs, setPaperworkDocs] = useState<DocumentItem[]>([])
  const [paperworkCachedIds, setPaperworkCachedIds] = useState<Set<number>>(new Set())
  const [paperworkCaching, setPaperworkCaching] = useState(false)
  const [savedRanges, setSavedRanges] = useState<SavedRange[]>([])
  const [savingRangeTag, setSavingRangeTag] = useState(false)
  const [shotCooldownMs, setShotCooldownMs] = useState<number>(() => getShotCooldownMs())
  const [activeDrill, setActiveDrill] = useState<string>('')
  const [customDrillOpen, setCustomDrillOpen] = useState(false)
  const [customDrillDraft, setCustomDrillDraft] = useState('')
  const [editingStringId, setEditingStringId] = useState<number | null>(null)
  const [editingStringDraft, setEditingStringDraft] = useState('')
  const [savingStringId, setSavingStringId] = useState<number | null>(null)
  const [gearAccessoriesAll, setGearAccessoriesAll] = useState<WeaponAccessory[]>([])
  const activeTargetKey = `ay-armory-active-target:${initialSession.id}`
  const [activeTarget, setActiveTarget] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(activeTargetKey))
      return Number.isInteger(raw) && raw > 0 ? raw : 1
    } catch { return 1 }
  })
  useEffect(() => {
    try { localStorage.setItem(activeTargetKey, String(activeTarget)) } catch { /* ignore */ }
  }, [activeTargetKey, activeTarget])
  const snapCaptionRef = useRef<string>('')
  const snapPendingBaselineTargetRef = useRef<number | null>(null)
  const snapPendingStringIdRef = useRef<number | null>(null)
  const snapInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchPrimaryPhotos('weapon').then((map) => {
      if (!cancelled) setWeaponPhotos(map)
    })
    listRanges().then((rngs) => {
      if (!cancelled) setSavedRanges(rngs)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const triggerSnapTarget = (caption: string, stringId?: number) => {
    snapCaptionRef.current = caption
    snapPendingBaselineTargetRef.current = null
    snapPendingStringIdRef.current = stringId ?? null
    snapInputRef.current?.click()
  }

  const triggerNewTargetBaseline = () => {
    const nextTarget = getNextBaselineTargetNumber(sessionPhotos)
    snapCaptionRef.current = formatBaselineCaption(nextTarget)
    snapPendingBaselineTargetRef.current = nextTarget
    snapPendingStringIdRef.current = null
    snapInputRef.current?.click()
  }

  const handleSnapFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const pendingBaselineTarget = snapPendingBaselineTargetRef.current
    const pendingStringId = snapPendingStringIdRef.current
    if (pendingBaselineTarget != null) setSnappingBaseline(true)
    else setSnappingTarget(true)
    try {
      await uploadCompressedPhoto('range_day', session.id, file, {
        caption: snapCaptionRef.current || undefined,
      })
      if (pendingBaselineTarget != null) {
        setActiveTarget(pendingBaselineTarget)
      } else if (pendingStringId != null) {
        setSnappedTargetByStringId(prev => ({ ...prev, [pendingStringId]: activeTarget }))
      }
      setTargetPhotosKey(k => k + 1)
    } catch {
      // Errors surface silently or can retry from strip
    } finally {
      setSnappingTarget(false)
      setSnappingBaseline(false)
      snapPendingBaselineTargetRef.current = null
      snapPendingStringIdRef.current = null
      if (snapInputRef.current) snapInputRef.current.value = ''
    }
  }

  useEffect(() => {
    return () => {
      for (const t of Object.values(shotTimersRef.current)) window.clearTimeout(t)
      shotTimersRef.current = {}
    }
  }, [])

  const clearShotTimer = (weaponId: number) => {
    const existing = shotTimersRef.current[weaponId]
    if (existing != null) {
      window.clearTimeout(existing)
      delete shotTimersRef.current[weaponId]
    }
  }

  const dismissRecentShot = (weaponId: number) => {
    clearShotTimer(weaponId)
    setRecentShotByWeapon(prev => {
      if (!(weaponId in prev)) return prev
      const next = { ...prev }
      delete next[weaponId]
      return next
    })
  }
  // Redo-last memory, persisted per session so a refresh doesn't lose it.
  // Validated on read; cleared on End Range Day so revisits don't offer stale repeats.
  const lastLoadKey = `ay-armory-last-load:${initialSession.id}`
  const [lastLoadByWeapon, setLastLoadByWeapon] = useState<Record<number, { ammoTypeId: number; quantity: number }>>(() => {
    try {
      const raw = localStorage.getItem(lastLoadKey)
      if (!raw) return {}
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
      const clean: Record<number, { ammoTypeId: number; quantity: number }> = {}
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const id = Number(k)
        if (!Number.isFinite(id)) continue
        if (!v || typeof v !== 'object') continue
        const { ammoTypeId, quantity } = v as { ammoTypeId?: unknown; quantity?: unknown }
        if (typeof ammoTypeId !== 'number' || !Number.isFinite(ammoTypeId)) continue
        if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) continue
        clean[id] = { ammoTypeId, quantity }
      }
      return clean
    } catch { return {} }
  })
  useEffect(() => {
    try { localStorage.setItem(lastLoadKey, JSON.stringify(lastLoadByWeapon)) } catch { /* ignore */ }
  }, [lastLoadKey, lastLoadByWeapon])
  // Live clock for "Xm ago" labels (display-only, see useNow).
  useNow(30000)
  const sessionFiredTotal = strings.reduce((s, x) => s + x.rounds, 0)
  const sessionLastShot = strings.length
    ? strings.reduce((a, b) => (new Date(a.occurredAt) > new Date(b.occurredAt) ? a : b))
    : null
  const bagTotal = bag.reduce((s, b) => s + b.inBag, 0)
  const gearMags = (session.rangeGear?.magazines ?? []).filter(m => m.quantity > 0)
  const gearAccessories = session.rangeGear?.accessories ?? []
  const gearEssentials = session.rangeGear?.essentials ?? []
  const gearItemCount = gearMags.length + gearAccessories.length + gearEssentials.length
  const hasRangeGear = !!session.rangeGear && gearItemCount > 0

  useEffect(() => {
    let cancelled = false
    apiFetch('/ammo/types')
      .then(r => (r.ok ? r.json() : Promise.resolve([] as AmmoType[])))
      .then((data: AmmoType[]) => { if (!cancelled) setAmmoTypes(data) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [docs, gearRes] = await Promise.all([
          fetchAllDocuments(),
          apiFetch('/weapons/gear-summary'),
        ])
        if (cancelled) return
        setPaperworkDocs(docs)
        if (gearRes.ok) {
          const gear = await gearRes.json() as WeaponGearSummary
          const all: WeaponAccessory[] = [...(gear.unassignedAccessories ?? [])]
          for (const arr of Object.values(gear.accessoriesByWeaponId ?? {})) all.push(...arr)
          const byId = new Map<number, WeaponAccessory>()
          for (const a of all) byId.set(a.id, a)
          setGearAccessoriesAll(Array.from(byId.values()))
        }
      } catch {
        // best-effort
      }
    })()
    return () => { cancelled = true }
  }, [session.id])

  const packedNfaAccessories = useMemo(() => {
    const packed = (session.rangeGear?.accessories ?? []).filter((a) => a.packed)
    const byId = new Map(gearAccessoriesAll.map((a) => [a.id, a]))
    return packed
      .map((p) => ({ plan: p, accessory: byId.get(p.accessoryId) ?? null }))
      .filter((x): x is { plan: (typeof packed)[number]; accessory: WeaponAccessory } => !!x.accessory && x.accessory.isNfa === true)
  }, [session.rangeGear?.accessories, gearAccessoriesAll])

  const paperworkNfaItems = useMemo<RangeDocNfaItem[]>(() => {
    const items: RangeDocNfaItem[] = []
    const byEntity = (entityType: 'weapon' | 'accessory', entityId: number) =>
      paperworkDocs.filter((d) => d.entityType === entityType && d.entityId === entityId)
    const pickStamp = (entityType: 'weapon' | 'accessory', entityId: number) =>
      byEntity(entityType, entityId).find((d) => d.category === 'tax_stamp') ?? null
    const trustNameFor = (trustId: number | null | undefined) => {
      if (!trustId) return null
      const t = paperworkDocs.find((d) => d.id === trustId)
      return t?.title ?? null
    }

    for (const w of weapons) {
      if (!w.isNfa) continue
      items.push({
        id: w.id,
        kind: 'weapon',
        name: w.name,
        subtitle: [w.brand, w.caliber].filter(Boolean).join(' · ') || undefined,
        nfaType: w.nfaType,
        nfaFormType: w.nfaFormType,
        nfaStatus: w.nfaStatus,
        serialNumber: w.serialNumber,
        nfaControlNumber: w.nfaControlNumber,
        nfaRegistrationType: w.nfaRegistrationType,
        nfaTrustName: trustNameFor(w.nfaTrustDocumentId),
        nfaApprovedAt: w.nfaApprovedAt,
        stampDoc: pickStamp('weapon', w.id),
      })
    }

    for (const { plan, accessory } of packedNfaAccessories) {
      items.push({
        id: accessory.id,
        kind: 'accessory',
        name: accessory.name,
        subtitle: [plan.mounted ? 'Mounted' : 'Packed', accessory.brand].filter(Boolean).join(' · ') || undefined,
        nfaType: accessory.nfaType,
        nfaFormType: accessory.nfaFormType,
        nfaStatus: accessory.nfaStatus,
        serialNumber: accessory.serialNumber,
        nfaControlNumber: accessory.nfaControlNumber,
        nfaRegistrationType: accessory.nfaRegistrationType,
        nfaTrustName: trustNameFor(accessory.nfaTrustDocumentId),
        nfaApprovedAt: accessory.nfaApprovedAt,
        stampDoc: pickStamp('accessory', accessory.id),
      })
    }

    return items
  }, [weapons, packedNfaAccessories, paperworkDocs])

  const paperworkTrustDocs = useMemo(() => {
    const trustIds = new Set<number>()
    for (const w of weapons) if (w.isNfa && w.nfaTrustDocumentId) trustIds.add(w.nfaTrustDocumentId)
    for (const { accessory } of packedNfaAccessories) if (accessory.nfaTrustDocumentId) trustIds.add(accessory.nfaTrustDocumentId)
    return paperworkDocs.filter((d) => d.category === 'trust' && trustIds.has(d.id))
  }, [weapons, packedNfaAccessories, paperworkDocs])

  const paperworkWalletDocs = useMemo(() => {
    const byId = new Map<number, DocumentItem>()
    const add = (d: DocumentItem) => { if (isCacheableForRange(d) || d.category === 'transport_5320' || d.category === 'permit' || d.category === 'tax_stamp') byId.set(d.id, d) }

    // Wallet-flagged user docs (never sensitive)
    for (const d of paperworkDocs) {
      if (d.entityType === 'user' && d.showInRangeWallet && isCacheableForRange(d)) add(d)
    }

    // Tax stamps / 5320.20s for packed NFA weapons and packed/mounted NFA accessories
    const includeEntityDocs = (entityType: 'weapon' | 'accessory', entityId: number) => {
      for (const d of paperworkDocs) {
        if (d.entityType !== entityType || d.entityId !== entityId) continue
        if (d.category === 'tax_stamp' || d.category === 'transport_5320') add(d)
      }
    }
    for (const w of weapons) if (w.isNfa) includeEntityDocs('weapon', w.id)
    for (const { accessory } of packedNfaAccessories) includeEntityDocs('accessory', accessory.id)

    // Exclude trust docs (shown in their own section) and dedupe
    for (const t of paperworkTrustDocs) byId.delete(t.id)
    return Array.from(byId.values()).sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title))
  }, [paperworkDocs, weapons, packedNfaAccessories, paperworkTrustDocs])

  const activeRange = useMemo(
    () => (session.rangeId != null ? savedRanges.find((r) => r.id === session.rangeId) ?? null : null),
    [savedRanges, session.rangeId],
  )

  const handleTagSessionRange = async (nextRangeId: number | null) => {
    setSavingRangeTag(true)
    try {
      const res = await apiFetch(`/ammo/range-days/${session.id}/range`, {
        method: 'PATCH',
        body: JSON.stringify({ rangeId: nextRangeId }),
      })
      if (res.ok) {
        const updated = await res.json()
        setSession(prev => ({ ...prev, rangeId: updated.rangeId ?? null }))
      }
    } finally {
      setSavingRangeTag(false)
    }
  }

  const paperworkAllRelevantDocs = useMemo(() => {
    const map = new Map<number, DocumentItem>()
    for (const item of paperworkNfaItems) if (item.stampDoc) map.set(item.stampDoc.id, item.stampDoc)
    for (const d of paperworkTrustDocs) map.set(d.id, d)
    for (const d of paperworkWalletDocs) map.set(d.id, d)
    if (activeRange?.cardPhotoDocumentId) {
      const cardDoc = paperworkDocs.find((d) => d.id === activeRange.cardPhotoDocumentId)
      if (cardDoc) map.set(cardDoc.id, cardDoc)
    }
    return Array.from(map.values())
  }, [paperworkNfaItems, paperworkTrustDocs, paperworkWalletDocs, activeRange, paperworkDocs])

  useEffect(() => {
    let cancelled = false
    const ids = paperworkAllRelevantDocs.filter(isCacheableForRange).map((d) => d.id)
    if (ids.length === 0) { setPaperworkCachedIds(new Set()); return }
    void getCachedDocumentIds(ids).then((set) => { if (!cancelled) setPaperworkCachedIds(set) })
    return () => { cancelled = true }
  }, [paperworkAllRelevantDocs])

  useEffect(() => {
    if (paperworkAllRelevantDocs.length === 0) return
    let cancelled = false
    void (async () => {
      const set = await precacheRangeDocuments(paperworkAllRelevantDocs)
      if (!cancelled) setPaperworkCachedIds(set)
    })()
    return () => { cancelled = true }
  }, [paperworkAllRelevantDocs])

  const handleCachePaperworkNow = async () => {
    setPaperworkCaching(true)
    try {
      const set = await precacheRangeDocuments(paperworkAllRelevantDocs)
      setPaperworkCachedIds(set)
    } finally {
      setPaperworkCaching(false)
    }
  }

  const packedNfaItemCount = weapons.filter((w) => w.isNfa).length + packedNfaAccessories.length
  const hasRangePass = Boolean(activeRange?.hasMembership)
  const hasPaperwork = hasRangePass || packedNfaItemCount > 0 || paperworkWalletDocs.length > 0 || paperworkTrustDocs.length > 0
  const paperworkButtonCount = paperworkNfaItems.filter((i) => i.stampDoc).length + paperworkTrustDocs.length + paperworkWalletDocs.length + (hasRangePass ? 1 : 0)
  const nfaDocCountForWeapon = (weaponId: number) => paperworkDocs.filter((d) => d.entityType === 'weapon' && d.entityId === weaponId && d.category === 'tax_stamp').length
  const nfaMountedCountForWeapon = (weaponId: number) => packedNfaAccessories.filter(({ plan }) => plan.weaponId === weaponId && plan.mounted).length

  const typeForId = (id: number) => ammoTypes.find(t => t.id === id)
  const weaponForId = (id: number) => weapons.find(w => w.id === id)

  // Each weapon card owns its own form, so the weapon is implicit here.
  const doAction = async (
    action: 'load' | 'shoot' | 'return',
    weaponId: number,
    ammoTypeId: number,
    rounds: number,
    note: string,
  ): Promise<string | null> => {
    let res: Response
    try {
      res = await apiFetch(`/ammo/range-days/${session.id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({
          weaponId, ammoTypeId, rounds,
          ...(action === 'shoot' && note ? { note } : {}),
        }),
      })
    } catch {
      return 'Network error — check your connection and try again'
    }
    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Error' }))
      return d.error || 'Error'
    }
    const data = await res.json()
    setBag(data.bag ?? [])
    setGunLoaded(data.gunLoaded ?? [])
    if (action === 'shoot' && data.string) {
      setStrings(prev => [...prev, data.string])
      clearShotTimer(weaponId)
      if (shotCooldownMs > 0) {
        const nonce = Date.now()
        setRecentShotByWeapon(prev => ({
          ...prev,
          [weaponId]: { rounds, stringId: data.string.id, nonce },
        }))
        shotTimersRef.current[weaponId] = window.setTimeout(() => {
          delete shotTimersRef.current[weaponId]
          setRecentShotByWeapon(prev => {
            if (prev[weaponId]?.nonce !== nonce) return prev
            const next = { ...prev }
            delete next[weaponId]
            return next
          })
        }, shotCooldownMs)
      } else {
        dismissRecentShot(weaponId)
      }
    } else if (action === 'load') {
      dismissRecentShot(weaponId)
    }
    if (action === 'return') setStrings(prev => [...prev, ...(data.strings ?? [])])
    return null
  }

  const deleteString = async (id: number) => {
    const res = await apiFetch(`/ammo/range-days/${session.id}/strings/${id}`, { method: 'DELETE' })
    if (res.ok) {
      const data = await res.json()
      setBag(data.bag ?? [])
      setGunLoaded(data.gunLoaded ?? [])
      setStrings(data.strings ?? [])
      if (editingStringId === id) setEditingStringId(null)
      return true
    }
    return false
  }

  const updateStringNote = async (id: number, note: string | null) => {
    setSavingStringId(id)
    try {
      const res = await apiFetch(`/ammo/range-days/${session.id}/strings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ note }),
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data.strings)) {
          setStrings(data.strings)
        } else if (data.string) {
          setStrings(prev => prev.map(s => (s.id === id ? data.string : s)))
        }
        setEditingStringId(null)
        return true
      }
      return false
    } finally {
      setSavingStringId(null)
    }
  }

  const undoRecentShot = async (weaponId: number, stringId: number) => {
    clearShotTimer(weaponId)
    const ok = await deleteString(stringId)
    if (!ok) {
      dismissRecentShot(weaponId)
      return
    }
    const nonce = Date.now()
    setRecentShotByWeapon(prev => ({
      ...prev,
      [weaponId]: { rounds: 0, nonce, undone: true },
    }))
    shotTimersRef.current[weaponId] = window.setTimeout(() => {
      delete shotTimersRef.current[weaponId]
      setRecentShotByWeapon(prev => {
        if (prev[weaponId]?.nonce !== nonce) return prev
        const next = { ...prev }
        delete next[weaponId]
        return next
      })
    }, 1200)
  }

  const handleAddAmmo = async (rows: AddAmmoRow[], note: string) => {
    for (const r of rows) {
      let ammoTypeId: number
      if (r.kind === 'existing') {
        ammoTypeId = r.ammoTypeId
      } else {
        const res = await apiFetch('/ammo/types', {
          method: 'POST',
          body: JSON.stringify({
            name: r.name,
            caliber: r.caliber,
            ...(r.brand ? { brand: r.brand } : {}),
            ...(r.grain ? { grain: Number(r.grain) } : {}),
          }),
        })
        if (!res.ok) continue
        const t = await res.json()
        ammoTypeId = t.id
        setAmmoTypes(prev => [...prev, t])
      }
      const acqRes = await apiFetch(`/ammo/range-days/${session.id}/acquire`, {
        method: 'POST',
        body: JSON.stringify({
          ammo: [{ ammoTypeId, quantity: r.quantity }],
          note: note || null,
          ...(r.price ? { price: Math.round(Number(r.price) * 100) } : {}),
        }),
      })
      if (acqRes.ok) {
        const data = await acqRes.json().catch(() => null)
        if (data?.bag) setBag(data.bag)
      }
    }
    const res = await apiFetch(`/ammo/range-days/${session.id}`)
    if (res.ok) {
      const d = await res.json()
      setBag(d.bag ?? [])
    }
    setShowAcquire(false)
  }

  const handleEnd = async () => {
    const res = await apiFetch(`/ammo/range-days/${session.id}/end`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    if (!res.ok) { alert('Error ending session'); return }
    const body = await res.json().catch(() => null)
    const endedAt: string = body?.session?.endedAt ?? new Date().toISOString()
    let totals: Record<number, number> = {}
    try {
      const r = await apiFetch('/weapons/firing-summary')
      if (r.ok) {
        const arr: { weaponId: number; totalRounds: number }[] = await r.json()
        for (const t of arr) totals[t.weaponId] = t.totalRounds
      }
    } catch { /* summary shows today-only without lifetime */ }
    try { localStorage.removeItem(lastLoadKey) } catch { /* ignore */ }
    try { localStorage.removeItem(activeTargetKey) } catch { /* ignore */ }
    setShowEndModal(false)
    setCompleteData({
      endedAt,
      totals,
      estimatedAmmoCostCents: body?.estimatedAmmoCostCents ?? null,
      pricedRounds: body?.pricedRounds ?? 0,
    })
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      {showEndModal && (
        <ConfirmEndModal bag={bag} gunLoaded={gunLoaded} strings={strings} weapons={weapons} ammoTypes={ammoTypes}
          rangeGear={session.rangeGear ?? null}
          onConfirm={handleEnd} onCancel={() => setShowEndModal(false)} />
      )}

      {completeData && (
        <DayCompleteSheet
          note={session.note}
          startedAt={session.startedAt}
          endedAt={completeData.endedAt}
          strings={strings}
          weapons={weapons}
          ammoTypes={ammoTypes}
          bag={bag}
          totals={completeData.totals}
          estimatedAmmoCostCents={completeData.estimatedAmmoCostCents}
          pricedRounds={completeData.pricedRounds}
          onDone={onSessionEnd}
        />
      )}

      {showAcquire && (
        <AddAmmoModal ammoTypes={ammoTypes}
          caption="Adds to your inventory and this range day's bag."
          onSubmit={handleAddAmmo} onClose={() => setShowAcquire(false)} />
      )}

      <header className="border-b border-[var(--border)] bg-[var(--card)]">
        {/* Top bar: Back | LIVE REC pill + elapsed | Pass/Docs + End */}
        <div className="mx-auto max-w-4xl flex items-center justify-between gap-2 px-4 sm:px-6 min-h-14 py-2">
          <button type="button" onClick={onBack}
            className="text-sm text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer shrink-0 py-1 pr-1 transition-colors">
            ← Back
          </button>
          <div className="min-w-0 flex-1 flex flex-col items-center text-center">
            <div className="flex items-center justify-center gap-2 min-w-0 max-w-full">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.05em] shrink-0">
                <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--danger)] opacity-60" />
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[var(--danger)]" />
                </span>
                LIVE
              </span>
              <h1 className="sr-only">Range Day</h1>
              {session.startedAt && (
                <span className="font-mono text-sm sm:text-base font-bold tabular-nums text-[var(--fg)] shrink-0">
                  <TabElapsed start={session.startedAt} />
                </span>
              )}
            </div>
            {session.note && (
              <p className="text-xs text-[var(--muted)] truncate max-w-full mt-0.5">
                {session.note}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasPaperwork && (
              <button
                type="button"
                onClick={() => setPaperworkOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] font-mono text-[11px] font-semibold hover:opacity-85 cursor-pointer transition"
                title="Open range pass & paperwork"
              >
                <span>{hasRangePass ? (packedNfaItemCount > 0 ? 'Pass & Docs' : 'Range Pass') : 'NFA Docs'}</span>
                <span className="tabular-nums text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--card)] border border-[var(--border)] text-[var(--muted)]">{paperworkButtonCount || packedNfaItemCount}</span>
              </button>
            )}
            <button type="button" onClick={() => setShowEndModal(true)}
              className="px-3 sm:px-3.5 py-1.5 border border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)] font-mono text-[11px] sm:text-xs font-bold uppercase tracking-[0.04em] rounded-lg hover:bg-[var(--danger)] hover:text-white transition-colors cursor-pointer shrink-0">
              <span className="sm:hidden">End</span>
              <span className="hidden sm:inline">End Range Day</span>
            </button>
          </div>
        </div>

        {/* Slim stat strip */}
        <div className="border-t border-dashed border-[var(--border)] bg-[var(--well)]">
          <div className="mx-auto max-w-4xl flex items-center gap-2 px-4 sm:px-6 py-2 overflow-x-auto">
            <span
              className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded-full font-bold border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] shrink-0 tabular-nums"
              title="Rounds still in the bag"
            >
              <span className="text-[9.5px] uppercase tracking-[0.06em] text-[var(--subtle)] font-semibold">In bag</span>
              <span>{bagTotal.toLocaleString()}</span>
            </span>
            <span
              className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded-full font-bold border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] shrink-0 tabular-nums"
              title="Rounds fired this session"
            >
              <span className="text-[9.5px] uppercase tracking-[0.06em] text-[var(--subtle)] font-semibold">Fired</span>
              <span>{sessionFiredTotal.toLocaleString()}</span>
              {sessionLastShot && (
                <span className="font-normal text-[var(--muted)]">· {relativeTime(sessionLastShot.occurredAt)}</span>
              )}
            </span>
            {savedRanges.length > 0 && (
              <label className="inline-flex items-center gap-1 font-mono text-[11px] rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] shrink-0 pl-2.5 pr-1 py-0.5">
                <span className="text-[9.5px] uppercase tracking-[0.06em] text-[var(--subtle)] font-semibold" aria-hidden="true">Range</span>
                <select
                  aria-label="Tag range for this session"
                  disabled={savingRangeTag}
                  value={session.rangeId ?? ''}
                  onChange={(e) => void handleTagSessionRange(e.target.value ? Number(e.target.value) : null)}
                  className="bg-transparent font-mono text-[11px] font-semibold text-[var(--fg)] focus:outline-none cursor-pointer pr-6 py-0.5 max-w-[140px] truncate"
                >
                  <option value="">+ Tag range</option>
                  {savedRanges.map(r => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label
              className="inline-flex items-center gap-1 font-mono text-[11px] rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] shrink-0 pl-2.5 pr-1 py-0.5"
              title="Shot cooldown & undo window after shooting"
            >
              <span className="text-[9.5px] uppercase tracking-[0.06em] text-[var(--subtle)] font-semibold" aria-hidden="true">Hold</span>
              <select
                aria-label="Shot cooldown duration"
                value={shotCooldownMs}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setShotCooldownMs(next)
                  saveShotCooldownMs(next)
                }}
                className="bg-transparent font-mono text-[11px] font-semibold text-[var(--fg)] focus:outline-none cursor-pointer pr-6 py-0.5"
              >
                {SHOT_COOLDOWN_OPTIONS.map(opt => (
                  <option key={opt.ms} value={opt.ms}>{opt.label}</option>
                ))}
              </select>
            </label>
            {hasRangeGear && (
              <button
                type="button"
                onClick={() => {
                  setGearOpen(true)
                  requestAnimationFrame(() => {
                    gearSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  })
                }}
                className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded-full font-semibold border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] hover:opacity-85 cursor-pointer shrink-0 ml-auto transition"
              >
                <span className="text-[9.5px] uppercase tracking-[0.06em] text-[var(--subtle)]">Gear</span>
                <span className="tabular-nums">{gearItemCount}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-3.5 sm:px-6 py-4 sm:py-6 space-y-5 sm:space-y-6">
        {/* Per-weapon Load / Shoot / Return — Deck 3 swipeable deck + compact status dock */}
        <section>
          {weapons.length === 0 ? (
            <p className="text-[var(--subtle)] text-sm">No weapons selected for this range day.</p>
          ) : (
            (() => {
              const activeId = activeWeaponId ?? weapons[0]?.id ?? null
              const activeIdx = Math.max(0, weapons.findIndex(w => w.id === activeId))
              const ammoFor = (ww: Weapon) => {
                const loaded = gunLoaded.filter(g => g.weaponId === ww.id).reduce((s, g) => s + g.rounds, 0)
                const inBag = bag.filter(b => {
                  const t = typeForId(b.ammoTypeId)
                  return !!t && t.caliber === ww.caliber
                }).reduce((s, b) => s + b.inBag, 0)
                return { loaded, inBag, total: loaded + inBag }
              }
              const nextWithAmmoFor = (idx: number) => {
                for (let i = 1; i <= weapons.length; i++) {
                  const cand = weapons[(idx + i) % weapons.length]
                  if (cand.id === weapons[idx].id) continue
                  const a = ammoFor(cand)
                  if (a.total > 0) return { weapon: cand, readyRounds: a.total }
                }
                return null
              }

              const onDeckPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
                if (weapons.length <= 1) return
                if (e.pointerType === 'mouse' && e.button !== 0) return
                const target = e.target as HTMLElement | null
                if (target?.closest('button, input, select, textarea, a, label, [role="button"]')) return
                dragStateRef.current = {
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  locked: null,
                  dx: 0,
                }
              }

              const onDeckPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
                const st = dragStateRef.current
                if (!st || st.pointerId !== e.pointerId) return
                const dx = e.clientX - st.startX
                const dy = e.clientY - st.startY
                if (st.locked === null) {
                  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
                  if (Math.abs(dy) > Math.abs(dx)) {
                    st.locked = 'y'
                    return
                  }
                  st.locked = 'x'
                  setIsDraggingDeck(true)
                  try { deckViewportRef.current?.setPointerCapture(e.pointerId) } catch { /* ignore */ }
                }
                if (st.locked !== 'x') return
                st.dx = dx
                const atStart = activeIdx === 0 && dx > 0
                const atEnd = activeIdx === weapons.length - 1 && dx < 0
                setDragOffsetPx(atStart || atEnd ? dx * 0.25 : dx)
              }

              const finishDeckDrag = (e: React.PointerEvent<HTMLDivElement>) => {
                const st = dragStateRef.current
                if (!st || st.pointerId !== e.pointerId) return
                dragStateRef.current = null
                if (st.locked === 'x') {
                  const width = deckViewportRef.current?.clientWidth || 320
                  const threshold = Math.min(72, width * 0.16)
                  if (st.dx < -threshold && activeIdx < weapons.length - 1) {
                    setActiveWeaponId(weapons[activeIdx + 1].id)
                  } else if (st.dx > threshold && activeIdx > 0) {
                    setActiveWeaponId(weapons[activeIdx - 1].id)
                  }
                }
                setIsDraggingDeck(false)
                setDragOffsetPx(0)
              }

              const onDeckKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
                if (weapons.length <= 1) return
                const target = e.target as HTMLElement | null
                if (target?.closest('input, textarea, select')) return
                if (e.key === 'ArrowRight' && activeIdx < weapons.length - 1) {
                  e.preventDefault()
                  setActiveWeaponId(weapons[activeIdx + 1].id)
                } else if (e.key === 'ArrowLeft' && activeIdx > 0) {
                  e.preventDefault()
                  setActiveWeaponId(weapons[activeIdx - 1].id)
                }
              }

              return (
                <div className="flex flex-col gap-3" onKeyDown={onDeckKeyDown}>
                  <div
                    ref={deckViewportRef}
                    onPointerDown={onDeckPointerDown}
                    onPointerMove={onDeckPointerMove}
                    onPointerUp={finishDeckDrag}
                    onPointerCancel={finishDeckDrag}
                    className={`overflow-hidden rounded-2xl touch-pan-y ${weapons.length > 1 ? (isDraggingDeck ? 'cursor-grabbing select-none' : 'cursor-grab') : ''}`}
                  >
                    <div
                      className={`range-deck-track flex items-start ${isDraggingDeck ? 'dragging' : ''}`}
                      style={{ transform: `translateX(calc(${-activeIdx * 100}% + ${dragOffsetPx}px))` }}
                    >
                      {weapons.map((w, idx) => {
                        const isActive = idx === activeIdx
                        const loadedForW = gunLoaded.filter(g => g.weaponId === w.id).reduce((s, g) => s + g.rounds, 0)
                        const hasBagForCaliber = bag.some(b => {
                          const t = typeForId(b.ammoTypeId)
                          return !!t && t.caliber === w.caliber && b.inBag > 0
                        })
                        const recentShot = recentShotByWeapon[w.id] ?? null
                        const isOut = loadedForW === 0 && !hasBagForCaliber && !(recentShot && !recentShot.undone)
                        const wStrings = strings.filter(s => s.weaponId === w.id)
                        const wFired = wStrings.reduce((s, x) => s + x.rounds, 0)
                        const wLastShot = wStrings.length
                          ? wStrings.reduce((a, b) => (new Date(a.occurredAt) > new Date(b.occurredAt) ? a : b))
                          : null
                        const wLastShotAt = wLastShot?.occurredAt ?? null
                        let lastShotPhotoTarget: number | null = null
                        if (wLastShot) {
                          if (snappedTargetByStringId[wLastShot.id] != null) {
                            lastShotPhotoTarget = snappedTargetByStringId[wLastShot.id]
                          } else {
                            const shotMs = new Date(wLastShot.occurredAt).getTime()
                            const matchedPhoto = [...sessionPhotos]
                              .reverse()
                              .find((p) => {
                                const parsed = parseTargetCaption(p.caption)
                                if (parsed.isBaseline) return false
                                const photoMs = new Date(p.createdAt).getTime()
                                return Number.isFinite(photoMs) && photoMs >= shotMs - 2000
                              })
                            if (matchedPhoto) {
                              lastShotPhotoTarget = parseTargetCaption(matchedPhoto.caption).targetNum ?? activeTarget
                            }
                          }
                        }
                        const nextWithAmmo = nextWithAmmoFor(idx)
                        return (
                          <div key={w.id} className="w-full shrink-0" aria-hidden={!isActive}>
                            {isOut ? (
                              <OutOfAmmoCard
                                weapon={w}
                                firedTotal={wFired}
                                lastShotAt={wLastShotAt}
                                next={nextWithAmmo}
                                onNext={() => nextWithAmmo && setActiveWeaponId(nextWithAmmo.weapon.id)}
                                onBuyMore={() => setShowAcquire(true)}
                                deckPosition={{ index: idx, total: weapons.length }}
                              />
                            ) : (
                              <WeaponRangeCard
                                weapon={w}
                                bag={bag}
                                gunLoaded={gunLoaded}
                                strings={strings}
                                onAction={doAction}
                                typeForId={typeForId}
                                lastLoad={lastLoadByWeapon[w.id] ?? null}
                                onSetLastLoad={v => setLastLoadByWeapon(m => { const n = { ...m }; if (v) n[w.id] = v; else delete n[w.id]; return n })}
                                deckPosition={{ index: idx, total: weapons.length }}
                                recentShot={recentShot}
                                onUndoShot={(stringId) => undoRecentShot(w.id, stringId)}
                                onDismissShot={() => dismissRecentShot(w.id)}
                                shotCooldownMs={shotCooldownMs}
                                primaryPhotoId={weaponPhotos[w.id]?.photoId ?? null}
                                onSnapTarget={triggerSnapTarget}
                                snappingTarget={snappingTarget}
                                activeTarget={activeTarget}
                                lastShotPhotoTarget={lastShotPhotoTarget}
                                onOpenPaperwork={() => setPaperworkOpen(true)}
                                nfaDocCount={nfaDocCountForWeapon(w.id)}
                                hasMountedNfa={nfaMountedCountForWeapon(w.id) > 0}
                                activeDrill={activeDrill}
                              />
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  {/* Live Session Targets Strip */}
                  <input
                    ref={snapInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleSnapFile}
                    className="sr-only"
                  />
                  <PhotoGallery
                    entityType="range_day"
                    entityId={session.id}
                    variant="strip"
                    refreshKey={targetPhotosKey}
                    onChanged={setSessionPhotos}
                    activeTarget={activeTarget}
                    onSelectTarget={setActiveTarget}
                    onNewTargetBaseline={triggerNewTargetBaseline}
                    snappingBaseline={snappingBaseline}
                  />

                  {/* Deck 3: Compact status dock for 1-tap switching & at-a-glance gun status */}
                  {weapons.length > 1 && (
                    <div
                      role="tablist"
                      aria-label="Select active weapon"
                      className={`grid gap-2 ${weapons.length === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}
                    >
                      {weapons.map((w, idx) => {
                        const isActive = idx === activeIdx
                        const loadedForW = gunLoaded.filter(g => g.weaponId === w.id).reduce((s, g) => s + g.rounds, 0)
                        const hasBagForCaliber = bag.some(b => {
                          const t = typeForId(b.ammoTypeId)
                          return !!t && t.caliber === w.caliber && b.inBag > 0
                        })
                        const isOut = loadedForW === 0 && !hasBagForCaliber
                        const wFired = strings.filter(s => s.weaponId === w.id).reduce((s, x) => s + x.rounds, 0)
                        const statusText = isOut
                          ? 'Out of ammo'
                          : loadedForW > 0
                            ? `${loadedForW} loaded`
                            : wFired > 0
                              ? `Unloaded · ${wFired}`
                              : 'Unloaded'
                        return (
                          <button
                            key={w.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setActiveWeaponId(w.id)}
                            className={`rounded-xl border px-3 py-2 text-left transition-all duration-150 cursor-pointer flex flex-col gap-0.5 min-w-0 ${
                              isActive
                                ? 'bg-[var(--card)] border-[var(--fg)]'
                                : 'border-[var(--border)] bg-[var(--well)] hover:bg-[var(--card)] opacity-85 hover:opacity-100'
                            }`}
                          >
                            <span className="text-xs font-bold text-[var(--fg)] truncate w-full">
                              {w.name}
                            </span>
                            <span className={`font-mono text-[10.5px] tabular-nums flex items-center gap-1.5 truncate ${
                              isOut
                                ? 'text-[var(--danger)] font-semibold'
                                : loadedForW > 0
                                  ? 'text-[var(--accent)] font-semibold'
                                  : 'text-[var(--muted)]'
                            }`}>
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isOut
                                    ? 'bg-[var(--danger)]'
                                    : loadedForW > 0
                                      ? 'bg-[var(--accent)]'
                                      : 'bg-[var(--subtle)]'
                                }`}
                                aria-hidden="true"
                              />
                              <span className="truncate">{statusText}</span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })()
          )}
        </section>

        {/* Active Drill quick-tag bar + Capped Live Shooting Log */}
        <section className="space-y-2.5">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="recon-micro mr-1">ACTIVE DRILL</span>
              {QUICK_DRILL_PRESETS.map((preset) => {
                const on = activeDrill === preset
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setActiveDrill(on ? '' : preset)
                      setCustomDrillOpen(false)
                    }}
                    className={`font-mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
                      on
                        ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]'
                        : 'bg-[var(--well)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {preset}
                  </button>
                )
              })}
              {activeDrill && !(QUICK_DRILL_PRESETS as readonly string[]).includes(activeDrill) && (
                <button
                  type="button"
                  onClick={() => setActiveDrill('')}
                  className="font-mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full border bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)] cursor-pointer"
                  title="Click to clear custom drill"
                >
                  {activeDrill} ×
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCustomDrillDraft(
                    activeDrill && !(QUICK_DRILL_PRESETS as readonly string[]).includes(activeDrill) ? activeDrill : '',
                  )
                  setCustomDrillOpen(v => !v)
                }}
                className="font-mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full border border-dashed border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer transition-colors"
              >
                + Custom
              </button>
              {activeDrill && (
                <button
                  type="button"
                  onClick={() => { setActiveDrill(''); setCustomDrillOpen(false) }}
                  className="font-mono text-[10px] text-[var(--subtle)] hover:text-[var(--fg)] ml-auto cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            {customDrillOpen && (
              <form
                className="mt-2 flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const trimmed = customDrillDraft.trim()
                  setActiveDrill(trimmed)
                  setCustomDrillOpen(false)
                }}
              >
                <input
                  type="text"
                  maxLength={120}
                  value={customDrillDraft}
                  onChange={e => setCustomDrillDraft(e.target.value)}
                  placeholder="e.g. Mozambique, 25yd Zero, Strong Hand"
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] text-xs text-[var(--fg)] focus:outline-none focus:border-[var(--fg)]"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[var(--fg)] text-[var(--bg)] font-mono text-[11px] font-bold cursor-pointer hover:opacity-90"
                >
                  Set
                </button>
              </form>
            )}
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--well)]">
              <h2 className="recon-micro text-[var(--fg)]">Shooting Log</h2>
              <span className="font-mono text-[11px] font-semibold text-[var(--muted)] tabular-nums">
                {strings.length} {strings.length === 1 ? 'STRING' : 'STRINGS'} · {sessionFiredTotal.toLocaleString()} RDS
              </span>
            </div>
            {strings.length === 0 ? (
              <p className="px-4 py-4 text-[var(--subtle)] text-sm">No shots recorded yet.</p>
            ) : (
              <>
                <div className="divide-y divide-[var(--border)] max-h-[248px] overflow-y-auto">
                  {strings.slice().reverse().map(s => {
                    const isEditing = editingStringId === s.id
                    const isSaving = savingStringId === s.id
                    return (
                      <div key={s.id} className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-semibold text-[var(--fg)] truncate">
                                {weaponForId(s.weaponId)?.name ?? `Weapon #${s.weaponId}`}
                              </span>
                              {s.note ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditing) setEditingStringId(null)
                                    else { setEditingStringId(s.id); setEditingStringDraft(s.note ?? '') }
                                  }}
                                  className="font-mono text-[9.5px] font-bold uppercase tracking-[0.04em] px-2 py-0.5 rounded-full bg-[var(--well)] border border-[var(--border)] text-[var(--fg)] hover:border-[var(--muted)] cursor-pointer transition-colors"
                                  title="Edit drill tag"
                                >
                                  {s.note}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditing) setEditingStringId(null)
                                    else { setEditingStringId(s.id); setEditingStringDraft(activeDrill) }
                                  }}
                                  className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.04em] px-2 py-0.5 rounded-full border border-dashed border-[var(--border)] text-[var(--subtle)] hover:text-[var(--fg)] hover:border-[var(--muted)] cursor-pointer transition-colors"
                                >
                                  + Drill
                                </button>
                              )}
                            </div>
                            <p className="font-mono text-[11px] text-[var(--muted)] mt-0.5 truncate">
                              {typeForId(s.ammoTypeId)?.name ?? `Type #${s.ammoTypeId}`} · {relativeTime(s.occurredAt)}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-sm font-bold text-[var(--fg)] tabular-nums">
                              {s.rounds} <span className="text-[10px] font-semibold text-[var(--muted)]">RDS</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => deleteString(s.id)}
                              aria-label="Delete string"
                              className="font-mono text-[11px] text-[var(--subtle)] hover:text-[var(--danger)] cursor-pointer transition-colors"
                            >
                              Delete
                            </button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="mt-2 pt-2 border-t border-dashed border-[var(--border)] space-y-2">
                            <div className="flex flex-wrap gap-1">
                              {QUICK_DRILL_PRESETS.map(p => (
                                <button
                                  key={p}
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void updateStringNote(s.id, p)}
                                  className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full border cursor-pointer disabled:opacity-50 ${
                                    s.note === p
                                      ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]'
                                      : 'bg-[var(--well)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)]'
                                  }`}
                                >
                                  {p}
                                </button>
                              ))}
                              {s.note && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void updateStringNote(s.id, null)}
                                  className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] cursor-pointer disabled:opacity-50"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                            <form
                              className="flex items-center gap-1.5"
                              onSubmit={(e) => {
                                e.preventDefault()
                                void updateStringNote(s.id, editingStringDraft.trim() || null)
                              }}
                            >
                              <input
                                type="text"
                                maxLength={120}
                                value={editingStringDraft}
                                onChange={e => setEditingStringDraft(e.target.value)}
                                placeholder="Custom drill or note"
                                className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--well)] text-xs text-[var(--fg)] focus:outline-none focus:border-[var(--fg)]"
                              />
                              <button
                                type="submit"
                                disabled={isSaving}
                                className="px-2.5 py-1 rounded-lg bg-[var(--fg)] text-[var(--bg)] font-mono text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                {isSaving ? '…' : 'Save'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingStringId(null)}
                                className="px-2 py-1 rounded-lg border border-[var(--border)] text-[var(--muted)] font-mono text-[10.5px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </form>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
                {strings.length > 4 && (
                  <div className="border-t border-dashed border-[var(--border)] bg-[var(--well)] px-4 py-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--muted)]">
                    <span>Showing latest · scroll for earlier</span>
                    <span className="tabular-nums">{strings.length} total</span>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Range Bag — Recon duffel icon + stock badges */}
        <section>
          <details
            open={bagOpen}
            onToggle={e => setBagOpen(e.currentTarget.open)}
            className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden"
          >
            <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer list-none bg-[var(--well)]/70 hover:bg-[var(--well)] transition-colors">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] inline-flex items-center justify-center shrink-0" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <rect x="3" y="7" width="18" height="13" rx="2" />
                    <path d="M8 7v13" />
                    <path d="M16 7v13" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <span className="block text-sm font-bold text-[var(--fg)] leading-tight">Range Bag</span>
                  <span className="block font-mono text-[10.5px] text-[var(--muted)] tabular-nums mt-0.5">
                    {bagTotal.toLocaleString()} RDS · {bag.length} {bag.length === 1 ? 'type' : 'types'}
                  </span>
                </div>
              </div>
              <span className="recon-micro shrink-0">{bagOpen ? 'HIDE ▴' : 'SHOW ▾'}</span>
            </summary>

            <div className="border-t border-[var(--border)]">
              <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--well)]/40 border-b border-[var(--border)]">
                <span className="recon-micro">CONTENTS</span>
                <button type="button" onClick={() => setShowAcquire(true)}
                  className="font-mono text-[11px] font-bold px-3 py-1.5 bg-[var(--fg)] text-[var(--bg)] rounded-full hover:opacity-85 cursor-pointer transition">
                  + Buy More Ammo
                </button>
              </div>
              {bag.length === 0 ? (
                <p className="px-4 py-4 text-[var(--subtle)] text-sm">No ammo in bag.</p>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {bag.map(b => {
                    const type = typeForId(b.ammoTypeId)
                    const isEmpty = b.inBag <= 0
                    const isLow = b.inBag > 0 && b.inBag < 100
                    return (
                      <div key={b.ammoTypeId} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-sm font-semibold text-[var(--fg)] truncate">
                              {type?.name ?? `Type #${b.ammoTypeId}`}
                              {type?.caliber && (
                                <span className="text-[var(--muted)] font-normal"> · {type.caliber}</span>
                              )}
                            </p>
                            {isEmpty && (
                              <span className="font-mono text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">EMPTY</span>
                            )}
                            {isLow && (
                              <span className="font-mono text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-[var(--warn-soft)] text-[var(--warn)]">LOW</span>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-[var(--muted)] tabular-nums mt-0.5">
                            Took {b.taken.toLocaleString()}
                            {b.acquired > 0 ? ` · +${b.acquired.toLocaleString()} on-site` : ''}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className={`font-mono text-base font-bold tabular-nums leading-tight ${
                            isEmpty
                              ? 'text-[var(--danger)]'
                              : isLow
                                ? 'text-[var(--warn)]'
                                : 'text-[var(--fg)]'
                          }`}>
                            {b.inBag.toLocaleString()}
                          </p>
                          <p className="recon-micro text-[9px]">in bag</p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </details>
        </section>

        {/* Gear Packed peek — quick bench pack-up reference */}
        {hasRangeGear && (
          <section ref={gearSectionRef}>
            <details
              open={gearOpen}
              onToggle={e => setGearOpen(e.currentTarget.open)}
              className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden"
            >
              <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer list-none bg-[var(--well)]/70 hover:bg-[var(--well)] transition-colors">
                <div className="min-w-0">
                  <span className="block text-sm font-bold text-[var(--fg)] leading-tight">Gear Packed</span>
                  <span className="block font-mono text-[10.5px] text-[var(--muted)] tabular-nums mt-0.5">
                    {gearItemCount} {gearItemCount === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <span className="recon-micro shrink-0">{gearOpen ? 'HIDE ▴' : 'SHOW ▾'}</span>
              </summary>
              <div className="border-t border-[var(--border)] divide-y divide-[var(--border)]">
                {gearMags.length > 0 && (
                  <div className="px-4 py-3">
                    <p className="recon-micro mb-2">Magazines</p>
                    <div className="space-y-1.5">
                      {gearMags.map(m => {
                        const w = weaponForId(m.weaponId)
                        return (
                          <div key={m.magazineId} className="flex items-center justify-between gap-2 text-sm">
                            <div className="min-w-0">
                              <span className="font-medium text-[var(--fg)]">{m.label}</span>
                              {w && <span className="text-[var(--muted)]"> · {w.name}</span>}
                            </div>
                            <span className="font-mono text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-[var(--well)] border border-[var(--border)] text-[var(--fg)] shrink-0">
                              ×{m.quantity}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {gearAccessories.length > 0 && (
                  <div className="px-4 py-3">
                    <p className="recon-micro mb-2">Accessories</p>
                    <div className="space-y-1.5">
                      {gearAccessories.map(a => {
                        const w = a.weaponId != null ? weaponForId(a.weaponId) : null
                        return (
                          <div key={a.accessoryId} className="flex items-center justify-between gap-2 text-sm">
                            <div className="min-w-0">
                              <span className="font-medium text-[var(--fg)]">{a.name}</span>
                              <span className="text-xs text-[var(--muted)]">
                                {' '}· {getAccessoryCategoryMeta(a.category).label}{w ? ` · ${w.name}` : ''}
                              </span>
                            </div>
                            {a.mounted && (
                              <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--well)] border border-[var(--border)] text-[var(--muted)] shrink-0">
                                Mounted
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {gearEssentials.length > 0 && (
                  <div className="px-4 py-3">
                    <p className="recon-micro mb-2">Essentials</p>
                    <div className="flex flex-wrap gap-1.5">
                      {gearEssentials.map(e => (
                        <span key={e.id}
                          className="font-mono text-[11px] px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--well)] text-[var(--fg)]">
                          {e.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </details>
          </section>
        )}
      </main>
      <RangeDayPaperworkSheet
        open={paperworkOpen}
        onClose={() => setPaperworkOpen(false)}
        activeRange={activeRange}
        nfaItems={paperworkNfaItems}
        trustDocs={paperworkTrustDocs}
        walletDocs={paperworkWalletDocs}
        cachedDocIds={paperworkCachedIds}
        onCacheNow={handleCachePaperworkNow}
        caching={paperworkCaching}
      />
    </div>
  )
}

// ── Ammo Type Detail ──────────────────────────────────────────────────────

type EntryRow = { id: number; ammoTypeId: number; quantity: number; location: string; isBalancing: boolean; weaponId?: number | null }
type TxWithEntries = Omit<Transaction, 'entries'> & { entries: EntryRow[] }

// ── Ammo transaction history ──────────────────────────────────────────────
// Shared modern list used by both the caliber and ammo-type detail pages:
// a single divide-y card (no horizontal scroll), HistoryRow rows for
// standalone transactions, and collapsible range-day session rows.

function AmmoNet({ net }: { net: number }) {
  if (net === 0) return <span className="text-neutral-400 dark:text-neutral-500 text-sm">—</span>
  return (
    <span className={`font-semibold tabular-nums ${net > 0 ? 'text-green-700 dark:text-green-500' : 'text-red-600 dark:text-red-400'}`}>
      {net > 0 ? `+${net.toLocaleString()}` : net.toLocaleString()}
    </span>
  )
}

function AmmoHistorySubtitle({ parts }: { parts: React.ReactNode[] }) {
  const shown = parts.filter(p => p != null && p !== '')
  if (shown.length === 0) return null
  return (
    <span>
      {shown.map((p, i) => <span key={i}>{i > 0 ? ' · ' : ''}{p}</span>)}
    </span>
  )
}

function AmmoHistoryList({ blocks, expandedIds, onToggle, sessionMeta, labelForTx }: {
  blocks: HistoryBlock[]
  expandedIds: number[]
  onToggle: (sessionId: number) => void
  sessionMeta: (txs: HistoryRow[]) => { note: string; oldest: string; balance: number }
  labelForTx: (tx: TxWithEntries) => { title: React.ReactNode; subtitle?: React.ReactNode }
}) {
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const priceNode = (tx: TxWithEntries, net: number) => tx.price != null
    ? <span className="tabular-nums">${(tx.price / 100).toFixed(2)}{net > 0 ? ` · $${(tx.price / net / 100).toFixed(2)}/rd` : ''}</span>
    : null
  const rightNode = (net: number, balance: number) => (
    <span className="flex flex-col items-end leading-tight">
      <AmmoNet net={net} />
      <span className="text-[10px] font-normal tabular-nums text-neutral-400 dark:text-neutral-500">{balance.toLocaleString()} rds</span>
    </span>
  )
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-sm divide-y divide-neutral-100 dark:divide-neutral-800 overflow-hidden">
      {blocks.map(block => {
        if (block.kind === 'single') {
          const label = labelForTx(block.tx)
          return (
            <HistoryRow
              key={block.tx.id}
              date={fmtDate(block.tx.occurredAt)}
              chip={<TxChip type={block.tx.type} />}
              title={label.title}
              subtitle={<AmmoHistorySubtitle parts={[label.subtitle, priceNode(block.tx, block.net)]} />}
              right={rightNode(block.net, block.runningBalance)}
            />
          )
        }
        const meta = sessionMeta(block.txs)
        const expanded = expandedIds.includes(block.sessionId)
        const inner = block.txs.filter(r => !MECHANICAL_TX_TYPES.has(r.tx.type))
        return (
          <HistoryRow
            key={`session-${block.sessionId}`}
            date={fmtDate(meta.oldest)}
            chip={<span className="text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200">Range day</span>}
            title={meta.note}
            subtitle={`${block.txs.length} events`}
            right={rightNode(block.net, meta.balance)}
            expanded={expanded}
            onToggle={() => onToggle(block.sessionId)}
          >
            {inner.length === 0 ? (
              <p className="text-xs text-neutral-400 dark:text-neutral-500">No round changes recorded.</p>
            ) : (
              <div className="space-y-1.5">
                {inner.map(r => {
                  const label = labelForTx(r.tx)
                  return (
                    <div key={r.tx.id} className="flex items-center gap-2 text-sm">
                      <span className="w-14 shrink-0 text-[11px] tabular-nums text-neutral-400 dark:text-neutral-500">{fmtTime(r.tx.occurredAt)}</span>
                      <TxChip type={r.tx.type} />
                      <span className="min-w-0 truncate text-neutral-600 dark:text-neutral-400">
                        <span className="font-medium text-neutral-700 dark:text-neutral-300">{label.title}</span>
                        {label.subtitle ? <span> · {label.subtitle}</span> : null}
                      </span>
                      <span className="ml-auto shrink-0 pl-2"><AmmoNet net={r.net} /></span>
                    </div>
                  )
                })}
              </div>
            )}
          </HistoryRow>
        )
      })}
    </div>
  )
}

function AmmoTypeDetailView({ item, onBack, refreshKey = 0, onWeaponClick, onChanged }: { item: InventoryItem; onBack: () => void; refreshKey?: number; onWeaponClick?: (weaponId: number) => void; onChanged?: () => void }) {
  const [transactions, setTransactions] = useState<TxWithEntries[]>([])
  const [weapons, setWeapons] = useState<Weapon[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedSessions, setExpandedSessions] = useState<number[] | null>(null)

  useEffect(() => {
    setLoading(true)
    apiFetch(`/ammo/types/${item.id}/transactions`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(setTransactions)
      .catch(() => setTransactions([]))
      .finally(() => setLoading(false))
  }, [item.id, refreshKey])

  useEffect(() => {
    apiFetch('/weapons')
      .then(r => r.ok ? r.json() : [])
      .then(setWeapons)
      .catch(() => {})
  }, [])

  // Net change per transaction = sum of ALL non-balancing entries for this ammo type.
  // Equity (balancing) entries are excluded — they're accounting artefacts, not real rounds.
  // This gives the true real-world impact per transaction:
  //   acquisition  → +500   (rounds gained)
  //   expenditure  → -100   (rounds consumed)
  //   range_start  →    0   (moved storage→bag, nothing gained/lost overall)
  //   range_end    →  -50   (net rounds consumed at the range)
  //   on-site buy  → +200   (rounds added to bag, never hit storage)
  //   adjustment   →  ±X
  function netChange(tx: TxWithEntries): number {
    return tx.entries
      .filter(e => !e.isBalancing && e.ammoTypeId === item.id)
      .reduce((sum, e) => sum + e.quantity, 0)
  }

  // Sort oldest→newest to compute running balance, then reverse for display
  const rows = useMemo(() => {
    const sorted = [...transactions].sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    )
    let running = 0
    const withBalance = sorted.map(tx => {
      const net = netChange(tx)
      running += net
      return { tx, net, runningBalance: running }
    })
    return withBalance.reverse()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions])

  // Group range-day transactions (start → shots → end) into collapsible
  // session blocks, newest first; standalone transactions stay flat.
  const blocks = useHistoryBlocks(rows)
  const [historyFilter, setHistoryFilter] = useState<NetClass | 'all'>('all')
  const [showBuy, setShowBuy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editData, setEditData] = useState<Partial<AmmoType>>({})
  const [editError, setEditError] = useState('')
  const saveEdit = async () => {
    setEditError('')
    const res = await apiFetch(`/ammo/types/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify(editData),
    })
    if (!res.ok) {
      try { const d = await res.json(); setEditError(d.error || 'Error') } catch { setEditError('Error') }
      return
    }
    setEditing(false)
    onChanged?.()
  }
  const handleBuy = async (rows: AddAmmoRow[], note: string) => {
    for (const r of rows) {
      if (r.kind === 'existing') {
        await apiFetch('/ammo/transactions', {
          method: 'POST',
          body: JSON.stringify({
            type: 'acquisition',
            occurredAt: new Date().toISOString(),
            note: note || null,
            ...(r.price ? { price: Math.round(Number(r.price) * 100) } : {}),
            entries: [{ ammoTypeId: r.ammoTypeId, quantity: r.quantity }],
          }),
        })
      } else {
        const res = await apiFetch('/ammo/types', {
          method: 'POST',
          body: JSON.stringify({
            name: r.name,
            caliber: r.caliber,
            ...(r.brand ? { brand: r.brand } : {}),
            ...(r.grain ? { grain: Number(r.grain) } : {}),
          }),
        })
        if (!res.ok) continue
        const t = await res.json()
        await apiFetch('/ammo/transactions', {
          method: 'POST',
          body: JSON.stringify({
            type: 'acquisition',
            occurredAt: new Date().toISOString(),
            note: note || null,
            ...(r.price ? { price: Math.round(Number(r.price) * 100) } : {}),
            entries: [{ ammoTypeId: t.id, quantity: r.quantity }],
          }),
        })
      }
    }
    setShowBuy(false)
    onChanged?.()
  }

  const historyCounts = useMemo(() => {
    const counts: Record<NetClass | 'all', number> = { all: blocks.length, in: 0, out: 0, flat: 0 }
    for (const b of blocks) counts[classifyNet(b.net)] += 1
    return counts
  }, [blocks])
  const visibleBlocks = historyFilter === 'all' ? blocks : blocks.filter(b => classifyNet(b.net) === historyFilter)

  const defaultExpanded = blocks.find(b => b.kind === 'session')
  const expandedIds = expandedSessions ?? (defaultExpanded && defaultExpanded.kind === 'session' ? [defaultExpanded.sessionId] : [])
  const toggleSession = (sessionId: number) => {
    const base = expandedSessions ?? (defaultExpanded && defaultExpanded.kind === 'session' ? [defaultExpanded.sessionId] : [])
    setExpandedSessions(base.includes(sessionId) ? base.filter(id => id !== sessionId) : [...base, sessionId])
  }

  const sessionMeta = (txs: HistoryRow[]) => {
    const start = txs.find(r => r.tx.type === 'range_day_start')
    const note = start?.tx.note ?? txs.find(r => r.tx.note)?.tx.note ?? 'Range day'
    const oldest = txs[txs.length - 1].tx.occurredAt
    return { note, oldest, balance: txs[0].runningBalance }
  }

  const avgPrice = useMemo(() => {
    let totalCents = 0
    let totalRounds = 0
    for (const tx of transactions) {
      if (tx.price == null) continue
      const net = tx.entries.filter(e => !e.isBalancing && e.ammoTypeId === item.id).reduce((s, e) => s + e.quantity, 0)
      if (net > 0) { totalCents += tx.price; totalRounds += net }
    }
    if (totalRounds === 0) return null
    return { perRound: totalCents / totalRounds / 100, totalCents, totalRounds }
  }, [transactions, item.id])

  // Rounds fired per weapon — from range_day_shot entries (exact; end-of-day
  // auto-unloads never carry the range_day_shot type so they can't leak in).
  const byWeapon = useMemo(() => {
    const m = new Map<number, number>()
    for (const tx of transactions) {
      if (tx.type !== 'range_day_shot') continue
      for (const e of tx.entries) {
        if (!e.isBalancing && e.ammoTypeId === item.id && e.weaponId != null && e.quantity < 0) {
          m.set(e.weaponId, (m.get(e.weaponId) ?? 0) + -e.quantity)
        }
      }
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [transactions, item.id])

  const weaponName = (id: number) => weapons.find(w => w.id === id)?.name ?? `Weapon #${id}`

  const shotWeaponName = (tx: TxWithEntries) => {
    if (tx.type !== 'range_day_shot') return null
    const wId = tx.entries.find(e => !e.isBalancing && e.ammoTypeId === item.id && e.weaponId != null)?.weaponId
    return wId != null ? weaponName(wId) : null
  }

  // Rounds fired per week, last 12 weeks.
  const usage = useMemo(() => {
    const now = Date.now()
    const buckets = Array.from({ length: 12 }, (_, i) => ({
      rounds: 0,
      start: now - (11 - i) * 7 * 86400000 - 6 * 86400000,
    }))
    for (const tx of transactions) {
      if (tx.type !== 'range_day_shot') continue
      const rounds = tx.entries
        .filter(e => !e.isBalancing && e.ammoTypeId === item.id && e.weaponId != null && e.quantity < 0)
        .reduce((s, e) => s - e.quantity, 0)
      if (rounds <= 0) continue
      const idx = 11 - Math.floor((now - new Date(tx.occurredAt).getTime()) / (7 * 86400000))
      if (idx >= 0 && idx < 12) buckets[idx].rounds += rounds
    }
    return buckets.map((b, i) => ({
      key: i,
      rounds: b.rounds,
      label: new Date(b.start).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }),
    }))
  }, [transactions, item.id])

  const usageTotal = usage.reduce((s, w) => s + w.rounds, 0)
  // Weekly rounds stacked by firearm (top 3 guns + other) for the usage chart.
  const usageByGun: any = useMemo(() => {
    const tops = byWeapon.slice(0, 3).map(([id]) => id)
    const rows: any[] = usage.map(u => {
      const r: any = { key: u.key, label: u.label, other: 0 }
      for (const t of tops) r[`w${t}`] = 0
      return r
    })
    const now = Date.now()
    for (const tx of transactions) {
      if (tx.type !== 'range_day_shot') continue
      const idx = 11 - Math.floor((now - new Date(tx.occurredAt).getTime()) / (7 * 86400000))
      if (idx < 0 || idx >= 12) continue
      for (const e of tx.entries) {
        if (!e.isBalancing && e.ammoTypeId === item.id && e.weaponId != null && e.quantity < 0) {
          const k = tops.includes(e.weaponId) ? `w${e.weaponId}` : 'other'
          rows[idx][k] += -e.quantity
        }
      }
    }
    const totals = new Map<number, number>(byWeapon)
    const series: any[] = tops.map((id, i) => ({ key: `w${id}`, weaponId: id, name: weaponName(id), color: GUN_COLORS[i % GUN_COLORS.length], rounds: totals.get(id) ?? 0 }))
    const otherTotal = rows.reduce((s: number, r: any) => s + r.other, 0)
    if (otherTotal > 0) series.push({ key: 'other', weaponId: null, name: 'Other', color: '#71717a', rounds: otherTotal })
    return { rows, series, tops }
  }, [transactions, item.id, usage, byWeapon])
  const totalFired = byWeapon.reduce((s, [, r]) => s + r, 0)

  const totalBought = useMemo(() => {
    let sum = 0
    for (const tx of transactions) {
      if (tx.type !== 'acquisition') continue
      const net = tx.entries.filter(e => !e.isBalancing && e.ammoTypeId === item.id).reduce((s, e) => s + e.quantity, 0)
      if (net > 0) sum += net
    }
    return sum
  }, [transactions, item.id])

  return (
    <div>
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <button
          onClick={onBack}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors"
        >
          ← Inventory
        </button>
      </div>

      {/* Hero — identity + lifetime */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mt-4">
        {editing ? (
          <div className="flex flex-col gap-2">
            {editError && <p className="text-red-500 text-sm">{editError}</p>}
            <input value={editData.name ?? ''} onChange={e => setEditData(d => ({ ...d, name: e.target.value }))} placeholder="Name"
              className="text-sm px-2 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100" />
            <CaliberSelect value={editData.caliber ?? ''} onChange={v => setEditData(d => ({ ...d, caliber: v }))} />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={editData.grain ?? ''} onChange={e => setEditData(d => ({ ...d, grain: e.target.value === '' ? null : Number(e.target.value) }))} placeholder="Grain"
                className="text-sm px-2 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100" />
              <input value={editData.brand ?? ''} onChange={e => setEditData(d => ({ ...d, brand: e.target.value }))} placeholder="Brand"
                className="text-sm px-2 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100" />
            </div>
            <input value={editData.description ?? ''} onChange={e => setEditData(d => ({ ...d, description: e.target.value }))} placeholder="Description (optional)"
              className="text-sm px-2 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100" />
            <div className="flex gap-2 mt-1">
              <button onClick={saveEdit} className="text-xs px-3 py-1.5 bg-black text-white rounded-lg cursor-pointer hover:opacity-80">Save</button>
              <button onClick={() => setEditing(false)} className="text-xs px-3 py-1.5 border border-neutral-300 dark:border-neutral-700 rounded-lg cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800">Cancel</button>
            </div>
          </div>
        ) : (
          <>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
<div className="flex items-center gap-2">
              <h2 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100 truncate">{item.name}</h2>
              <button onClick={() => { setEditData({ name: item.name, caliber: item.caliber, grain: item.grain, brand: item.brand, description: item.description }); setEditing(true) }}
                className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 shrink-0 cursor-pointer" aria-label="Edit ammo type">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></svg>
              </button>
            </div>
            <div className="flex items-center gap-2 mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              <span className="bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded-full">{item.caliber}</span>
              {item.grain && <span>{item.grain}gr</span>}
              {item.brand && <span>· {item.brand}</span>}
              {item.description && <span>· {item.description}</span>}
            </div>
          </div>
          <div className="text-right shrink-0">
            <p className="text-3xl font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{item.balance.toLocaleString()}</p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mt-0.5">in storage</p>
            <button onClick={() => setShowBuy(true)} className="mt-2 text-sm px-4 py-2 bg-black text-white rounded-lg cursor-pointer hover:opacity-80">+ Log buy</button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2 py-3 text-center">
            <p className="text-lg font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{avgPrice ? `$${avgPrice.perRound.toFixed(2)}` : '—'}</p>
            <p className="text-[10px] text-neutral-400 dark:text-neutral-500">AVG PAID · $</p>
          </div>
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2 py-3 text-center">
            <p className="text-lg font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{totalBought > 0 ? `${totalBought.toLocaleString()}` : '—'}</p>
            <p className="text-[10px] text-neutral-400 dark:text-neutral-500">BOUGHT · RDS</p>
          </div>
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2 py-3 text-center">
            <p className="text-lg font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{avgPrice ? `$${(avgPrice.totalCents / 100).toFixed(2)}` : '—'}</p>
            <p className="text-[10px] text-neutral-400 dark:text-neutral-500">SPENT · $</p>
          </div>
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2 py-3 text-center">
            <p className="text-lg font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{totalFired > 0 ? `${totalFired.toLocaleString()}` : '—'}</p>
            <p className="text-[10px] text-neutral-400 dark:text-neutral-500">FIRED · RDS</p>
          </div>
        </div>
          </>
        )}
      </div>
      {showBuy && (
        <div className="mt-4">
          <AddAmmoModal ammoTypes={[item]} allowNew={false} caption={`Log a purchase of ${item.name}. Adds to your inventory.`} onSubmit={handleBuy} onClose={() => setShowBuy(false)} />
        </div>
      )}

      {/* Usage by firearm */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mt-4">
        <div className="flex items-baseline justify-between mb-2">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Usage by firearm</p>
          <p className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">{usageTotal.toLocaleString()} rds / 12 wks</p>
        </div>
        {usageByGun.series.length > 0 ? (
          <>
            <div className="h-[190px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={usageByGun.rows} margin={{ top: 8, right: 4, bottom: 0, left: -8 }} barCategoryGap="30%">
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: 'var(--chart-tick)', fontSize: 11 }} />
                  <YAxis hide />
                  <Tooltip content={<GunTooltip />} cursor={{ fill: 'var(--chart-grid)', opacity: 0.35 }} />
                  {usageByGun.series.map((s: any, si: number) => (
                    <Bar key={s.key} dataKey={s.key} name={s.name} stackId="rounds" fill={s.color} radius={si === usageByGun.series.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-col gap-1.5 mt-3">
              {usageByGun.series.map((s: any) => s.weaponId != null ? (
                <button key={s.key} type="button" onClick={() => onWeaponClick?.(s.weaponId)}
                  className="flex items-center gap-2 text-sm rounded-md px-1 -mx-1 py-0.5 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer transition-colors">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="truncate text-neutral-700 dark:text-neutral-300 font-medium">{s.name}</span>
                  <span className="ml-auto font-semibold tabular-nums text-neutral-900 dark:text-neutral-100 shrink-0">{s.rounds.toLocaleString()} rds</span>
                  <span className="text-neutral-300">›</span>
                </button>
              ) : (
                <div key={s.key} className="flex items-center gap-2 text-sm rounded-md px-1 -mx-1 py-0.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="truncate text-neutral-700 dark:text-neutral-300 font-medium">{s.name}</span>
                  <span className="ml-auto font-semibold tabular-nums text-neutral-900 dark:text-neutral-100 shrink-0">{s.rounds.toLocaleString()} rds</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-neutral-400 dark:text-neutral-500">No shots recorded yet.</p>
        )}
      </div>

      {/* Transaction history */}
      <h3 className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-3">
        Transaction History
      </h3>

      {loading ? (
        <p className="text-neutral-400 dark:text-neutral-500 text-sm">Loading...</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-8 text-center">
          <p className="text-neutral-400 dark:text-neutral-500 text-sm">No transactions yet for this ammo type.</p>
        </div>
      ) : (
        <HistoryFilter value={historyFilter} counts={historyCounts} onChange={setHistoryFilter} />
      )}
      {!loading && blocks.length > 0 && visibleBlocks.length === 0 && (
        <p className="text-neutral-400 dark:text-neutral-500 text-sm">No matching events for this filter.</p>
      )}
      {!loading && visibleBlocks.length > 0 && (
        <AmmoHistoryList
          blocks={visibleBlocks}
          expandedIds={expandedIds}
          onToggle={toggleSession}
          sessionMeta={sessionMeta}
          labelForTx={tx => ({ title: shotWeaponName(tx) ?? item.name, subtitle: tx.note ?? undefined })}
        />
      )}
    </div>
  )
}

// ── Caliber Detail View ───────────────────────────────────────────────────

function CaliberDetailView({ group, refreshKey = 0, onBack, onWeaponClick, onChanged, viewingItemId, onViewItem }: { group: CaliberGroup; refreshKey?: number; onBack: () => void; onWeaponClick?: (weaponId: number) => void; onChanged?: () => void; viewingItemId?: number | null; onViewItem?: (id: number | null) => void }) {
  const [txMap, setTxMap] = useState<Map<number, TxWithEntries>>(new Map())
  const [loading, setLoading] = useState(true)
  const [expandedSessions, setExpandedSessions] = useState<number[] | null>(null)
  const [historyFilter, setHistoryFilter] = useState<NetClass | 'all'>('all')
  const [showAddType, setShowAddType] = useState(false)

  const typeIds = useMemo(() => new Set(group.items.map(i => i.id)), [group])

  useEffect(() => {
    setLoading(true)
    Promise.all(
      group.items.map(item =>
        apiFetch(`/ammo/types/${item.id}/transactions`)
          .then(r => r.ok ? r.json() as Promise<TxWithEntries[]> : Promise.resolve([] as TxWithEntries[]))
      )
    ).then(results => {
      const map = new Map<number, TxWithEntries>()
      for (const txList of results) {
        for (const tx of txList) {
          if (!map.has(tx.id)) map.set(tx.id, tx)
        }
      }
      setTxMap(map)
      setLoading(false)
    })
  // refreshKey is intentionally included so a new transaction triggers a re-fetch.
  // group.caliber guards against fetching when the caliber hasn't changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.caliber, refreshKey])

  const rows = useMemo(() => {
    const sorted = [...txMap.values()].sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    )
    let running = 0
    return sorted.map(tx => {
      const net = tx.entries
        .filter(e => !e.isBalancing && typeIds.has(e.ammoTypeId))
        .reduce((sum, e) => sum + e.quantity, 0)
      running += net
      return { tx, net, runningBalance: running }
    }).reverse()
  }, [txMap, typeIds])

  // Caliber-level weighted average cost per round: sum the price of every
  // priced acquisition on this caliber and divide by the positive net rounds
  // gained across all of its ammo types (same logic as AmmoTypeDetailView).
  const caliberAvg = useMemo(() => {
    let totalCents = 0
    let totalRounds = 0
    for (const tx of txMap.values()) {
      if (tx.price == null) continue
      const net = tx.entries.filter(e => !e.isBalancing && typeIds.has(e.ammoTypeId)).reduce((s, e) => s + e.quantity, 0)
      if (net > 0) { totalCents += tx.price; totalRounds += net }
    }
    if (totalRounds === 0) return null
    return { perRound: totalCents / totalRounds / 100, totalCents, totalRounds }
  }, [txMap, typeIds])

  const typeNameById = useMemo(() => {
    const m = new Map<number, string>()
    for (const item of group.items) m.set(item.id, item.name)
    return m
  }, [group.items])

  const blocks = useHistoryBlocks(rows)

  const historyCounts = useMemo(() => {
    const counts: Record<NetClass | 'all', number> = { all: blocks.length, in: 0, out: 0, flat: 0 }
    for (const b of blocks) counts[classifyNet(b.net)] += 1
    return counts
  }, [blocks])
  const visibleBlocks = historyFilter === 'all' ? blocks : blocks.filter(b => classifyNet(b.net) === historyFilter)

  const defaultExpanded = blocks.find(b => b.kind === 'session')
  const expandedIds = expandedSessions ?? (defaultExpanded && defaultExpanded.kind === 'session' ? [defaultExpanded.sessionId] : [])
  const toggleSession = (sessionId: number) => {
    const base = expandedSessions ?? (defaultExpanded && defaultExpanded.kind === 'session' ? [defaultExpanded.sessionId] : [])
    setExpandedSessions(base.includes(sessionId) ? base.filter(id => id !== sessionId) : [...base, sessionId])
  }

  const sessionMeta = (txs: HistoryRow[]) => {
    const start = txs.find(r => r.tx.type === 'range_day_start')
    const note = start?.tx.note ?? txs.find(r => r.tx.note)?.tx.note ?? 'Range day'
    const oldest = txs[txs.length - 1].tx.occurredAt
    return { note, oldest, balance: txs[0].runningBalance }
  }

  // Burn-down: per-ammo-type running balance over time, shaped for Recharts.
  const burndown = useMemo(() => {
    const perType = group.items.map(item => {
      const pts = [...txMap.values()]
        .map(tx => ({
          at: new Date(tx.occurredAt).getTime(),
          net: tx.entries.filter(e => !e.isBalancing && e.ammoTypeId === item.id).reduce((s, e) => s + e.quantity, 0),
        }))
        .filter(p => p.net !== 0)
        .sort((a, b) => a.at - b.at)
      let run = 0
      return { item, steps: pts.map(p => { run += p.net; return { at: p.at, bal: run } }) }
    }).filter(s => s.steps.length > 0)
    if (perType.length === 0) return null
    const times = [...new Set(perType.flatMap(s => s.steps.map(p => p.at)))].sort((a, b) => a - b)
    const bals = new Map<number, number>()
    const rows = times.map(at => {
      const row: Record<string, number | string | null> = {
        t: at,
        label: new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      }
      for (const s of perType) {
        for (const p of s.steps) {
          if (p.at <= at) bals.set(s.item.id, p.bal)
        }
        row[`a${s.item.id}`] = bals.has(s.item.id) ? bals.get(s.item.id)! : null
      }
      return row
    })
    const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']
    return {
      rows,
      lines: perType.map((s, i) => ({
        key: `a${s.item.id}`,
        name: s.item.name,
        color: colors[i % colors.length],
        current: s.steps[s.steps.length - 1].bal,
      })),
      minLabel: new Date(times[0]).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }),
      maxLabel: new Date(times[times.length - 1]).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }),
    }
  }, [txMap, group.items])

  if (viewingItemId != null) {
    const liveItem = group.items.find(i => i.id === viewingItemId) ?? null
    if (liveItem) {
    return <div key={`ammo-type-${liveItem.id}`} className="anim-push"><AmmoTypeDetailView item={liveItem} refreshKey={refreshKey} onBack={() => onViewItem?.(null)} onWeaponClick={onWeaponClick} onChanged={onChanged} /></div>
    }
  }

  return (
    <div className="anim-stagger-children">
      {/* Back */}
      <div className="flex items-center gap-3 mb-6">
        <button
          onClick={onBack}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors"
        >
          ← Inventory
        </button>
      </div>

      {/* Caliber summary card */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mb-6">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{group.caliber}</h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
              {group.items.length} ammo type{group.items.length !== 1 ? 's' : ''}
            </p>
            {caliberAvg && (
              <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-1.5">
                <span className="font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">${caliberAvg.perRound.toFixed(2)}/rd</span>
                <span className="text-neutral-400 dark:text-neutral-500"> avg · across {caliberAvg.totalRounds.toLocaleString()} priced rds</span>
              </p>
            )}
          </div>
          <div className="text-right">
            <p className={`text-4xl font-bold ${balanceColor(group.totalBalance)}`}>
              {group.totalBalance.toLocaleString()}
            </p>
            <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-0.5">total rounds in storage</p>
          </div>
        </div>
      </div>

      {/* Burn-down per ammo type */}
      {burndown && (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mb-8">
          <div className="flex items-baseline justify-between mb-2">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Burn-down</p>
            <p className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">{burndown.minLabel} → {burndown.maxLabel}</p>
          </div>
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={burndown.rows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="t" tickLine={false} axisLine={false} minTickGap={40}
                  tick={{ fill: 'var(--chart-tick)', fontSize: 12 }}
                  tickFormatter={(t: number) => new Date(t).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })} />
                <YAxis tickLine={false} axisLine={false} width={44}
                  tick={{ fill: 'var(--chart-tick)', fontSize: 12 }}
                  tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `${v}`} />
                <Tooltip content={<BurndownTooltip />} cursor={{ stroke: 'var(--chart-grid)' }} />
                {burndown.lines.map(l => (
                  <Line key={l.key} dataKey={l.key} name={l.name} type="stepAfter"
                    stroke={l.color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3">
            {burndown.lines.map(l => (
              <span key={l.key} className="flex items-center gap-1.5 text-xs">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: l.color }} />
                <span className="truncate max-w-[160px] text-neutral-700 dark:text-neutral-300 font-medium">{l.name}</span>
                <span className="tabular-nums font-semibold text-neutral-900 dark:text-neutral-100">{l.current.toLocaleString()}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Per-type breakdown */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Ammo types</p>
        <button
          onClick={() => setShowAddType(true)}
          className="text-xs px-3 py-1.5 bg-black text-white rounded-lg cursor-pointer hover:opacity-80 transition-opacity"
        >
          + Add Type
        </button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-8">
        {group.items.map(item => (
          <button
            key={item.id}
            onClick={() => onViewItem?.(item.id)}
            className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 shadow-sm text-left hover:border-neutral-400 hover:shadow-md transition-all cursor-pointer group"
          >
            <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300 truncate group-hover:text-neutral-900 dark:group-hover:text-neutral-100">{item.name}</p>
            {(item.grain || item.brand) && (
              <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-0.5 truncate">
                {[item.grain ? `${item.grain}gr` : null, item.brand].filter(Boolean).join(' · ')}
              </p>
            )}
            <p className={`text-2xl font-bold mt-2 ${balanceColor(item.balance)}`}>{item.balance.toLocaleString()}</p>
            <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-0.5">rounds · tap for history</p>
          </button>
        ))}
      </div>

      {showAddType && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4 anim-backdrop" onClick={() => setShowAddType(false)}>
          <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 shadow-xl p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6 max-w-sm w-full anim-sheet" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Add {group.caliber} type</h3>
              <button onClick={() => setShowAddType(false)} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer" aria-label="Close">&times;</button>
            </div>
            <NewTypeForm
              initialCaliber={group.caliber}
              onSuccess={() => { setShowAddType(false); onChanged?.() }}
              onClose={() => setShowAddType(false)}
            />
          </div>
        </div>
      )}

      {/* Merged transaction history */}
      <h3 className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-3">
        Transaction History
      </h3>

      {loading ? (
        <p className="text-neutral-400 dark:text-neutral-500 text-sm">Loading...</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-8 text-center">
          <p className="text-neutral-400 dark:text-neutral-500 text-sm">No transactions yet for this caliber.</p>
        </div>
      ) : (
        <HistoryFilter value={historyFilter} counts={historyCounts} onChange={setHistoryFilter} />
      )}
      {!loading && blocks.length > 0 && visibleBlocks.length === 0 && (
        <p className="text-neutral-400 dark:text-neutral-500 text-sm">No matching events for this filter.</p>
      )}
      {!loading && visibleBlocks.length > 0 && (
        <AmmoHistoryList
          blocks={visibleBlocks}
          expandedIds={expandedIds}
          onToggle={toggleSession}
          sessionMeta={sessionMeta}
          labelForTx={tx => {
            const ids = [...new Set(tx.entries.filter(e => !e.isBalancing && typeIds.has(e.ammoTypeId)).map(e => e.ammoTypeId))]
            const name = ids.map(id => typeNameById.get(id)).filter(Boolean).join(', ')
            return { title: name || 'Ammo', subtitle: tx.note ?? undefined }
          }}
        />
      )}
    </div>
  )
}

function WeaponFormModal({
  weapon,
  unassignedAccessories = [],
  onClose,
  onSaved,
  onDelete,
}: {
  weapon?: Weapon | null
  unassignedAccessories?: WeaponAccessory[]
  onClose: () => void
  onSaved: (saved: Weapon, opts?: { openGear?: boolean }) => Promise<void> | void
  onDelete?: () => void
}) {
  const isEdit = Boolean(weapon)
  const [name, setName] = useState(weapon?.name ?? '')
  const [brand, setBrand] = useState(weapon?.brand ?? '')
  const [caliber, setCaliber] = useState(weapon?.caliber ?? '')
  const [type, setType] = useState(weapon?.type ?? 'handgun')
  const [serialNumber, setSerialNumber] = useState(weapon?.serialNumber ?? '')
  const [notes, setNotes] = useState(weapon?.notes ?? '')
  const [initialRounds, setInitialRounds] = useState(
    weapon && weapon.initialRounds > 0 ? String(weapon.initialRounds) : '',
  )
  // Purchase / FFL
  const [purchasedAt, setPurchasedAt] = useState(toDateInputValue(weapon?.purchasedAt))
  const [vendor, setVendor] = useState(weapon?.vendor ?? '')
  const [purchasePrice, setPurchasePrice] = useState(centsToDollarsInput(weapon?.purchasePriceCents))
  const [fflName, setFflName] = useState(weapon?.fflName ?? '')
  const [fflTransferFee, setFflTransferFee] = useState(centsToDollarsInput(weapon?.fflTransferFeeCents))
  const [orderNumber, setOrderNumber] = useState(weapon?.orderNumber ?? '')
  const hasPurchaseInfo = Boolean(weapon?.purchasedAt || weapon?.vendor || weapon?.purchasePriceCents != null || weapon?.fflName || weapon?.fflTransferFeeCents != null || weapon?.orderNumber)
  const [purchaseOpen, setPurchaseOpen] = useState(hasPurchaseInfo)
  // NFA
  const [isNfa, setIsNfa] = useState(Boolean(weapon?.isNfa))
  const [nfaStatus, setNfaStatus] = useState<NfaStatus>(weapon?.nfaStatus === 'pending' ? 'pending' : 'approved')
  const [nfaType, setNfaType] = useState<NfaType | ''>((weapon?.nfaType as NfaType) ?? '')
  const [nfaFormType, setNfaFormType] = useState<NfaFormType | ''>((weapon?.nfaFormType as NfaFormType) ?? '')
  const [nfaControlNumber, setNfaControlNumber] = useState(weapon?.nfaControlNumber ?? '')
  const [nfaSubmittedAt, setNfaSubmittedAt] = useState(toDateInputValue(weapon?.nfaSubmittedAt))
  const [nfaApprovedAt, setNfaApprovedAt] = useState(toDateInputValue(weapon?.nfaApprovedAt))
  const [nfaRegistrationType, setNfaRegistrationType] = useState<NfaRegistrationType | ''>((weapon?.nfaRegistrationType as NfaRegistrationType) ?? '')
  const [nfaTrustDocumentId, setNfaTrustDocumentId] = useState<number | ''>(weapon?.nfaTrustDocumentId ?? '')
  const [nfaEngravingText, setNfaEngravingText] = useState(weapon?.nfaEngravingText ?? '')
  const [nfaBarrelLength, setNfaBarrelLength] = useState(weapon?.nfaBarrelLength ?? '')
  const [nfaOverallLength, setNfaOverallLength] = useState(weapon?.nfaOverallLength ?? '')
  const [trustDocs, setTrustDocs] = useState<DocumentItem[]>([])

  const [safeGearOpen, setSafeGearOpen] = useState(false)
  const [selectedGearIds, setSelectedGearIds] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isNfa || nfaRegistrationType !== 'trust') return
    let cancelled = false
    fetchEntityDocuments('user').then((rows) => {
      if (!cancelled) setTrustDocs(rows.filter((d) => d.category === 'trust'))
    }).catch(() => { if (!cancelled) setTrustDocs([]) })
    return () => { cancelled = true }
  }, [isNfa, nfaRegistrationType])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const toggleGear = (accId: number) => {
    setSelectedGearIds(prev => (prev.includes(accId) ? prev.filter(id => id !== accId) : [...prev, accId]))
  }

  const save = async (openGear = false) => {
    setError('')
    const trimmedName = name.trim()
    if (!trimmedName || !caliber) {
      setError('Name and caliber are required')
      return
    }
    setBusy(true)
    const payload: Record<string, unknown> = {
      name: trimmedName,
      brand: brand.trim() || null,
      caliber,
      type,
      serialNumber: serialNumber.trim() || null,
      notes: notes.trim() || null,
      initialRounds: initialRounds ? Math.max(0, Math.floor(Number(initialRounds))) : 0,
      purchasedAt: purchasedAt || null,
      vendor: vendor.trim() || null,
      purchasePriceCents: dollarsToCents(purchasePrice),
      fflName: fflName.trim() || null,
      fflTransferFeeCents: dollarsToCents(fflTransferFee),
      orderNumber: orderNumber.trim() || null,
      isNfa,
      nfaStatus: isNfa ? nfaStatus : null,
      nfaType: isNfa && nfaType ? nfaType : null,
      nfaFormType: isNfa && nfaFormType ? nfaFormType : null,
      nfaControlNumber: isNfa ? (nfaControlNumber.trim() || null) : null,
      nfaSubmittedAt: isNfa && nfaSubmittedAt ? nfaSubmittedAt : null,
      nfaApprovedAt: isNfa && nfaApprovedAt ? nfaApprovedAt : null,
      nfaRegistrationType: isNfa && nfaRegistrationType ? nfaRegistrationType : null,
      nfaTrustDocumentId: isNfa && nfaRegistrationType === 'trust' && nfaTrustDocumentId !== '' ? Number(nfaTrustDocumentId) : null,
      nfaEngravingText: isNfa ? (nfaEngravingText.trim() || null) : null,
      nfaBarrelLength: isNfa ? (nfaBarrelLength.trim() || null) : null,
      nfaOverallLength: isNfa ? (nfaOverallLength.trim() || null) : null,
    }

    const res = await apiFetch(isEdit ? `/weapons/${weapon!.id}` : '/weapons', {
      method: isEdit ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    })

    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Failed to save weapon' }))
      setError(d.error || 'Failed to save weapon')
      setBusy(false)
      return
    }

    const saved: Weapon = await res.json()

    // On create, attach any selected gear from Safe
    if (!isEdit && selectedGearIds.length > 0) {
      await Promise.all(
        selectedGearIds.map(accId =>
          apiFetch(`/weapons/accessories/${accId}`, {
            method: 'PATCH',
            body: JSON.stringify({ weaponId: saved.id, mounted: true }),
          }).catch(() => {}),
        ),
      )
    }

    setBusy(false)
    await onSaved(saved, { openGear })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    save(false)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4 anim-backdrop"
      onClick={() => { if (!busy) onClose() }}
    >
      <div
        className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 shadow-xl max-w-lg w-full max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                {isEdit ? 'Edit Weapon' : 'New Weapon'}
              </h3>
              <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-0.5">
                {isEdit ? weapon!.name : 'Add a firearm to your armory'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { if (!busy) onClose() }}
              className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer"
              aria-label="Close"
            >
              ×
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3.5">
            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                autoFocus
                required
                placeholder="e.g. Glock 19 Gen 5"
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Brand
                </label>
                <BrandSelect value={brand} onChange={setBrand} />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Type <span className="text-red-500">*</span>
                </label>
                <select
                  value={type}
                  onChange={e => setType(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900"
                >
                  <option value="handgun">Handgun</option>
                  <option value="rifle">Rifle</option>
                  <option value="shotgun">Shotgun</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Caliber <span className="text-red-500">*</span>
              </label>
              <CaliberSelect value={caliber} onChange={setCaliber} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Serial Number
                </label>
                <input
                  type="text"
                  placeholder="Optional"
                  value={serialNumber}
                  onChange={e => setSerialNumber(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Initial Rounds (pre-app)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="0"
                  value={initialRounds}
                  onChange={e => setInitialRounds(e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))}
                  className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900"
                />
              </div>
            </div>
            <p className="text-[11px] text-neutral-400 dark:text-neutral-500 -mt-2">
              Rounds fired before tracking count toward total rounds and maintenance schedules.
            </p>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                placeholder="Optional notes (barrel length, finish, trigger, etc.)"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900 resize-y"
              />
            </div>

            {/* Purchase & FFL Details */}
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 overflow-hidden">
              <button
                type="button"
                onClick={() => setPurchaseOpen(o => !o)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <span>Purchase &amp; FFL Details</span>
                  {(dollarsToCents(purchasePrice) != null || dollarsToCents(fflTransferFee) != null) && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums">
                      Total {formatMoneyCents((dollarsToCents(purchasePrice) ?? 0) + (dollarsToCents(fflTransferFee) ?? 0))}
                    </span>
                  )}
                </span>
                <span className="text-neutral-400 dark:text-neutral-500">{purchaseOpen ? '▾' : '▸'}</span>
              </button>
              {purchaseOpen && (
                <div className="border-t border-neutral-200 dark:border-neutral-700 p-3 space-y-3 bg-neutral-50/50 dark:bg-neutral-800/20">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Purchase Date</label>
                      <input type="date" value={purchasedAt} onChange={e => setPurchasedAt(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Vendor</label>
                      <input type="text" value={vendor} onChange={e => setVendor(e.target.value)} placeholder="Store / seller" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Purchase Price</label>
                      <input type="text" inputMode="decimal" value={purchasePrice} onChange={e => setPurchasePrice(e.target.value)} placeholder="0.00" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">FFL Transfer Fee</label>
                      <input type="text" inputMode="decimal" value={fflTransferFee} onChange={e => setFflTransferFee(e.target.value)} placeholder="0.00" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Transferring FFL</label>
                      <input type="text" value={fflName} onChange={e => setFflName(e.target.value)} placeholder="FFL / dealer name" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Order / Invoice #</label>
                      <input type="text" value={orderNumber} onChange={e => setOrderNumber(e.target.value)} placeholder="Optional" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                  </div>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Total is calculated as purchase price + transfer fee.</p>
                </div>
              )}
            </div>

            {/* NFA */}
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white dark:bg-neutral-900">
                <div>
                  <p className="text-xs font-medium text-neutral-700 dark:text-neutral-200">NFA Regulated Item</p>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Track Form 1/4, tax stamp status, and trust.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsNfa(v => !v)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${isNfa ? 'bg-neutral-900 dark:bg-white' : 'bg-neutral-300 dark:bg-neutral-700'}`}
                  aria-pressed={isNfa}
                  aria-label="Toggle NFA regulated item"
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-neutral-900 transition-transform ${isNfa ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
              {isNfa && (
                <div className="border-t border-neutral-200 dark:border-neutral-700 p-3 space-y-3 bg-neutral-50/50 dark:bg-neutral-800/20">
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 bg-white dark:bg-neutral-900">
                      {(['pending', 'approved'] as const).map(s => (
                        <button key={s} type="button" onClick={() => setNfaStatus(s)} className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md cursor-pointer ${nfaStatus === s ? (s === 'approved' ? 'bg-green-600 text-white' : 'bg-amber-500 text-white') : 'text-neutral-600 dark:text-neutral-300'}`}>
                          {s === 'pending' ? 'Pending' : 'Approved'}
                        </button>
                      ))}
                    </div>
                    {nfaStatus === 'pending' && nfaSubmittedAt && (
                      <span className="text-[11px] px-2 py-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        Waiting {nfaWaitingDays(nfaSubmittedAt)}d
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">NFA Type</label>
                      <select value={nfaType} onChange={e => setNfaType(e.target.value as NfaType | '')} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900">
                        <option value="">Select…</option>
                        <option value="sbr">SBR</option>
                        <option value="suppressor">Suppressor</option>
                        <option value="sbs">SBS</option>
                        <option value="aow">AOW</option>
                        <option value="dd">DD</option>
                        <option value="mg">MG</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Form Type</label>
                      <select value={nfaFormType} onChange={e => setNfaFormType(e.target.value as NfaFormType | '')} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900">
                        <option value="">Select…</option>
                        <option value="form_1">Form 1</option>
                        <option value="form_4">Form 4</option>
                        <option value="form_5">Form 5</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Control / Permit #</label>
                      <input type="text" value={nfaControlNumber} onChange={e => setNfaControlNumber(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Registered To</label>
                      <select value={nfaRegistrationType} onChange={e => setNfaRegistrationType(e.target.value as NfaRegistrationType | '')} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900">
                        <option value="">Select…</option>
                        <option value="individual">Individual</option>
                        <option value="trust">Trust</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Submitted Date</label>
                      <input type="date" value={nfaSubmittedAt} onChange={e => setNfaSubmittedAt(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className={`block text-[11px] font-medium mb-1 ${nfaStatus === 'pending' ? 'text-neutral-400 dark:text-neutral-500' : 'text-neutral-600 dark:text-neutral-300'}`}>Approval Date {nfaStatus === 'pending' && <span>(optional)</span>}</label>
                      <input type="date" value={nfaApprovedAt} onChange={e => setNfaApprovedAt(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                  </div>

                  {nfaRegistrationType === 'trust' && (
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Trust Document</label>
                      {trustDocs.length > 0 ? (
                        <select value={nfaTrustDocumentId === '' ? '' : String(nfaTrustDocumentId)} onChange={e => setNfaTrustDocumentId(e.target.value ? Number(e.target.value) : '')} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900">
                          <option value="">Select trust PDF…</option>
                          {trustDocs.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                        </select>
                      ) : (
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">No Trust document uploaded yet. Upload one in Documents/Vault (category: Trust), then select it here.</p>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Engraving Text</label>
                      <input type="text" value={nfaEngravingText} onChange={e => setNfaEngravingText(e.target.value)} placeholder="Trust / maker engraving" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Barrel Length</label>
                      <input type="text" value={nfaBarrelLength} onChange={e => setNfaBarrelLength(e.target.value)} placeholder={'e.g. 10.3"'} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Overall Length (OAL)</label>
                      <input type="text" value={nfaOverallLength} onChange={e => setNfaOverallLength(e.target.value)} placeholder={'e.g. 26.5"'} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {!isEdit && unassignedAccessories.length > 0 && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/40 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSafeGearOpen(o => !o)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-neutral-800 cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <span>Attach gear from Safe</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300 tabular-nums">
                      {selectedGearIds.length > 0
                        ? `${selectedGearIds.length} selected`
                        : `${unassignedAccessories.length} available`}
                    </span>
                  </span>
                  <span className="text-neutral-400 dark:text-neutral-500">{safeGearOpen ? '▾' : '▸'}</span>
                </button>
                {safeGearOpen && (
                  <div className="border-t border-neutral-200 dark:border-neutral-700 divide-y divide-neutral-100 dark:divide-neutral-800 max-h-44 overflow-y-auto">
                    {unassignedAccessories.map(acc => {
                      const meta = getAccessoryCategoryMeta(acc.category)
                      const checked = selectedGearIds.includes(acc.id)
                      return (
                        <label
                          key={acc.id}
                          className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-neutral-100/60 dark:hover:bg-neutral-800/70"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleGear(acc.id)}
                            className="rounded border-neutral-300 dark:border-neutral-600 cursor-pointer"
                          />
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${meta.chipClass}`}>
                            {meta.label}
                          </span>
                          <span className="font-medium text-neutral-800 dark:text-neutral-100 truncate">
                            {acc.name}
                          </span>
                          {acc.brand && (
                            <span className="text-neutral-400 dark:text-neutral-500 truncate ml-auto">
                              {acc.brand}
                            </span>
                          )}
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {error && <p className="text-red-500 text-xs">{error}</p>}

            <div className="flex items-center justify-between gap-2 pt-3 mt-1 border-t border-neutral-100 dark:border-neutral-800 flex-wrap">
              <div>
                {isEdit && onDelete && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onDelete}
                    className="px-3 py-2 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 rounded-lg text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                  >
                    Delete weapon
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 ml-auto flex-wrap">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="px-3.5 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                {!isEdit && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => save(true)}
                    className="px-3.5 py-2 border border-neutral-900 dark:border-neutral-200 text-neutral-900 dark:text-neutral-100 rounded-lg text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Saving…' : 'Create & Add Gear →'}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 rounded-lg text-sm font-medium hover:opacity-85 cursor-pointer disabled:opacity-50 transition-opacity"
                >
                  {busy ? 'Saving…' : isEdit ? 'Save Changes' : 'Create'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

type MaintenancePreset = {
  label: string
  name: string
  afterFiring: boolean
  intervalRounds: number | null
  intervalDays: number | null
  instructions: string | null
  autoSupersedeName?: string
}

const MAINTENANCE_PRESETS: MaintenancePreset[] = [
  { label: 'Field Clean', name: 'Field Clean', afterFiring: true, intervalRounds: null, intervalDays: null, instructions: 'Field strip, wipe bore & feed ramp, relube rails and barrel hood.' },
  { label: 'Deep Clean', name: 'Deep Clean', afterFiring: false, intervalRounds: 1000, intervalDays: null, instructions: 'Full detail strip, clean firing pin channel, extractor, and inspect springs.', autoSupersedeName: 'Field Clean' },
  { label: 'Magazine Maintenance', name: 'Magazine Maintenance', afterFiring: false, intervalRounds: 1000, intervalDays: null, instructions: 'Disassemble magazines, wipe bodies & followers, inspect feed lips and springs.' },
  { label: 'Optic Battery', name: 'Optic Battery', afterFiring: false, intervalRounds: null, intervalDays: 365, instructions: 'Replace optic battery and verify zero & mounting screws.' },
  { label: 'Recoil Spring', name: 'Recoil Spring', afterFiring: false, intervalRounds: 5000, intervalDays: null, instructions: 'Inspect and replace recoil spring assembly.' },
]

function MaintenanceModal({ weapon, totalRounds, maintenance, initialTab, onClose, onSaved }: {
  weapon: Weapon
  totalRounds: number
  maintenance: WeaponMaintenanceData
  initialTab?: 'log' | 'schedules'
  onClose: () => void
  onSaved: () => Promise<void> | void
}) {
  const confirmDialog = useConfirm()
  const { schedules, logs } = maintenance
  const evals = useMemo(() => evalWeaponSchedules(weapon, totalRounds, maintenance), [weapon, totalRounds, maintenance])

  const [activeTab, setActiveTab] = useState<'log' | 'schedules'>(initialTab ?? (schedules.length > 0 ? 'log' : 'schedules'))
  const [expandedInstr, setExpandedInstr] = useState<Record<number, boolean>>({})

  const toDateInput = (d: Date) => {
    const yr = d.getFullYear()
    const mo = String(d.getMonth() + 1).padStart(2, '0')
    const dy = String(d.getDate()).padStart(2, '0')
    return `${yr}-${mo}-${dy}`
  }
  const todayStr = () => toDateInput(new Date())

  // Log view state
  const [logMode, setLogMode] = useState<'scheduled' | 'adhoc'>(schedules.length > 0 ? 'scheduled' : 'adhoc')
  const [selectedScheduleIds, setSelectedScheduleIds] = useState<number[]>(() => {
    const dueIds = evals.filter(e => e.isDue).map(e => e.schedule.id)
    if (dueIds.length > 0) return dueIds
    return schedules.length > 0 ? [schedules[0].id] : []
  })
  const [adhocTitle, setAdhocTitle] = useState('')
  const [logRounds, setLogRounds] = useState<string>(String(totalRounds))
  const [logDate, setLogDate] = useState<string>(todayStr)
  const [note, setNote] = useState('')
  const [logging, setLogging] = useState(false)
  const [logError, setLogError] = useState('')

  // Schedule editor state
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingScheduleId, setEditingScheduleId] = useState<number | null>(null)
  const [schedName, setSchedName] = useState('')
  const [schedAfterFiring, setSchedAfterFiring] = useState(false)
  const [schedRounds, setSchedRounds] = useState('')
  const [schedDays, setSchedDays] = useState('')
  const [customRounds, setCustomRounds] = useState(false)
  const [customDays, setCustomDays] = useState(false)
  const [schedInstructions, setSchedInstructions] = useState('')
  const [schedSupersedes, setSchedSupersedes] = useState<number[]>([])
  const [schedBaselineMode, setSchedBaselineMode] = useState<'now' | 'past' | 'zero'>(totalRounds > 0 ? 'now' : 'zero')
  const [schedBaselineRounds, setSchedBaselineRounds] = useState<string>(String(totalRounds))
  const [schedBaselineDate, setSchedBaselineDate] = useState<string>(todayStr)
  const [savingSched, setSavingSched] = useState(false)
  const [schedError, setSchedError] = useState('')

  // Keep selected schedule IDs valid if schedules change
  useEffect(() => {
    const validIds = new Set(schedules.map(s => s.id))
    setSelectedScheduleIds(prev => prev.filter(id => validIds.has(id)))
    if (schedules.length === 0 && logMode === 'scheduled') setLogMode('adhoc')
  }, [schedules, logMode])

  const scheduleById = useMemo(() => new Map(schedules.map(s => [s.id, s])), [schedules])

  // Compute which schedules are covered via superseding by currently checked schedules
  const coveredBySupersede = useMemo(() => {
    const map = new Map<number, string>()
    for (const sid of selectedScheduleIds) {
      const s = scheduleById.get(sid)
      if (!s) continue
      const expanded = expandSupersedesClient([sid], schedules)
      for (const targetId of expanded) {
        if (targetId !== sid && !map.has(targetId)) {
          map.set(targetId, s.name)
        }
      }
    }
    return map
  }, [selectedScheduleIds, scheduleById, schedules])

  const toggleScheduleSelect = (id: number) => {
    setSelectedScheduleIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const selectedWithInstructions = useMemo(() => {
    const allIds = new Set([...selectedScheduleIds, ...coveredBySupersede.keys()])
    return schedules.filter(s => allIds.has(s.id) && s.instructions)
  }, [selectedScheduleIds, coveredBySupersede, schedules])

  const handleLogMaintenance = async () => {
    setLogError('')
    if (logMode === 'scheduled' && selectedScheduleIds.length === 0) {
      setLogError('Select at least one schedule or switch to Ad-hoc.')
      return
    }
    if (logMode === 'adhoc' && !adhocTitle.trim()) {
      setLogError('Enter a title for the maintenance item.')
      return
    }
    const parsedRounds = logRounds.trim() === '' ? totalRounds : Number(logRounds)
    if (!Number.isFinite(parsedRounds) || parsedRounds < 0) {
      setLogError('Round count must be a non-negative number.')
      return
    }
    const performedAt = logDate && logDate !== todayStr()
      ? new Date(`${logDate}T12:00:00`).toISOString()
      : new Date().toISOString()
    setLogging(true)
    const payload = logMode === 'scheduled'
      ? { scheduleIds: selectedScheduleIds, roundCountAtMaintenance: Math.floor(parsedRounds), performedAt, note: note.trim() || null }
      : { title: adhocTitle.trim(), roundCountAtMaintenance: Math.floor(parsedRounds), performedAt, note: note.trim() || null }
    const res = await apiFetch(`/weapons/${weapon.id}/maintenance/logs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    setLogging(false)
    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Failed to log maintenance' }))
      setLogError(d.error || 'Failed to log maintenance')
      return
    }
    setNote('')
    setAdhocTitle('')
    setLogRounds(String(totalRounds))
    setLogDate(todayStr())
    await onSaved()
  }

  const handleDeleteLog = async (logId: number) => {
    const ok = await confirmDialog({
      title: 'Delete maintenance log?',
      message: 'This permanently removes this maintenance log entry.',
      confirmLabel: 'Delete',
    })
    if (!ok) return
    const res = await apiFetch(`/weapons/${weapon.id}/maintenance/logs/${logId}`, { method: 'DELETE' })
    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Failed to delete' }))
      alert(d.error || 'Failed to delete')
      return
    }
    await onSaved()
  }

  const openNewScheduleEditor = () => {
    setEditingScheduleId(null)
    setSchedName('')
    setSchedAfterFiring(false)
    setSchedRounds('')
    setSchedDays('')
    setCustomRounds(false)
    setCustomDays(false)
    setSchedInstructions('')
    setSchedSupersedes([])
    setSchedBaselineMode(totalRounds > 0 ? 'now' : 'zero')
    setSchedBaselineRounds(String(totalRounds))
    setSchedBaselineDate(todayStr())
    setSchedError('')
    setEditorOpen(true)
  }

  const openEditScheduleEditor = (s: WeaponMaintenanceSchedule) => {
    setEditingScheduleId(s.id)
    setSchedName(s.name)
    setSchedAfterFiring(s.afterFiring)
    const rStr = s.intervalRounds != null ? String(s.intervalRounds) : ''
    const dStr = s.intervalDays != null ? String(s.intervalDays) : ''
    setSchedRounds(rStr)
    setSchedDays(dStr)
    setCustomRounds(rStr !== '' && !['250', '500', '1000', '5000'].includes(rStr))
    setCustomDays(dStr !== '' && !['30', '90', '180', '365'].includes(dStr))
    setSchedInstructions(s.instructions ?? '')
    setSchedSupersedes(Array.isArray(s.supersedesScheduleIds) ? s.supersedesScheduleIds : [])
    if (s.baselineRounds != null || s.baselineAt != null) {
      setSchedBaselineMode('past')
      setSchedBaselineRounds(String(s.baselineRounds ?? 0))
      setSchedBaselineDate(s.baselineAt ? toDateInput(new Date(s.baselineAt)) : todayStr())
    } else {
      setSchedBaselineMode('zero')
      setSchedBaselineRounds(String(totalRounds))
      setSchedBaselineDate(todayStr())
    }
    setSchedError('')
    setEditorOpen(true)
  }

  const applyPreset = (preset: MaintenancePreset) => {
    const supersedes: number[] = []
    if (preset.autoSupersedeName) {
      const match = schedules.find(s => s.name.toLowerCase() === preset.autoSupersedeName!.toLowerCase())
      if (match) supersedes.push(match.id)
    }
    const rStr = preset.intervalRounds != null ? String(preset.intervalRounds) : ''
    const dStr = preset.intervalDays != null ? String(preset.intervalDays) : ''
    setEditingScheduleId(null)
    setSchedName(preset.name)
    setSchedAfterFiring(preset.afterFiring)
    setSchedRounds(rStr)
    setSchedDays(dStr)
    setCustomRounds(rStr !== '' && !['250', '500', '1000', '5000'].includes(rStr))
    setCustomDays(dStr !== '' && !['30', '90', '180', '365'].includes(dStr))
    setSchedInstructions(preset.instructions)
    setSchedSupersedes(supersedes)
    setSchedBaselineMode(totalRounds > 0 ? 'now' : 'zero')
    setSchedBaselineRounds(String(totalRounds))
    setSchedBaselineDate(todayStr())
    setSchedError('')
    setEditorOpen(true)
  }

  const saveSchedule = async () => {
    setSchedError('')
    if (!schedName.trim()) { setSchedError('Name is required'); return }
    let baselineRounds: number | null = null
    let baselineAt: string | null = null
    if (schedBaselineMode === 'now') {
      baselineRounds = totalRounds
      baselineAt = new Date().toISOString()
    } else if (schedBaselineMode === 'past') {
      const parsed = schedBaselineRounds.trim() === '' ? 0 : Number(schedBaselineRounds)
      if (!Number.isFinite(parsed) || parsed < 0) {
        setSchedError('Past round count must be a non-negative number')
        return
      }
      baselineRounds = Math.floor(parsed)
      baselineAt = schedBaselineDate ? new Date(`${schedBaselineDate}T12:00:00`).toISOString() : null
    }
    setSavingSched(true)
    const payload = {
      name: schedName.trim(),
      afterFiring: schedAfterFiring,
      intervalRounds: schedRounds ? Number(schedRounds) : null,
      intervalDays: schedDays ? Number(schedDays) : null,
      instructions: schedInstructions.trim() || null,
      baselineRounds,
      baselineAt,
      supersedesScheduleIds: schedSupersedes,
    }
    const url = editingScheduleId != null
      ? `/weapons/${weapon.id}/maintenance/schedules/${editingScheduleId}`
      : `/weapons/${weapon.id}/maintenance/schedules`
    const res = await apiFetch(url, {
      method: editingScheduleId != null ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    })
    setSavingSched(false)
    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Failed to save schedule' }))
      setSchedError(d.error || 'Failed to save schedule')
      return
    }
    setEditorOpen(false)
    setEditingScheduleId(null)
    await onSaved()
  }

  const deleteSchedule = async (scheduleId: number) => {
    const ok = await confirmDialog({
      title: 'Delete maintenance schedule?',
      message: 'Past maintenance logs will be kept in your history.',
      confirmLabel: 'Delete',
    })
    if (!ok) return
    const res = await apiFetch(`/weapons/${weapon.id}/maintenance/schedules/${scheduleId}`, { method: 'DELETE' })
    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Failed to delete schedule' }))
      alert(d.error || 'Failed to delete schedule')
      return
    }
    if (editingScheduleId === scheduleId) setEditorOpen(false)
    await onSaved()
  }

  const chip = (active: boolean) => `px-2.5 py-1 rounded-full text-xs border cursor-pointer ${active ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white' : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-700 hover:border-neutral-400'}`

  const triggerSummary = (s: WeaponMaintenanceSchedule) => {
    const parts: string[] = []
    if (s.afterFiring) parts.push('After every firing')
    if (s.intervalRounds != null) parts.push(`Every ${s.intervalRounds.toLocaleString()} rds`)
    if (s.intervalDays != null) parts.push(`Every ${s.intervalDays}d`)
    return parts.length > 0 ? parts.join(' · ') : 'Manual / as needed'
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4 anim-backdrop" onClick={onClose}>
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 max-w-lg w-full max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet" onClick={e => e.stopPropagation()}>
        <div className="p-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Maintenance — {weapon.name}</h3>
              <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1 capitalize">{weapon.type} · {weapon.caliber} · {totalRounds.toLocaleString()} rds fired</p>
            </div>
            <button type="button" onClick={onClose} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer">×</button>
          </div>

          {/* Status Overview */}
          {evals.length > 0 && (
            <div className="mt-4 flex flex-col gap-2">
              {evals.map(ev => {
                const isOverdue = ev.overdueRounds || ev.overdueDays
                const boxClass = isOverdue
                  ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-900/60'
                  : ev.dueAfterFiring
                    ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60'
                    : 'bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700'
                const badgeClass = isOverdue
                  ? 'text-red-700 dark:text-red-300 font-semibold'
                  : ev.dueAfterFiring
                    ? 'text-amber-700 dark:text-amber-300 font-semibold'
                    : 'text-neutral-500 dark:text-neutral-400'
                const showInstr = Boolean(expandedInstr[ev.schedule.id])
                return (
                  <div key={ev.schedule.id} className={`rounded-lg border p-3 ${boxClass}`}>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100">{ev.schedule.name}</span>
                      <span className={`${badgeClass} shrink-0 tabular-nums`}>{ev.statusLabel}</span>
                    </div>
                    {ev.schedule.intervalRounds != null && (
                      <div className="mt-1.5">
                        <div className="flex justify-between text-[11px] text-neutral-500 dark:text-neutral-400 mb-0.5 tabular-nums">
                          <span>Rounds</span>
                          <span>{ev.roundsSince.toLocaleString()}/{ev.schedule.intervalRounds.toLocaleString()}</span>
                        </div>
                        <div className="h-1.5 bg-neutral-200 dark:bg-neutral-700 rounded-full overflow-hidden">
                          <div className={`h-full ${ev.overdueRounds ? 'bg-red-500' : 'bg-neutral-900 dark:bg-neutral-100'}`} style={{ width: `${ev.pctRounds}%` }} />
                        </div>
                      </div>
                    )}
                    {ev.schedule.intervalDays != null && (
                      <div className="mt-1.5">
                        <div className="flex justify-between text-[11px] text-neutral-500 dark:text-neutral-400 mb-0.5 tabular-nums">
                          <span>Time</span>
                          <span>{ev.daysSince}/{ev.schedule.intervalDays}d</span>
                        </div>
                        <div className="h-1.5 bg-neutral-200 dark:bg-neutral-700 rounded-full overflow-hidden">
                          <div className={`h-full ${ev.overdueDays ? 'bg-red-500' : 'bg-blue-600'}`} style={{ width: `${ev.pctDays}%` }} />
                        </div>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 mt-1.5">
                      <p className="text-[11px] text-neutral-400 dark:text-neutral-500 truncate">
                        {ev.latestLog
                          ? `Last: ${new Date(ev.latestLog.performedAt).toLocaleDateString()} @ ${ev.latestLog.roundCountAtMaintenance.toLocaleString()} rds`
                          : ev.schedule.baselineRounds != null || ev.schedule.baselineAt != null
                            ? `Baseline: ${ev.schedule.baselineAt ? `${new Date(ev.schedule.baselineAt).toLocaleDateString()} ` : ''}@ ${(ev.schedule.baselineRounds ?? 0).toLocaleString()} rds`
                            : 'Last: Never'}
                      </p>
                      {ev.schedule.instructions && (
                        <button
                          type="button"
                          onClick={() => setExpandedInstr(prev => ({ ...prev, [ev.schedule.id]: !prev[ev.schedule.id] }))}
                          className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                        >
                          {showInstr ? 'Hide notes' : 'Notes'}
                        </button>
                      )}
                    </div>
                    {ev.schedule.instructions && showInstr && (
                      <p className="mt-1.5 text-xs text-neutral-600 dark:text-neutral-300 bg-white/80 dark:bg-neutral-900/60 rounded p-2 whitespace-pre-wrap border border-neutral-200/70 dark:border-neutral-700/70">
                        {ev.schedule.instructions}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* Tab Switcher */}
          <div className="mt-4 flex gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800">
            <button
              type="button"
              onClick={() => setActiveTab('log')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${activeTab === 'log' ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'}`}
            >
              Log Maintenance
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('schedules')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${activeTab === 'schedules' ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'}`}
            >
              Schedules ({schedules.length})
            </button>
          </div>

          {activeTab === 'log' ? (
            <div className="mt-4">
              {/* Scheduled vs Ad-hoc toggle */}
              <div className="flex items-center gap-2 mb-3">
                {schedules.length > 0 && (
                  <button type="button" onClick={() => setLogMode('scheduled')} className={chip(logMode === 'scheduled')}>
                    Scheduled
                  </button>
                )}
                <button type="button" onClick={() => setLogMode('adhoc')} className={chip(logMode === 'adhoc')}>
                  Ad-hoc / One-off
                </button>
              </div>

              {logMode === 'scheduled' && schedules.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  {evals.map(ev => {
                    const s = ev.schedule
                    const checked = selectedScheduleIds.includes(s.id)
                    const coveredBy = coveredBySupersede.get(s.id)
                    const supersedesNames = (s.supersedesScheduleIds ?? [])
                      .map(id => scheduleById.get(id)?.name)
                      .filter((n): n is string => Boolean(n))
                    return (
                      <label
                        key={s.id}
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${checked ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30' : coveredBy ? 'border-blue-200 dark:border-blue-900/50 bg-blue-50/20 dark:bg-blue-950/10' : 'border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800/60'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked || Boolean(coveredBy)}
                          disabled={!checked && Boolean(coveredBy)}
                          onChange={() => toggleScheduleSelect(s.id)}
                          className="mt-0.5 accent-blue-600"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{s.name}</span>
                            {ev.isDue && (
                              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${ev.overdueRounds || ev.overdueDays ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'}`}>
                                {ev.overdueRounds || ev.overdueDays ? 'Overdue' : 'Due'}
                              </span>
                            )}
                            {coveredBy && !checked && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">
                                reset by {coveredBy}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{triggerSummary(s)}</p>
                          {checked && supersedesNames.length > 0 && (
                            <p className="text-[11px] text-blue-600 dark:text-blue-400 mt-0.5">
                              Also resets {supersedesNames.join(', ')}
                            </p>
                          )}
                        </div>
                      </label>
                    )
                  })}
                </div>
              ) : (
                <div>
                  <input
                    type="text"
                    placeholder="What did you do? (e.g. Replaced extractor, zeroed optic)"
                    value={adhocTitle}
                    onChange={e => setAdhocTitle(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm bg-white dark:bg-neutral-900"
                  />
                </div>
              )}

              {/* Relevant instructions for selected schedules */}
              {logMode === 'scheduled' && selectedWithInstructions.length > 0 && (
                <div className="mt-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/70 p-3">
                  <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1.5">Instructions / Checklist</p>
                  <div className="flex flex-col gap-2">
                    {selectedWithInstructions.map(s => (
                      <div key={s.id}>
                        <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">{s.name}</p>
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 whitespace-pre-wrap">{s.instructions}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Round count
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={logRounds}
                    onChange={e => setLogRounds(e.target.value.replace(/\D/g, ''))}
                    placeholder={String(totalRounds)}
                    className="mt-1 w-full px-2.5 py-1.5 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 tabular-nums"
                  />
                </label>
                <label className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Date
                  <input
                    type="date"
                    value={logDate}
                    onChange={e => setLogDate(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                  />
                </label>
              </div>
              <input
                type="text"
                placeholder="Note (optional)"
                value={note}
                onChange={e => setNote(e.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm bg-white dark:bg-neutral-900"
              />
              {logError && <p className="text-xs text-red-600 mt-2">{logError}</p>}
              <button
                type="button"
                onClick={handleLogMaintenance}
                disabled={logging}
                className="mt-3 w-full px-4 py-3 bg-blue-600 text-white rounded-xl text-base font-semibold hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
              >
                {logging ? 'Logging…' : 'Log Maintenance'}
              </button>

              {logs.length > 0 && (
                <div className="mt-5">
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">History ({logs.length})</p>
                  <div className="mt-2 max-h-44 overflow-y-auto rounded-xl border border-neutral-200 dark:border-neutral-700 divide-y divide-neutral-100 dark:divide-neutral-800">
                    {logs.map(l => (
                      <div key={l.id} className="flex items-center">
                        <div className="flex-1 min-w-0">
                          <HistoryRow
                            date={new Date(l.performedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                            chip={<span className="text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-blue-600 text-white">{formatMaintenanceChip(l.title)}</span>}
                            title={`@ ${l.roundCountAtMaintenance.toLocaleString()} rds`}
                            subtitle={l.note ?? undefined}
                            right=""
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteLog(l.id)}
                          title="Delete log"
                          className="px-2.5 py-2 text-xs text-neutral-400 hover:text-red-600 cursor-pointer shrink-0"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4">
              {/* 1-tap Presets */}
              <div>
                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Quick Add Presets</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {MAINTENANCE_PRESETS.map(p => {
                    const exists = schedules.some(s => s.name.toLowerCase() === p.name.toLowerCase())
                    return (
                      <button
                        key={p.name}
                        type="button"
                        disabled={savingSched || exists}
                        onClick={() => applyPreset(p)}
                        className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${exists ? 'bg-neutral-100 dark:bg-neutral-800 text-neutral-400 dark:text-neutral-500 border-neutral-200 dark:border-neutral-700 cursor-default' : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 border-neutral-300 dark:border-neutral-600 hover:border-blue-500 hover:text-blue-600 cursor-pointer'}`}
                      >
                        {exists ? `✓ ${p.label}` : `+ ${p.label}`}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    onClick={openNewScheduleEditor}
                    className="px-2.5 py-1 rounded-full text-xs border border-dashed border-neutral-400 dark:border-neutral-500 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white cursor-pointer"
                  >
                    + Custom
                  </button>
                </div>
              </div>

              {schedError && !editorOpen && <p className="text-xs text-red-600 mt-2">{schedError}</p>}

              {/* Schedule Editor Form */}
              {editorOpen && (
                <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/60 p-4">
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200 uppercase tracking-wide">
                      {editingScheduleId != null ? 'Edit Schedule' : 'New Schedule'}
                    </p>
                    <button type="button" onClick={() => setEditorOpen(false)} className="text-xs text-neutral-400 hover:text-neutral-700 cursor-pointer">Cancel</button>
                  </div>

                  <label className="block text-xs text-neutral-500 dark:text-neutral-400">
                    Name
                    <input
                      type="text"
                      placeholder="e.g. Field Clean, Deep Clean, Recoil Spring"
                      value={schedName}
                      onChange={e => setSchedName(e.target.value)}
                      className="mt-1 w-full px-3 py-1.5 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                    />
                  </label>

                  <label className="mt-3 flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={schedAfterFiring}
                      onChange={e => setSchedAfterFiring(e.target.checked)}
                      className="accent-blue-600"
                    />
                    <span>Due after every firing (1+ rounds since last)</span>
                  </label>

                  <div className="mt-3">
                    <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Every N rounds</p>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {[250, 500, 1000, 5000].map(n => (
                        <button key={n} type="button" onClick={() => { setSchedRounds(String(n)); setCustomRounds(false) }} className={chip(schedRounds === String(n) && !customRounds)}>{n.toLocaleString()}</button>
                      ))}
                      <button type="button" onClick={() => setCustomRounds(v => !v)} className={chip(customRounds)}>Custom</button>
                      <button type="button" onClick={() => { setSchedRounds(''); setCustomRounds(false) }} className={chip(schedRounds === '')}>None</button>
                    </div>
                    {customRounds && (
                      <input type="text" inputMode="numeric" pattern="[0-9]*" placeholder="e.g. 750" value={schedRounds} onChange={e => setSchedRounds(e.target.value.replace(/\D/g, ''))} className="mt-2 w-32 px-2 py-1 border border-neutral-200 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900" />
                    )}
                  </div>

                  <div className="mt-3">
                    <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Every N days</p>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {[30, 90, 180, 365].map(n => (
                        <button key={n} type="button" onClick={() => { setSchedDays(String(n)); setCustomDays(false) }} className={chip(schedDays === String(n) && !customDays)}>{n}d</button>
                      ))}
                      <button type="button" onClick={() => setCustomDays(v => !v)} className={chip(customDays)}>Custom</button>
                      <button type="button" onClick={() => { setSchedDays(''); setCustomDays(false) }} className={chip(schedDays === '')}>None</button>
                    </div>
                    {customDays && (
                      <input type="text" inputMode="numeric" pattern="[0-9]*" placeholder="e.g. 60" value={schedDays} onChange={e => setSchedDays(e.target.value.replace(/\D/g, ''))} className="mt-2 w-32 px-2 py-1 border border-neutral-200 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900" />
                    )}
                  </div>

                  <div className="mt-3">
                    <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Starting point (before first log)</p>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => { setSchedBaselineMode('now'); setSchedBaselineRounds(String(totalRounds)); setSchedBaselineDate(todayStr()) }}
                        className={chip(schedBaselineMode === 'now')}
                      >
                        Start now ({totalRounds.toLocaleString()} rds)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSchedBaselineMode('past')}
                        className={chip(schedBaselineMode === 'past')}
                      >
                        Last done in past
                      </button>
                      <button
                        type="button"
                        onClick={() => setSchedBaselineMode('zero')}
                        className={chip(schedBaselineMode === 'zero')}
                      >
                        Count from 0 rds
                      </button>
                    </div>
                    {schedBaselineMode === 'past' && (
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <label className="text-[11px] text-neutral-500 dark:text-neutral-400">
                          Last done at (rds)
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            placeholder="e.g. 500"
                            value={schedBaselineRounds}
                            onChange={e => setSchedBaselineRounds(e.target.value.replace(/\D/g, ''))}
                            className="mt-1 w-full px-2 py-1 border border-neutral-200 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900 tabular-nums"
                          />
                        </label>
                        <label className="text-[11px] text-neutral-500 dark:text-neutral-400">
                          Date (optional)
                          <input
                            type="date"
                            value={schedBaselineDate}
                            onChange={e => setSchedBaselineDate(e.target.value)}
                            className="mt-1 w-full px-2 py-1 border border-neutral-200 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900"
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  <label className="block mt-3 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                    Instructions / notes
                    <textarea
                      rows={3}
                      placeholder="Checklist, torque specs, lube points…"
                      value={schedInstructions}
                      onChange={e => setSchedInstructions(e.target.value)}
                      className="mt-1 w-full px-3 py-2 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm font-normal normal-case bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                    />
                  </label>

                  {schedules.filter(s => s.id !== editingScheduleId).length > 0 && (
                    <div className="mt-3">
                      <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Also satisfies (logging this resets)</p>
                      <div className="flex flex-col gap-1.5 mt-1.5">
                        {schedules.filter(s => s.id !== editingScheduleId).map(other => (
                          <label key={other.id} className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={schedSupersedes.includes(other.id)}
                              onChange={() => setSchedSupersedes(prev => prev.includes(other.id) ? prev.filter(x => x !== other.id) : [...prev, other.id])}
                              className="accent-blue-600"
                            />
                            <span>{other.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {schedError && <p className="text-xs text-red-600 mt-2">{schedError}</p>}

                  <div className="flex gap-2 mt-4">
                    <button type="button" onClick={() => setEditorOpen(false)} className="flex-1 px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">Cancel</button>
                    <button type="button" onClick={saveSchedule} disabled={savingSched} className="flex-1 px-3 py-2 bg-black dark:bg-white text-white dark:text-black rounded-lg text-xs font-semibold hover:opacity-80 disabled:opacity-40 cursor-pointer">
                      {savingSched ? 'Saving…' : editingScheduleId != null ? 'Update Schedule' : 'Create Schedule'}
                    </button>
                  </div>
                </div>
              )}

              {/* Existing Schedules List */}
              <div className="mt-4">
                {schedules.length === 0 ? (
                  <p className="text-xs text-neutral-400 dark:text-neutral-500 text-center py-4">No maintenance schedules yet. Tap a preset above or create a custom schedule.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {schedules.map(s => {
                      const supNames = (s.supersedesScheduleIds ?? [])
                        .map(id => scheduleById.get(id)?.name)
                        .filter((n): n is string => Boolean(n))
                      return (
                        <div key={s.id} className="rounded-lg border border-neutral-200 dark:border-neutral-700 p-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{s.name}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{triggerSummary(s)}</p>
                            {supNames.length > 0 && (
                              <p className="text-[11px] text-blue-600 dark:text-blue-400 mt-0.5">Also resets: {supNames.join(', ')}</p>
                            )}
                            {s.instructions && (
                              <p className="text-[11px] text-neutral-400 dark:text-neutral-500 mt-1 line-clamp-2">{s.instructions}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button type="button" onClick={() => openEditScheduleEditor(s)} className="text-xs px-2 py-1 border border-neutral-200 dark:border-neutral-700 rounded hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">Edit</button>
                            <button type="button" onClick={() => deleteSchedule(s.id)} className="text-xs px-2 py-1 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer">Delete</button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end mt-6">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">Done</button>
          </div>
        </div>
      </div>
    </div>
  )
}

function AccessoryForm({
  weapons,
  initial,
  defaultWeaponId,
  defaultMounted = true,
  showWeaponSelect = true,
  onSave,
  onCancel,
}: {
  weapons: Weapon[]
  initial?: WeaponAccessory | null
  defaultWeaponId?: number | null
  defaultMounted?: boolean
  showWeaponSelect?: boolean
  onSave: (payload: Record<string, unknown>) => Promise<string | null>
  onCancel: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [category, setCategory] = useState<AccessoryCategory>((initial?.category as AccessoryCategory) ?? 'optic')
  const [brand, setBrand] = useState(initial?.brand ?? '')
  const [batteryType, setBatteryType] = useState(initial?.batteryType ?? '')
  const [serialNumber, setSerialNumber] = useState(initial?.serialNumber ?? '')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [weaponId, setWeaponId] = useState<string>(
    initial ? (initial.weaponId != null ? String(initial.weaponId) : '') : (defaultWeaponId != null ? String(defaultWeaponId) : ''),
  )
  const [mounted, setMounted] = useState<boolean>(
    initial ? Boolean(initial.mounted) : defaultMounted,
  )
  // Purchase / FFL
  const [purchasedAt, setPurchasedAt] = useState(toDateInputValue(initial?.purchasedAt))
  const [vendor, setVendor] = useState(initial?.vendor ?? '')
  const [purchasePrice, setPurchasePrice] = useState(centsToDollarsInput(initial?.purchasePriceCents))
  const [fflName, setFflName] = useState(initial?.fflName ?? '')
  const [fflTransferFee, setFflTransferFee] = useState(centsToDollarsInput(initial?.fflTransferFeeCents))
  const [orderNumber, setOrderNumber] = useState(initial?.orderNumber ?? '')
  const hasPurchaseInfo = Boolean(initial?.purchasedAt || initial?.vendor || initial?.purchasePriceCents != null || initial?.fflName || initial?.fflTransferFeeCents != null || initial?.orderNumber)
  const [purchaseOpen, setPurchaseOpen] = useState(hasPurchaseInfo)
  // NFA
  const [isNfa, setIsNfa] = useState(Boolean(initial?.isNfa))
  const [nfaStatus, setNfaStatus] = useState<NfaStatus>(initial?.nfaStatus === 'pending' ? 'pending' : 'approved')
  const [nfaType, setNfaType] = useState<NfaType | ''>((initial?.nfaType as NfaType) ?? (category === 'suppressor' ? 'suppressor' : ''))
  const [nfaFormType, setNfaFormType] = useState<NfaFormType | ''>((initial?.nfaFormType as NfaFormType) ?? '')
  const [nfaControlNumber, setNfaControlNumber] = useState(initial?.nfaControlNumber ?? '')
  const [nfaSubmittedAt, setNfaSubmittedAt] = useState(toDateInputValue(initial?.nfaSubmittedAt))
  const [nfaApprovedAt, setNfaApprovedAt] = useState(toDateInputValue(initial?.nfaApprovedAt))
  const [nfaRegistrationType, setNfaRegistrationType] = useState<NfaRegistrationType | ''>((initial?.nfaRegistrationType as NfaRegistrationType) ?? '')
  const [nfaTrustDocumentId, setNfaTrustDocumentId] = useState<number | ''>(initial?.nfaTrustDocumentId ?? '')
  const [nfaEngravingText, setNfaEngravingText] = useState(initial?.nfaEngravingText ?? '')
  const [nfaBarrelLength, setNfaBarrelLength] = useState(initial?.nfaBarrelLength ?? '')
  const [nfaOverallLength, setNfaOverallLength] = useState(initial?.nfaOverallLength ?? '')
  const [trustDocs, setTrustDocs] = useState<DocumentItem[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!isNfa || nfaRegistrationType !== 'trust') return
    let cancelled = false
    fetchEntityDocuments('user').then((rows) => {
      if (!cancelled) setTrustDocs(rows.filter((d) => d.category === 'trust'))
    }).catch(() => { if (!cancelled) setTrustDocs([]) })
    return () => { cancelled = true }
  }, [isNfa, nfaRegistrationType])

  useEffect(() => {
    if (category === 'suppressor' && isNfa && !nfaType) setNfaType('suppressor')
  }, [category, isNfa, nfaType])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) { setErr('Name is required'); return }
    setBusy(true)
    setErr('')
    const parsedWeaponId = weaponId ? Number(weaponId) : null
    const errorMsg = await onSave({
      name: name.trim(),
      category,
      brand: brand.trim() || null,
      serialNumber: serialNumber.trim() || null,
      batteryType: batteryType.trim() || null,
      notes: notes.trim() || null,
      weaponId: parsedWeaponId,
      mounted: parsedWeaponId != null ? mounted : false,
      purchasedAt: purchasedAt || null,
      vendor: vendor.trim() || null,
      purchasePriceCents: dollarsToCents(purchasePrice),
      fflName: fflName.trim() || null,
      fflTransferFeeCents: dollarsToCents(fflTransferFee),
      orderNumber: orderNumber.trim() || null,
      isNfa,
      nfaStatus: isNfa ? nfaStatus : null,
      nfaType: isNfa && (nfaType || (category === 'suppressor' ? 'suppressor' : '')) ? (nfaType || 'suppressor') : null,
      nfaFormType: isNfa && nfaFormType ? nfaFormType : null,
      nfaControlNumber: isNfa ? (nfaControlNumber.trim() || null) : null,
      nfaSubmittedAt: isNfa && nfaSubmittedAt ? nfaSubmittedAt : null,
      nfaApprovedAt: isNfa && nfaApprovedAt ? nfaApprovedAt : null,
      nfaRegistrationType: isNfa && nfaRegistrationType ? nfaRegistrationType : null,
      nfaTrustDocumentId: isNfa && nfaRegistrationType === 'trust' && nfaTrustDocumentId !== '' ? Number(nfaTrustDocumentId) : null,
      nfaEngravingText: isNfa ? (nfaEngravingText.trim() || null) : null,
      nfaBarrelLength: isNfa ? (nfaBarrelLength.trim() || null) : null,
      nfaOverallLength: isNfa ? (nfaOverallLength.trim() || null) : null,
    })
    setBusy(false)
    if (errorMsg) setErr(errorMsg)
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/70 p-3 flex flex-col gap-2">
      {err && <p className="text-xs text-red-500">{err}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <select
          value={category}
          onChange={e => setCategory(e.target.value as AccessoryCategory)}
          className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
        >
          {ACCESSORY_CATEGORY_LIST.map(cat => (
            <option key={cat} value={cat}>{ACCESSORY_CATEGORY_META[cat].label}</option>
          ))}
        </select>
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Name (e.g. Holosun 507C X2)"
          className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
          autoFocus
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          value={brand}
          onChange={e => setBrand(e.target.value)}
          placeholder="Brand (optional)"
          className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
        />
        <input
          value={batteryType}
          onChange={e => setBatteryType(e.target.value)}
          placeholder="Battery (e.g. CR1632, CR2032)"
          className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          value={serialNumber}
          onChange={e => setSerialNumber(e.target.value)}
          placeholder="Serial # (optional)"
          className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
        />
        {showWeaponSelect && (
          <select
            value={weaponId}
            onChange={e => setWeaponId(e.target.value)}
            className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
          >
            <option value="">Unassigned (In Safe)</option>
            {weapons.map(w => (
              <option key={w.id} value={String(w.id)}>{w.name}</option>
            ))}
          </select>
        )}
      </div>
      <input
        value={notes}
        onChange={e => setNotes(e.target.value)}
        placeholder="Notes (e.g. Zeroed @ 15 yds, torque 15 in-lbs)"
        className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900"
      />
      {(weaponId !== '' || (!showWeaponSelect && defaultWeaponId != null)) && (
        <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer pt-0.5">
          <input
            type="checkbox"
            checked={mounted}
            onChange={e => setMounted(e.target.checked)}
            className="accent-blue-600"
          />
          <span>Currently mounted (uncheck for unmounted / rotation for this weapon)</span>
        </label>
      )}

      <div className="rounded-md border border-neutral-200 dark:border-neutral-700 overflow-hidden">
        <button type="button" onClick={() => setPurchaseOpen(o => !o)} className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">
          <span className="flex items-center gap-2">
            <span>Purchase &amp; FFL</span>
            {(dollarsToCents(purchasePrice) != null || dollarsToCents(fflTransferFee) != null) && (
              <span className="px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums">
                {formatMoneyCents((dollarsToCents(purchasePrice) ?? 0) + (dollarsToCents(fflTransferFee) ?? 0))}
              </span>
            )}
          </span>
          <span className="text-neutral-400">{purchaseOpen ? '▾' : '▸'}</span>
        </button>
        {purchaseOpen && (
          <div className="border-t border-neutral-200 dark:border-neutral-700 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="date" value={purchasedAt} onChange={e => setPurchasedAt(e.target.value)} className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            <input type="text" value={vendor} onChange={e => setVendor(e.target.value)} placeholder="Vendor" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            <input type="text" inputMode="decimal" value={purchasePrice} onChange={e => setPurchasePrice(e.target.value)} placeholder="Price (e.g. 799.00)" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            <input type="text" inputMode="decimal" value={fflTransferFee} onChange={e => setFflTransferFee(e.target.value)} placeholder="FFL transfer fee" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            <input type="text" value={fflName} onChange={e => setFflName(e.target.value)} placeholder="Transferring FFL" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            <input type="text" value={orderNumber} onChange={e => setOrderNumber(e.target.value)} placeholder="Order / invoice #" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
          </div>
        )}
      </div>

      <div className="rounded-md border border-neutral-200 dark:border-neutral-700 overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-2.5 py-2">
          <div>
            <p className="text-[11px] font-medium text-neutral-700 dark:text-neutral-200">NFA Regulated Item</p>
            {category === 'suppressor' && !isNfa && <p className="text-[10px] text-amber-700 dark:text-amber-400">Suppressor selected — toggle on to track stamp/Form 4.</p>}
          </div>
          <button type="button" onClick={() => setIsNfa(v => !v)} className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer ${isNfa ? 'bg-neutral-900 dark:bg-white' : 'bg-neutral-300 dark:bg-neutral-700'}`} aria-pressed={isNfa}>
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-neutral-900 transition-transform ${isNfa ? 'translate-x-[18px]' : 'translate-x-1'}`} />
          </button>
        </div>
        {isNfa && (
          <div className="border-t border-neutral-200 dark:border-neutral-700 p-2.5 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex rounded-md border border-neutral-200 dark:border-neutral-700 p-0.5 bg-white dark:bg-neutral-900">
                {(['pending', 'approved'] as const).map(s => (
                  <button key={s} type="button" onClick={() => setNfaStatus(s)} className={`px-2 py-1 text-[10px] font-medium rounded cursor-pointer ${nfaStatus === s ? (s === 'approved' ? 'bg-green-600 text-white' : 'bg-amber-500 text-white') : 'text-neutral-600 dark:text-neutral-300'}`}>{s === 'pending' ? 'Pending' : 'Approved'}</button>
                ))}
              </div>
              {nfaStatus === 'pending' && nfaSubmittedAt && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">Waiting {nfaWaitingDays(nfaSubmittedAt)}d</span>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select value={nfaType} onChange={e => setNfaType(e.target.value as NfaType | '')} className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900">
                <option value="">NFA type…</option>
                <option value="suppressor">Suppressor</option>
                <option value="sbr">SBR</option>
                <option value="sbs">SBS</option>
                <option value="aow">AOW</option>
                <option value="dd">DD</option>
                <option value="mg">MG</option>
              </select>
              <select value={nfaFormType} onChange={e => setNfaFormType(e.target.value as NfaFormType | '')} className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900">
                <option value="">Form type…</option>
                <option value="form_4">Form 4</option>
                <option value="form_1">Form 1</option>
                <option value="form_5">Form 5</option>
              </select>
              <input type="text" value={nfaControlNumber} onChange={e => setNfaControlNumber(e.target.value)} placeholder="Control / permit #" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
              <select value={nfaRegistrationType} onChange={e => setNfaRegistrationType(e.target.value as NfaRegistrationType | '')} className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900">
                <option value="">Registered to…</option>
                <option value="individual">Individual</option>
                <option value="trust">Trust</option>
              </select>
              <input type="date" value={nfaSubmittedAt} onChange={e => setNfaSubmittedAt(e.target.value)} className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
              <input type="date" value={nfaApprovedAt} onChange={e => setNfaApprovedAt(e.target.value)} className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            </div>
            {nfaRegistrationType === 'trust' && (
              trustDocs.length > 0 ? (
                <select value={nfaTrustDocumentId === '' ? '' : String(nfaTrustDocumentId)} onChange={e => setNfaTrustDocumentId(e.target.value ? Number(e.target.value) : '')} className="w-full px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900">
                  <option value="">Select trust PDF…</option>
                  {trustDocs.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                </select>
              ) : <p className="text-[10px] text-neutral-500 dark:text-neutral-400">No Trust document uploaded yet. Upload in Documents/Vault (Trust), then select here.</p>
            )}
            <input type="text" value={nfaEngravingText} onChange={e => setNfaEngravingText(e.target.value)} placeholder="Engraving text (optional)" className="w-full px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            <div className="grid grid-cols-2 gap-2">
              <input type="text" value={nfaBarrelLength} onChange={e => setNfaBarrelLength(e.target.value)} placeholder="Barrel length" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
              <input type="text" value={nfaOverallLength} onChange={e => setNfaOverallLength(e.target.value)} placeholder="OAL" className="px-2 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-xs bg-white dark:bg-neutral-900" />
            </div>
          </div>
        )}
      </div>

      {initial && (
        <div className="pt-1">
          <PhotoGallery entityType="accessory" entityId={initial.id} variant="single" />
          <div className="mt-3">
            <DocumentSection entityType="accessory" entityId={initial.id} title="Accessory Documents" defaultCategory={initial.category === 'suppressor' ? 'tax_stamp' : 'receipt'} />
          </div>
        </div>
      )}
      <div className="flex gap-2 mt-1">
        <button type="submit" disabled={busy} className="text-xs px-3 py-1.5 bg-black text-white rounded-md cursor-pointer hover:opacity-80 disabled:opacity-40">
          {busy ? 'Saving…' : initial ? 'Save Gear' : 'Add Gear'}
        </button>
        <button type="button" onClick={onCancel} className="text-xs px-3 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800">
          Cancel
        </button>
      </div>
    </form>
  )
}

function SafeAccessoryModal({
  weapons,
  initial,
  onSave,
  onClose,
}: {
  weapons: Weapon[]
  initial?: WeaponAccessory | null
  onSave: (payload: Record<string, unknown>) => Promise<string | null>
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4 anim-backdrop" onClick={onClose}>
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 max-w-lg w-full max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet" onClick={e => e.stopPropagation()}>
        <div className="p-5">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                {initial ? `Edit Gear — ${initial.name}` : 'Add Gear to Safe'}
              </h3>
              <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1">
                Leave unassigned to keep in your safe, or assign directly to a weapon.
              </p>
            </div>
            <button type="button" onClick={onClose} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer">×</button>
          </div>
          <AccessoryForm
            weapons={weapons}
            initial={initial ?? null}
            defaultWeaponId={initial ? initial.weaponId : null}
            onSave={onSave}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  )
}

function GearModal({
  weapon,
  weapons,
  magazines,
  accessories,
  unassignedAccessories,
  initialTab,
  onClose,
  onSaved,
}: {
  weapon: Weapon
  weapons: Weapon[]
  magazines: WeaponMagazine[]
  accessories: WeaponAccessory[]
  unassignedAccessories: WeaponAccessory[]
  initialTab?: 'magazines' | 'gear'
  onClose: () => void
  onSaved: () => Promise<void> | void
}) {
  const confirmDialog = useConfirm()
  const [activeTab, setActiveTab] = useState<'magazines' | 'gear'>(initialTab ?? 'gear')

  // Magazine form state
  const [showAddMag, setShowAddMag] = useState(false)
  const [editingMagId, setEditingMagId] = useState<number | null>(null)
  const [magQty, setMagQty] = useState('1')
  const [magCap, setMagCap] = useState('')
  const [magBrand, setMagBrand] = useState('')
  const [magNotes, setMagNotes] = useState('')
  const [magErr, setMagErr] = useState('')
  const [magBusy, setMagBusy] = useState(false)

  // Gear form state
  const [showAddGear, setShowAddGear] = useState(false)
  const [addGearTab, setAddGearTab] = useState<'new' | 'safe'>('new')
  const [editingGearId, setEditingGearId] = useState<number | null>(null)

  const totalMagCount = magazines.reduce((sum, m) => sum + m.quantity, 0)
  const mountedAccessories = accessories.filter(a => a.mounted !== false)
  const unmountedAccessories = accessories.filter(a => a.mounted === false)

  const resetMagForm = () => {
    setShowAddMag(false)
    setEditingMagId(null)
    setMagQty('1')
    setMagCap('')
    setMagBrand('')
    setMagNotes('')
    setMagErr('')
  }

  const startEditMag = (m: WeaponMagazine) => {
    setShowAddMag(false)
    setEditingMagId(m.id)
    setMagQty(String(m.quantity))
    setMagCap(m.capacity != null ? String(m.capacity) : '')
    setMagBrand(m.brand ?? '')
    setMagNotes(m.notes ?? '')
    setMagErr('')
  }

  const submitMag = async (e: React.FormEvent, magId?: number) => {
    e.preventDefault()
    const q = Number(magQty)
    if (!Number.isInteger(q) || q < 1) { setMagErr('Quantity must be a positive integer'); return }
    let cap: number | null = null
    if (magCap.trim()) {
      const c = Number(magCap)
      if (!Number.isInteger(c) || c < 1) { setMagErr('Capacity must be a positive integer'); return }
      cap = c
    }
    setMagBusy(true)
    setMagErr('')
    const url = magId != null ? `/weapons/${weapon.id}/magazines/${magId}` : `/weapons/${weapon.id}/magazines`
    const res = await apiFetch(url, {
      method: magId != null ? 'PATCH' : 'POST',
      body: JSON.stringify({
        quantity: q,
        capacity: cap,
        brand: magBrand.trim() || null,
        notes: magNotes.trim() || null,
      }),
    })
    setMagBusy(false)
    if (!res.ok) {
      const d = await res.json().catch(() => ({ error: 'Failed to save magazine' }))
      setMagErr(d.error || 'Failed to save magazine')
      return
    }
    resetMagForm()
    await onSaved()
  }

  const adjustMagQty = async (m: WeaponMagazine, delta: number) => {
    const next = m.quantity + delta
    if (next < 1) return
    const res = await apiFetch(`/weapons/${weapon.id}/magazines/${m.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity: next }),
    })
    if (res.ok) await onSaved()
  }

  const deleteMag = async (m: WeaponMagazine) => {
    const ok = await confirmDialog({
      title: 'Delete magazine set?',
      message: `Remove ${formatMagazineLabel(m)} from ${weapon.name}?`,
      confirmLabel: 'Delete',
    })
    if (!ok) return
    const res = await apiFetch(`/weapons/${weapon.id}/magazines/${m.id}`, { method: 'DELETE' })
    if (res.ok) await onSaved()
  }

  const renderAccessoryRow = (acc: WeaponAccessory) => {
    const meta = getAccessoryCategoryMeta(acc.category)
    const isMounted = acc.mounted !== false
    return (
      <div key={acc.id} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/50 p-3">
        {editingGearId === acc.id ? (
          <AccessoryForm
            weapons={weapons}
            initial={acc}
            onSave={async (payload) => {
              const res = await apiFetch(`/weapons/accessories/${acc.id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              })
              if (!res.ok) {
                const d = await res.json().catch(() => ({ error: 'Failed to update gear' }))
                return d.error || 'Failed to update gear'
              }
              setEditingGearId(null)
              await onSaved()
              return null
            }}
            onCancel={() => setEditingGearId(null)}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${meta.chipClass}`}>
                  {meta.badge}
                </span>
                {acc.isNfa && (
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${acc.nfaStatus === 'pending' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'}`}>
                    {nfaFormLabel(acc.nfaFormType)} {acc.nfaStatus === 'pending' ? `Pending${acc.nfaSubmittedAt ? ` · ${nfaWaitingDays(acc.nfaSubmittedAt)}d` : ''}` : 'Approved'}
                  </span>
                )}
                {acc.batteryType && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200">
                    {acc.batteryType}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 mt-1">
                {acc.name}
                {acc.brand && !acc.name.toLowerCase().includes(acc.brand.toLowerCase()) && (
                  <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400"> · {acc.brand}</span>
                )}
              </p>
              {acc.serialNumber && <p className="text-[11px] text-neutral-500 dark:text-neutral-400">S/N: {acc.serialNumber}</p>}
              {acc.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{acc.notes}</p>}
              {(acc.purchasePriceCents != null || acc.fflTransferFeeCents != null || acc.vendor) && (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                  Total {formatMoneyCents((acc.purchasePriceCents ?? 0) + (acc.fflTransferFeeCents ?? 0))}
                  {acc.vendor ? ` · ${acc.vendor}` : ''}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-neutral-200/60 dark:border-neutral-700/60">
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch(`/weapons/accessories/${acc.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ mounted: !isMounted }),
                  })
                  if (res.ok) await onSaved()
                }}
                className="text-xs px-2.5 py-1 border border-neutral-300 dark:border-neutral-600 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-700 cursor-pointer font-medium"
              >
                {isMounted ? 'Unmount' : 'Mount'}
              </button>
              <button
                type="button"
                onClick={() => { setEditingGearId(acc.id); setShowAddGear(false) }}
                className="text-xs px-2.5 py-1 border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-700 cursor-pointer"
              >
                Edit
              </button>
              <select
                value={String(weapon.id)}
                onChange={async (e) => {
                  const nextWid = e.target.value ? Number(e.target.value) : null
                  if (nextWid === weapon.id) return
                  const res = await apiFetch(`/weapons/accessories/${acc.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ weaponId: nextWid }),
                  })
                  if (res.ok) await onSaved()
                }}
                className="text-xs px-2 py-1 border border-neutral-200 dark:border-neutral-700 rounded-md bg-white dark:bg-neutral-900 cursor-pointer"
                title="Move to Safe or reassign to another weapon"
              >
                <option value={String(weapon.id)}>{isMounted ? 'Mounted here' : 'For this gun'}</option>
                <option value="">Move to Safe (Unassigned)</option>
                {weapons.filter(other => other.id !== weapon.id).map(other => (
                  <option key={other.id} value={String(other.id)}>Move to {other.name}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: `Delete ${acc.name}?`,
                    message: 'This permanently removes this gear item.',
                    confirmLabel: 'Delete',
                  })
                  if (!ok) return
                  const res = await apiFetch(`/weapons/accessories/${acc.id}`, { method: 'DELETE' })
                  if (res.ok) await onSaved()
                }}
                className="text-xs px-2.5 py-1 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer ml-auto"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4 anim-backdrop" onClick={onClose}>
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 max-w-lg w-full max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet" onClick={e => e.stopPropagation()}>
        <div className="p-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Gear &amp; Magazines — {weapon.name}</h3>
              <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1">
                {totalMagCount} {totalMagCount === 1 ? 'mag' : 'mags'} · {mountedAccessories.length} mounted · {unmountedAccessories.length} rotation
              </p>
            </div>
            <button type="button" onClick={onClose} className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer">×</button>
          </div>

          {/* Tab Switcher */}
          <div className="mt-4 flex gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800">
            <button
              type="button"
              onClick={() => setActiveTab('magazines')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${activeTab === 'magazines' ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'}`}
            >
              Magazines ({totalMagCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('gear')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${activeTab === 'gear' ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'}`}
            >
              Gear ({accessories.length})
            </button>
          </div>

          {activeTab === 'magazines' ? (
            <div key="magazines" className="mt-4 flex flex-col gap-3 anim-lift">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Magazine Sets</p>
                <button
                  type="button"
                  onClick={() => {
                    if (showAddMag) resetMagForm()
                    else {
                      setEditingMagId(null)
                      setMagQty('1')
                      setMagCap('')
                      setMagBrand('')
                      setMagNotes('')
                      setMagErr('')
                      setShowAddMag(true)
                    }
                  }}
                  className="text-xs px-3 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-lg cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800 font-medium"
                >
                  {showAddMag ? 'Cancel' : '+ Add Mags'}
                </button>
              </div>

              {showAddMag && (
                <form onSubmit={(e) => submitMag(e)} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/70 p-3.5 flex flex-col gap-2.5 anim-lift">
                  {magErr && <p className="text-xs text-red-500">{magErr}</p>}
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="text-xs text-neutral-500 dark:text-neutral-400">
                      Quantity
                      <input
                        type="number"
                        min={1}
                        value={magQty}
                        onChange={e => setMagQty(e.target.value)}
                        className="mt-1 w-full px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                      />
                    </label>
                    <label className="text-xs text-neutral-500 dark:text-neutral-400">
                      Capacity (rds)
                      <input
                        type="number"
                        min={1}
                        value={magCap}
                        onChange={e => setMagCap(e.target.value)}
                        placeholder="e.g. 15, 17, 30"
                        className="mt-1 w-full px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                      />
                    </label>
                  </div>
                  <input
                    value={magBrand}
                    onChange={e => setMagBrand(e.target.value)}
                    placeholder="Brand (e.g. OEM, Mec-Gar, Magpul PMAG)"
                    className="px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                  />
                  <input
                    value={magNotes}
                    onChange={e => setMagNotes(e.target.value)}
                    placeholder="Notes (e.g. +2 basepad, Carry mags)"
                    className="px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                  />
                  <div className="flex gap-2 mt-1">
                    <button type="submit" disabled={magBusy} className="text-xs px-3 py-2 bg-black dark:bg-white text-white dark:text-black rounded-lg cursor-pointer hover:opacity-80 disabled:opacity-40 font-semibold">
                      {magBusy ? 'Saving…' : 'Add Mags'}
                    </button>
                    <button type="button" onClick={resetMagForm} className="text-xs px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800">
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {magazines.length === 0 ? (
                <p className="text-xs text-neutral-400 dark:text-neutral-500 text-center py-6">
                  No magazines tracked yet. Tap + Add Mags above to get started.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {magazines.map(m => (
                    <div key={m.id} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/50 p-3">
                      {editingMagId === m.id ? (
                        <form onSubmit={(e) => submitMag(e, m.id)} className="flex flex-col gap-2.5">
                          {magErr && <p className="text-xs text-red-500">{magErr}</p>}
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="number"
                              min={1}
                              value={magQty}
                              onChange={e => setMagQty(e.target.value)}
                              placeholder="Qty"
                              className="px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900"
                            />
                            <input
                              type="number"
                              min={1}
                              value={magCap}
                              onChange={e => setMagCap(e.target.value)}
                              placeholder="Capacity"
                              className="px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900"
                            />
                          </div>
                          <input
                            value={magBrand}
                            onChange={e => setMagBrand(e.target.value)}
                            placeholder="Brand"
                            className="px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900"
                          />
                          <input
                            value={magNotes}
                            onChange={e => setMagNotes(e.target.value)}
                            placeholder="Notes"
                            className="px-2.5 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md text-sm bg-white dark:bg-neutral-900"
                          />
                          <div className="flex gap-2">
                            <button type="submit" disabled={magBusy} className="text-xs px-3 py-1.5 bg-black dark:bg-white text-white dark:text-black rounded-md cursor-pointer hover:opacity-80 font-semibold">Save</button>
                            <button type="button" onClick={resetMagForm} className="text-xs px-3 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-md cursor-pointer">Cancel</button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">
                              {formatMagazineLabel(m)}
                            </p>
                            {m.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">{m.notes}</p>}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => adjustMagQty(m, -1)}
                              disabled={m.quantity <= 1}
                              title="Decrease quantity"
                              className="w-7 h-7 flex items-center justify-center rounded-md border border-neutral-300 dark:border-neutral-600 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-700 disabled:opacity-30 cursor-pointer"
                            >
                              −
                            </button>
                            <button
                              type="button"
                              onClick={() => adjustMagQty(m, 1)}
                              title="Increase quantity"
                              className="w-7 h-7 flex items-center justify-center rounded-md border border-neutral-300 dark:border-neutral-600 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-700 cursor-pointer"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditMag(m)}
                              className="text-xs px-2.5 py-1 border border-neutral-200 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-700 cursor-pointer ml-1"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteMag(m)}
                              className="text-xs px-2.5 py-1 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div key="gear" className="mt-4 flex flex-col gap-4 anim-lift">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                  Mounted Gear ({mountedAccessories.length})
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddGear(s => !s)
                    setEditingGearId(null)
                    setAddGearTab('new')
                  }}
                  className="text-xs px-3 py-1.5 border border-neutral-300 dark:border-neutral-600 rounded-lg cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800 font-medium"
                >
                  {showAddGear ? 'Cancel' : '+ Add Gear'}
                </button>
              </div>

              {showAddGear && (
                <div className="flex flex-col gap-2 anim-lift">
                  {unassignedAccessories.length > 0 && (
                    <div className="flex gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setAddGearTab('new')}
                        className={`flex-1 py-1.5 px-2.5 rounded-md border cursor-pointer ${addGearTab === 'new' ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white font-semibold' : 'border-neutral-300 dark:border-neutral-600 hover:bg-neutral-50 dark:hover:bg-neutral-800'}`}
                      >
                        New gear
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddGearTab('safe')}
                        className={`flex-1 py-1.5 px-2.5 rounded-md border cursor-pointer ${addGearTab === 'safe' ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white font-semibold' : 'border-neutral-300 dark:border-neutral-600 hover:bg-neutral-50 dark:hover:bg-neutral-800'}`}
                      >
                        From Safe ({unassignedAccessories.length})
                      </button>
                    </div>
                  )}
                  {addGearTab === 'safe' && unassignedAccessories.length > 0 ? (
                    <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/70 p-3 flex flex-col gap-2">
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">Attach an unassigned item from your safe:</p>
                      {unassignedAccessories.map(u => {
                        const meta = getAccessoryCategoryMeta(u.category)
                        return (
                          <div key={u.id} className="flex items-center justify-between gap-2 bg-white dark:bg-neutral-900 rounded-md px-3 py-2 border border-neutral-200 dark:border-neutral-700">
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${meta.chipClass}`}>{meta.badge}</span>
                              <span className="text-xs font-medium truncate">{u.name}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await apiFetch(`/weapons/accessories/${u.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ weaponId: weapon.id, mounted: true }),
                                  })
                                  if (res.ok) {
                                    setShowAddGear(false)
                                    await onSaved()
                                  }
                                }}
                                className="text-xs px-2.5 py-1 bg-black dark:bg-white text-white dark:text-black rounded-md cursor-pointer hover:opacity-80 font-medium"
                              >
                                Mount
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await apiFetch(`/weapons/accessories/${u.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ weaponId: weapon.id, mounted: false }),
                                  })
                                  if (res.ok) {
                                    setShowAddGear(false)
                                    await onSaved()
                                  }
                                }}
                                className="text-xs px-2.5 py-1 border border-neutral-300 dark:border-neutral-600 rounded-md cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800"
                              >
                                Rotation
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <AccessoryForm
                      weapons={weapons}
                      defaultWeaponId={weapon.id}
                      showWeaponSelect={false}
                      onSave={async (payload) => {
                        const res = await apiFetch('/weapons/accessories', {
                          method: 'POST',
                          body: JSON.stringify({ ...payload, weaponId: weapon.id }),
                        })
                        if (!res.ok) {
                          const d = await res.json().catch(() => ({ error: 'Failed to add gear' }))
                          return d.error || 'Failed to add gear'
                        }
                        setShowAddGear(false)
                        await onSaved()
                        return null
                      }}
                      onCancel={() => setShowAddGear(false)}
                    />
                  )}
                </div>
              )}

              {mountedAccessories.length === 0 ? (
                <p className="text-xs text-neutral-400 dark:text-neutral-500 py-2">
                  No mounted gear yet.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {mountedAccessories.map(renderAccessoryRow)}
                </div>
              )}

              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-col gap-2">
                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                  Unmounted / Rotation ({unmountedAccessories.length})
                </p>
                {unmountedAccessories.length === 0 ? (
                  <p className="text-xs text-neutral-400 dark:text-neutral-500">
                    None — use Unmount on mounted gear or uncheck "Currently mounted" when adding holsters/rotation gear for this gun.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {unmountedAccessories.map(renderAccessoryRow)}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end mt-6">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function WeaponManager({ weapons, onRefresh, onWeaponClick }: { weapons: Weapon[]; onRefresh: () => void; onWeaponClick: (weaponId: number) => void }) {
  const confirmDialog = useConfirm()
  const [weaponModal, setWeaponModal] = useState<{ mode: 'create' } | { mode: 'edit'; weapon: Weapon } | null>(null)
  const [gearModalWeapon, setGearModalWeapon] = useState<Weapon | null>(null)
  const [totals, setTotals] = useState<Record<number, number>>({})
  const [totalsLoading, setTotalsLoading] = useState(true)
  const [maintenance, setMaintenance] = useState<WeaponMaintenanceSummary>({})
  const [maintenanceLoading, setMaintenanceLoading] = useState(true)
  const [maintWeapon, setMaintWeapon] = useState<Weapon | null>(null)
  const [gearSummary, setGearSummary] = useState<WeaponGearSummary>({
    magazinesByWeaponId: {},
    accessoriesByWeaponId: {},
    unassignedAccessories: [],
  })
  const [showAddSafeGear, setShowAddSafeGear] = useState(false)
  const [editingSafeGearId, setEditingSafeGearId] = useState<number | null>(null)
  const [weaponSearch, setWeaponSearch] = useState('')
  const [weaponType, setWeaponType] = useState('all')
  const [weaponCaliber, setWeaponCaliber] = useState('all')
  const [weaponBrand, setWeaponBrand] = useState('all')
  const [weaponMaint, setWeaponMaint] = useState<'all' | 'due'>('all')
  const [weaponSort, setWeaponSort] = useState<'name' | 'fired' | 'recent'>('name')
  const [weaponView, setWeaponView] = usePersistedView('ay-armory-weapons-view')
  const [openMenuId, setOpenMenuId] = useState<number | null>(null)
  const [weaponPhotos, setWeaponPhotos] = useState<PrimaryPhotoMap>({})
  const [accessoryPhotos, setAccessoryPhotos] = useState<PrimaryPhotoMap>({})

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchPrimaryPhotos('weapon'),
      fetchPrimaryPhotos('accessory'),
    ]).then(([wp, ap]) => {
      if (cancelled) return
      setWeaponPhotos(wp)
      setAccessoryPhotos(ap)
    })
    return () => { cancelled = true }
  }, [weapons, gearSummary])

  useEffect(() => {
    if (openMenuId == null) return
    const close = () => setOpenMenuId(null)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenuId])

  const loadGearSummary = useCallback(async () => {
    try {
      const res = await apiFetch('/weapons/gear-summary')
      if (res.ok) {
        const data: WeaponGearSummary = await res.json()
        setGearSummary({
          magazinesByWeaponId: data.magazinesByWeaponId ?? {},
          accessoriesByWeaponId: data.accessoriesByWeaponId ?? {},
          unassignedAccessories: data.unassignedAccessories ?? [],
        })
      }
    } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    loadGearSummary()
  }, [loadGearSummary, weapons])

  useEffect(() => {
    let cancelled = false
    setTotalsLoading(true)
    apiFetch('/weapons/firing-summary')
      .then(r => (r.ok ? r.json() : Promise.resolve([])))
      .then((arr: { weaponId: number; totalRounds: number }[]) => {
        if (cancelled) return
        const map: Record<number, number> = {}
        for (const t of arr) map[t.weaponId] = t.totalRounds
        setTotals(map)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setTotalsLoading(false) })
    return () => { cancelled = true }
  }, [weapons])

  useEffect(() => {
    if (weapons.length === 0) { setMaintenanceLoading(false); return }
    let cancelled = false
    setMaintenanceLoading(true)
    apiFetch('/weapons/maintenance-summary')
      .then(r => (r.ok ? r.json() : {}))
      .then((summary: WeaponMaintenanceSummary) => {
        if (!cancelled) setMaintenance(summary ?? {})
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setMaintenanceLoading(false) })
    return () => { cancelled = true }
  }, [weapons])

  const reloadMaintenance = async (weaponId: number) => {
    const res = await apiFetch(`/weapons/${weaponId}/maintenance`)
    if (res.ok) {
      const data: WeaponMaintenanceData = await res.json()
      setMaintenance(m => ({ ...m, [weaponId]: data }))
    }
  }

  const deleteWeapon = async (id: number) => {
    const target = weapons.find(w => w.id === id)
    const ok = await confirmDialog({
      title: target ? `Delete ${target.name}?` : 'Delete weapon?',
      message: 'This permanently deletes the weapon and its history. Assigned gear will move back to Safe.',
      confirmLabel: 'Delete',
    })
    if (!ok) return
    const res = await apiFetch(`/weapons/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const d = await res.json()
      alert(d.error || 'Cannot delete')
      return
    }
    onRefresh()
  }

  const weaponTypes = useMemo(
    () => [...new Set(weapons.map(w => w.type).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [weapons],
  )
  const weaponCalibers = useMemo(
    () => [...new Set(weapons.map(w => w.caliber).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [weapons],
  )
  const weaponBrands = useMemo(
    () => [...new Set(weapons.map(w => w.brand).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b)),
    [weapons],
  )

  const filteredWeapons = useMemo(() => {
    const q = weaponSearch.trim().toLowerCase()
    return weapons.filter(w => {
      if (weaponType !== 'all' && w.type !== weaponType) return false
      if (weaponCaliber !== 'all' && w.caliber !== weaponCaliber) return false
      if (weaponBrand !== 'all' && (w.brand ?? '') !== weaponBrand) return false
      if (weaponMaint === 'due') {
        const evals = evalWeaponSchedules(w, totals[w.id] ?? 0, maintenance[w.id])
        if (!evals.some(e => e.isDue)) return false
      }
      if (q) {
        const haystack = [w.name, w.brand, w.caliber, w.serialNumber, w.notes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    }).sort((a, b) => {
      if (weaponSort === 'fired') return (totals[b.id] ?? 0) - (totals[a.id] ?? 0)
      if (weaponSort === 'recent') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      return a.name.localeCompare(b.name)
    })
  }, [weapons, weaponSearch, weaponType, weaponCaliber, weaponBrand, weaponMaint, weaponSort, totals, maintenance])

  const clearWeaponFilters = () => {
    setWeaponSearch('')
    setWeaponType('all')
    setWeaponCaliber('all')
    setWeaponBrand('all')
    setWeaponMaint('all')
  }

  const weaponMaintStatus = (w: Weapon): { label: string; tone: 'danger' | 'warn' | 'ok' | 'well' } => {
    if (totalsLoading || maintenanceLoading) {
      return { label: '…', tone: 'well' }
    }
    const evals = evalWeaponSchedules(w, totals[w.id] ?? 0, maintenance[w.id])
    if (evals.length === 0) {
      return { label: 'NO SCHED', tone: 'well' }
    }
    if (evals.some(e => e.overdueRounds || e.overdueDays)) {
      return { label: 'OVERDUE', tone: 'danger' }
    }
    if (evals.some(e => e.isDue)) {
      return { label: 'DUE SOON', tone: 'warn' }
    }
    return { label: 'CLEAN', tone: 'ok' }
  }

  const totalMaintDue = useMemo(
    () => (totalsLoading || maintenanceLoading ? 0 : countWeaponsMaintenanceDue(weapons, totals, maintenance)),
    [weapons, totals, maintenance, totalsLoading, maintenanceLoading],
  )

  const statusTagStyle = (tone: 'danger' | 'warn' | 'ok' | 'well') => {
    if (tone === 'danger') return 'bg-[var(--danger-soft)] text-[var(--danger)]'
    if (tone === 'warn') return 'bg-[var(--warn-soft)] text-[var(--warn)]'
    if (tone === 'ok') return 'bg-[var(--accent-soft)] text-[var(--accent)]'
    return 'bg-[var(--well)] text-[var(--muted)]'
  }

  return (
    <div className="anim-stagger-children">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <p className="recon-micro mb-1">02 // REGISTRY</p>
          <div className="flex items-center gap-2.5">
            <h2 className="text-2xl font-bold tracking-tight text-[var(--fg)]">Firearms</h2>
            {totalMaintDue > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                {totalMaintDue} DUE
              </span>
            )}
          </div>
        </div>
        <button
          onClick={() => setWeaponModal({ mode: 'create' })}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.04em] cursor-pointer hover:opacity-90 active:scale-[0.98] transition"
        >
          + New Weapon
        </button>
      </div>

      {weapons.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center">
          <p className="text-sm text-[var(--muted)]">No weapons yet.</p>
        </div>
      ) : (
        <>
          <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[var(--subtle)]">
                  <SearchIcon />
                </span>
                <input
                  type="text"
                  value={weaponSearch}
                  onChange={e => setWeaponSearch(e.target.value)}
                  placeholder="Search name, brand, caliber, serial, notes"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--well)] py-2 pl-9 pr-3 text-sm text-[var(--fg)] placeholder:text-[var(--subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                />
              </div>
              <ViewToggle value={weaponView} onChange={setWeaponView} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <select aria-label="Filter by type" value={weaponType} onChange={e => setWeaponType(e.target.value)} className={FILTER_SELECT_CLASS}>
                <option value="all">All types</option>
                {weaponTypes.map(t => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
              </select>
              <select aria-label="Filter by caliber" value={weaponCaliber} onChange={e => setWeaponCaliber(e.target.value)} className={FILTER_SELECT_CLASS}>
                <option value="all">All calibers</option>
                {weaponCalibers.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              {weaponBrands.length > 0 && (
                <select aria-label="Filter by brand" value={weaponBrand} onChange={e => setWeaponBrand(e.target.value)} className={FILTER_SELECT_CLASS}>
                  <option value="all">All brands</option>
                  {weaponBrands.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              )}
              <select aria-label="Filter by maintenance status" value={weaponMaint} onChange={e => setWeaponMaint(e.target.value as 'all' | 'due')} className={FILTER_SELECT_CLASS}>
                <option value="all">All maintenance</option>
                <option value="due">Maintenance due</option>
              </select>
              <select aria-label="Sort weapons" value={weaponSort} onChange={e => setWeaponSort(e.target.value as 'name' | 'fired' | 'recent')} className={FILTER_SELECT_CLASS}>
                <option value="name">Name (A–Z)</option>
                <option value="fired">Most Fired</option>
                <option value="recent">Recently Added</option>
              </select>
            </div>
          </div>

          {filteredWeapons.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center">
              <p className="mb-4 text-sm text-[var(--muted)]">No weapons match your filters.</p>
              <button onClick={clearWeaponFilters} className="rounded-full px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.04em] bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 transition cursor-pointer">
                Clear filters
              </button>
            </div>
          ) : weaponView === 'list' ? (
            <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
              <div className="divide-y divide-[var(--border)]">
                {filteredWeapons.map(w => {
                  const total = totals[w.id] ?? 0
                  const wMags = gearSummary.magazinesByWeaponId[w.id] ?? []
                  const totalMags = wMags.reduce((sum, m) => sum + m.quantity, 0)
                  const mountedAccs = (gearSummary.accessoriesByWeaponId[w.id] ?? []).filter(a => a.mounted !== false)
                  const status = weaponMaintStatus(w)
                  return (
                    <div
                      key={w.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onWeaponClick(w.id)}
                      onKeyDown={e => {
                        if (e.target !== e.currentTarget) return
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onWeaponClick(w.id) }
                      }}
                      className="flex flex-col gap-2 px-4 py-3.5 cursor-pointer transition-colors hover:bg-[var(--well)]/60 focus:outline-none focus-visible:bg-[var(--well)]/60"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="truncate text-sm font-bold text-[var(--fg)]">{w.name}</p>
                            <span className="recon-micro shrink-0">{w.caliber}</span>
                          </div>
                          <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--muted)] tabular-nums">
                            {totalsLoading && totals[w.id] === undefined ? '—' : total.toLocaleString()} RDS
                            {totalMags > 0 ? ` · ${totalMags} ${totalMags === 1 ? 'MAG' : 'MAGS'}` : ''}
                            {w.brand ? ` · ${w.brand}` : ''}
                            {mountedAccs.length > 0 ? ` · ${mountedAccs[0].name}${mountedAccs.length > 1 ? ` +${mountedAccs.length - 1}` : ''}` : ''}
                          </p>
                        </div>
                        <span className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.03em] ${statusTagStyle(status.tone)}`}>
                          {status.tone !== 'well' && <span className="w-1.5 h-1.5 rounded-full bg-current" />}
                          {status.label}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end" onClick={e => e.stopPropagation()}>
                        <button onClick={() => setMaintWeapon(w)} className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.03em] px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer hover:opacity-85">Maintenance</button>
                        <button onClick={() => onWeaponClick(w.id)} className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.03em] px-2.5 py-1 rounded-full border border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--well)] cursor-pointer">Details</button>
                        <button onClick={() => setWeaponModal({ mode: 'edit', weapon: w })} className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.03em] px-2.5 py-1 rounded-full border border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--well)] cursor-pointer">Edit</button>
                        <button onClick={() => deleteWeapon(w.id)} className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.03em] px-2.5 py-1 rounded-full border border-[var(--border)] text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer">Delete</button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
              {filteredWeapons.map(w => {
                const total = totals[w.id]
                const maintReady = !(totalsLoading || maintenanceLoading || total === undefined)
                const evals = maintReady ? evalWeaponSchedules(w, total ?? 0, maintenance[w.id] ?? { schedules: [], logs: [] }) : []
                const overdueCount = evals.filter(e => e.overdueRounds || e.overdueDays).length
                const dueCount = evals.filter(e => e.isDue).length
                const hasOverdue = maintReady && overdueCount > 0
                const hasDue = maintReady && !hasOverdue && dueCount > 0
                const topEval = evals[0] ?? null
                const extraSchedules = Math.max(0, evals.length - 1)

                const wMags = gearSummary.magazinesByWeaponId[w.id] ?? []
                const wAccs = gearSummary.accessoriesByWeaponId[w.id] ?? []
                const totalMags = wMags.reduce((sum, m) => sum + m.quantity, 0)
                const mountedAccs = wAccs.filter(a => a.mounted !== false)
                const unmountedCount = wAccs.length - mountedAccs.length
                const visibleMounted = mountedAccs.slice(0, 2)
                const extraMounted = mountedAccs.length - visibleMounted.length
                const isNewWeapon = w.createdAt ? (Date.now() - new Date(w.createdAt).getTime()) < 7 * 86400000 : false

                const statusPill = hasOverdue
                  ? { label: overdueCount > 1 ? `${overdueCount} OVERDUE` : 'OVERDUE', tone: 'danger' as const }
                  : hasDue
                    ? { label: dueCount > 1 ? `${dueCount} DUE` : 'DUE SOON', tone: 'warn' as const }
                    : topEval
                      ? { label: 'CLEAN', tone: 'ok' as const }
                      : isNewWeapon
                        ? { label: 'NEW', tone: 'ok' as const }
                        : { label: 'NO SCHED', tone: 'well' as const }

                const pct = topEval
                  ? topEval.schedule.intervalRounds != null
                    ? topEval.pctRounds
                    : topEval.schedule.intervalDays != null
                      ? topEval.pctDays
                      : topEval.dueAfterFiring ? 100 : 0
                  : 0
                const barTone = hasOverdue
                  ? 'bg-[var(--danger)]'
                  : hasDue
                    ? 'bg-[var(--warn)]'
                    : 'bg-[var(--accent)]'

                return (
                  <div
                    key={w.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onWeaponClick(w.id)}
                    onKeyDown={e => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        onWeaponClick(w.id)
                      }
                    }}
                    className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden flex flex-col h-full cursor-pointer hover:border-[var(--subtle)] transition-colors"
                  >
                    <div className="p-4 flex-1 flex flex-col">
                      <div className="flex items-center justify-between gap-2">
                        <span className="recon-micro truncate">{w.caliber} · {w.type}</span>
                        <div className="shrink-0 flex items-center gap-1" onClick={e => e.stopPropagation()}>
                          <span className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.03em] px-2.5 py-0.5 rounded-full ${statusTagStyle(statusPill.tone)}`}>
                            {statusPill.tone !== 'well' && <span className="w-1.5 h-1.5 rounded-full bg-current" />}
                            {statusPill.label}
                          </span>
                          <div className="relative">
                            <button
                              type="button"
                              aria-label={`More actions for ${w.name}`}
                              aria-expanded={openMenuId === w.id}
                              onClick={() => setOpenMenuId(id => id === w.id ? null : w.id)}
                              className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--well)] cursor-pointer transition-colors"
                            >
                              ⋯
                            </button>
                            {openMenuId === w.id && (
                              <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[var(--border)] bg-[var(--card)] py-1 z-20 shadow-lg">
                                <button
                                  type="button"
                                  onClick={() => { setOpenMenuId(null); setWeaponModal({ mode: 'edit', weapon: w }) }}
                                  className="w-full text-left px-3 py-1.5 text-xs text-[var(--fg)] hover:bg-[var(--well)] cursor-pointer"
                                >
                                  Edit weapon
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setOpenMenuId(null); deleteWeapon(w.id) }}
                                  className="w-full text-left px-3 py-1.5 text-xs text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 mt-2 min-w-0">
                        {weaponPhotos[w.id] && (
                          <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--well)] shrink-0">
                            <AuthImage photoId={weaponPhotos[w.id].photoId} variant="thumb" alt={w.name} className="w-full h-full object-cover" />
                            {weaponPhotos[w.id].count > 1 && (
                              <span className="absolute bottom-0.5 right-0.5 px-1 py-0 rounded bg-black/75 text-white font-mono text-[9px] font-semibold tabular-nums">
                                {weaponPhotos[w.id].count}
                              </span>
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-[15px] font-bold tracking-tight text-[var(--fg)] truncate">{w.name}</p>
                          <p className="text-[11.5px] text-[var(--muted)] truncate mt-0.5">
                            {visibleMounted.length > 0
                              ? visibleMounted.map(a => a.name).join(' · ') + (extraMounted > 0 ? ` +${extraMounted}` : '')
                              : w.brand || (w.serialNumber ? `S/N ${w.serialNumber}` : 'No accessories mounted')}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3.5 flex items-baseline justify-between gap-2">
                        {totalsLoading && total === undefined ? (
                          <div className="h-5 w-16 bg-[var(--well)] animate-pulse rounded" />
                        ) : (
                          <span className="font-mono text-sm font-bold tabular-nums text-[var(--fg)]">
                            {total?.toLocaleString() ?? '0'}{' '}
                            <span className="text-[10.5px] font-medium text-[var(--muted)]">RDS</span>
                          </span>
                        )}
                        <span className="recon-micro">
                          {totalMags > 0
                            ? `${totalMags} ${totalMags === 1 ? 'MAG' : 'MAGS'}`
                            : unmountedCount > 0
                              ? `${unmountedCount} ROTATION`
                              : '0 MAGS'}
                        </span>
                      </div>

                      <div className="mt-auto pt-2.5">
                        {!maintReady ? (
                          <div className="h-[5px] rounded-full bg-[var(--well)] animate-pulse" />
                        ) : topEval ? (
                          <>
                            <div className="h-[5px] rounded-full bg-[var(--well)] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-[width] duration-300 ${barTone}`}
                                style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
                              />
                            </div>
                            <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--muted)] tabular-nums">
                              <span className="truncate">{topEval.schedule.name}{extraSchedules > 0 ? ` +${extraSchedules}` : ''}</span>
                              <span className={`shrink-0 ${hasOverdue ? 'text-[var(--danger)] font-semibold' : hasDue ? 'text-[var(--warn)] font-semibold' : ''}`}>
                                {topEval.statusLabel}
                              </span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="h-[5px] rounded-full bg-[var(--well)] overflow-hidden" />
                            <p className="mt-1.5 font-mono text-[10px] text-[var(--subtle)]">
                              No maintenance schedule configured
                            </p>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex border-t border-[var(--border)] divide-x divide-[var(--border)]" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setMaintWeapon(w)}
                        className="flex-1 py-2.5 px-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:bg-[var(--well)] hover:text-[var(--fg)] transition-colors cursor-pointer"
                      >
                        {topEval ? 'Log Clean' : 'Schedule'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onWeaponClick(w.id)}
                        className="flex-1 py-2.5 px-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:bg-[var(--well)] hover:text-[var(--fg)] transition-colors cursor-pointer"
                      >
                        Details ›
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Unassigned Gear (In Safe) */}
      <section className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <h3 className="recon-micro">
              GEAR IN SAFE (UNASSIGNED)
            </h3>
            {gearSummary.unassignedAccessories.length > 0 && (
              <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)] tabular-nums">
                {gearSummary.unassignedAccessories.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => { setShowAddSafeGear(true); setEditingSafeGearId(null) }}
            className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] px-3 py-1.5 border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] rounded-full cursor-pointer hover:bg-[var(--well)] transition-colors"
          >
            + Add Gear
          </button>
        </div>

        {gearSummary.unassignedAccessories.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card)] p-5 text-center">
            <p className="text-xs text-[var(--muted)]">
              No loose gear in the safe. Track spare optics, holsters, lights, or parts here and attach them to a gun anytime.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {gearSummary.unassignedAccessories.map(acc => {
              const meta = getAccessoryCategoryMeta(acc.category)
              return (
                <div key={acc.id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {accessoryPhotos[acc.id] && (
                        <div className="w-10 h-10 rounded-lg overflow-hidden border border-[var(--border)] bg-[var(--well)] shrink-0">
                          <AuthImage photoId={accessoryPhotos[acc.id].photoId} variant="thumb" alt={acc.name} className="w-full h-full object-cover" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)]">
                            {meta.badge}
                          </span>
                          {acc.batteryType && (
                            <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)]">
                              {acc.batteryType}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-[var(--fg)] mt-1 truncate">{acc.name}</p>
                        {acc.brand && <p className="text-xs text-[var(--muted)]">{acc.brand}</p>}
                      </div>
                    </div>
                  </div>
                  {acc.serialNumber && <p className="font-mono text-[11px] text-[var(--muted)]">S/N: {acc.serialNumber}</p>}
                  {acc.notes && <p className="text-xs text-[var(--muted)]">{acc.notes}</p>}
                  <div className="mt-auto pt-2.5 border-t border-[var(--border)] flex items-center gap-2 flex-wrap">
                    {weapons.length > 0 && (
                      <select
                        defaultValue=""
                        onChange={async (e) => {
                          const wid = e.target.value ? Number(e.target.value) : null
                          if (!wid) return
                          const res = await apiFetch(`/weapons/accessories/${acc.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ weaponId: wid }),
                          })
                          if (res.ok) await loadGearSummary()
                        }}
                        className="flex-1 min-w-[130px] text-xs px-2 py-1 border border-[var(--border)] rounded-lg bg-[var(--well)] text-[var(--fg)] cursor-pointer"
                      >
                        <option value="" disabled>Attach to gun…</option>
                        {weapons.map(w => (
                          <option key={w.id} value={String(w.id)}>{w.name}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => { setEditingSafeGearId(acc.id); setShowAddSafeGear(false) }}
                      className="font-mono text-[10.5px] font-semibold uppercase px-2.5 py-1 border border-[var(--border)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--well)] rounded-lg cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirmDialog({
                          title: `Delete ${acc.name}?`,
                          message: 'This permanently removes this gear item from your safe.',
                          confirmLabel: 'Delete',
                        })
                        if (!ok) return
                        const res = await apiFetch(`/weapons/accessories/${acc.id}`, { method: 'DELETE' })
                        if (res.ok) await loadGearSummary()
                      }}
                      className="font-mono text-[10.5px] font-semibold uppercase px-2.5 py-1 border border-[var(--border)] text-[var(--danger)] hover:bg-[var(--danger-soft)] rounded-lg cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {(showAddSafeGear || editingSafeGearId != null) && (() => {
        const editingAcc = editingSafeGearId != null
          ? gearSummary.unassignedAccessories.find(a => a.id === editingSafeGearId) ?? null
          : null
        return (
          <SafeAccessoryModal
            weapons={weapons}
            initial={editingAcc}
            onSave={async (payload) => {
              const url = editingAcc ? `/weapons/accessories/${editingAcc.id}` : '/weapons/accessories'
              const res = await apiFetch(url, {
                method: editingAcc ? 'PATCH' : 'POST',
                body: JSON.stringify(payload),
              })
              if (!res.ok) {
                const d = await res.json().catch(() => ({ error: 'Failed to save gear' }))
                return d.error || 'Failed to save gear'
              }
              setShowAddSafeGear(false)
              setEditingSafeGearId(null)
              await loadGearSummary()
              return null
            }}
            onClose={() => { setShowAddSafeGear(false); setEditingSafeGearId(null) }}
          />
        )
      })()}

      {weaponModal && (
        <WeaponFormModal
          weapon={weaponModal.mode === 'edit' ? weaponModal.weapon : null}
          unassignedAccessories={weaponModal.mode === 'create' ? gearSummary.unassignedAccessories : []}
          onClose={() => setWeaponModal(null)}
          onSaved={async (saved, opts) => {
            setWeaponModal(null)
            onRefresh()
            await loadGearSummary()
            if (opts?.openGear) {
              setGearModalWeapon(saved)
            }
          }}
        />
      )}

      {gearModalWeapon && (
        <GearModal
          weapon={gearModalWeapon}
          weapons={weapons.some(w => w.id === gearModalWeapon.id) ? weapons : [...weapons, gearModalWeapon]}
          magazines={gearSummary.magazinesByWeaponId[gearModalWeapon.id] ?? []}
          accessories={gearSummary.accessoriesByWeaponId[gearModalWeapon.id] ?? []}
          unassignedAccessories={gearSummary.unassignedAccessories}
          onClose={() => setGearModalWeapon(null)}
          onSaved={async () => {
            await loadGearSummary()
            onRefresh()
          }}
        />
      )}

      {maintWeapon && (
        <MaintenanceModal
          weapon={maintWeapon}
          totalRounds={totals[maintWeapon.id] ?? 0}
          maintenance={maintenance[maintWeapon.id] ?? { schedules: [], logs: [] }}
          onClose={() => setMaintWeapon(null)}
          onSaved={async () => {
            await reloadMaintenance(maintWeapon.id)
            onRefresh()
            const res = await apiFetch(`/weapons/${maintWeapon.id}`)
            if (res.ok) {
              const updated: Weapon = await res.json()
              setMaintWeapon(updated)
            }
          }}
        />
      )}
    </div>
  )
}

const AMMO_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ef4444', '#71717a']
const GUN_COLORS = ['#3b82f6', '#22c55e', '#f59e0b']


function WeaponDetailView({ weaponId, weapons = [], onBack, onRefresh }: {
  weaponId: number; weapons?: Weapon[]; onBack: () => void; onRefresh: () => void
}) {
  const confirmDialog = useConfirm()
  const [weapon, setWeapon] = useState<Weapon | null>(null)
  const [history, setHistory] = useState<any>(null)
  const [maintenance, setMaintenance] = useState<WeaponMaintenanceData>({ schedules: [], logs: [] })
  const [magazines, setMagazines] = useState<WeaponMagazine[]>([])
  const [accessories, setAccessories] = useState<WeaponAccessory[]>([])
  const [unassignedAccessories, setUnassignedAccessories] = useState<WeaponAccessory[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [showMaintenance, setShowMaintenance] = useState(false)
  const [maintenanceInitialTab, setMaintenanceInitialTab] = useState<'log' | 'schedules' | undefined>(undefined)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [activeAmmo, setActiveAmmo] = useState<number | null>(null)

  // Gear & Magazines modal state
  const [showGearModal, setShowGearModal] = useState(false)
  const [gearModalTab, setGearModalTab] = useState<'magazines' | 'gear' | undefined>(undefined)
  const [showAllHistory, setShowAllHistory] = useState(false)
  const [purchaseDetailsOpen, setPurchaseDetailsOpen] = useState(false)
  const [weaponDocs, setWeaponDocs] = useState<DocumentItem[]>([])
  const [linkedTrustDoc, setLinkedTrustDoc] = useState<DocumentItem | null>(null)
  const [linkedMountedStampDocs, setLinkedMountedStampDocs] = useState<{ doc: DocumentItem; badge: string; subtitle?: string }[]>([])
  const [stampViewerDoc, setStampViewerDoc] = useState<DocumentItem | null>(null)

  useEffect(() => { setShowAllHistory(false) }, [weaponId])

  const loadGear = useCallback(async () => {
    const gRes = await apiFetch('/weapons/gear-summary')
    if (gRes.ok) {
      const summary: WeaponGearSummary = await gRes.json()
      setMagazines(summary.magazinesByWeaponId?.[weaponId] ?? [])
      setAccessories(summary.accessoriesByWeaponId?.[weaponId] ?? [])
      setUnassignedAccessories(summary.unassignedAccessories ?? [])
    }
  }, [weaponId])

  const loadWeaponDocs = useCallback(async (weaponRow?: Weapon | null, accessoryRows?: WeaponAccessory[]) => {
    try {
      const own = await fetchEntityDocuments('weapon', weaponId)
      setWeaponDocs(own)
    } catch {
      setWeaponDocs([])
    }
    const mounted = (accessoryRows ?? []).filter(a => a.mounted !== false)
    const stampLinks: { doc: DocumentItem; badge: string; subtitle?: string }[] = []
    await Promise.all(mounted.filter(a => a.isNfa).map(async (acc) => {
      try {
        const docs = await fetchEntityDocuments('accessory', acc.id)
        for (const doc of docs.filter(d => d.category === 'tax_stamp')) {
          stampLinks.push({ doc, badge: 'Mounted Suppressor', subtitle: acc.name })
        }
      } catch { /* ignore */ }
    }))
    // de-dupe by doc id
    const seen = new Set<number>()
    setLinkedMountedStampDocs(stampLinks.filter(l => (seen.has(l.doc.id) ? false : (seen.add(l.doc.id), true))))

    const trustId = weaponRow?.nfaTrustDocumentId ?? mounted.find(a => a.nfaTrustDocumentId)?.nfaTrustDocumentId ?? null
    if (trustId) {
      try {
        const userDocs = await fetchEntityDocuments('user')
        setLinkedTrustDoc(userDocs.find(d => d.id === trustId) ?? null)
      } catch {
        setLinkedTrustDoc(null)
      }
    } else {
      setLinkedTrustDoc(null)
    }
  }, [weaponId])

  const load = useCallback(async () => {
    setLoading(true)
    const [wRes, hRes, mRes, gRes] = await Promise.all([
      apiFetch(`/weapons/${weaponId}`),
      apiFetch(`/weapons/${weaponId}/history`),
      apiFetch(`/weapons/${weaponId}/maintenance`),
      apiFetch('/weapons/gear-summary'),
    ])
    const w: Weapon | null = wRes.ok ? await wRes.json() : null
    if (w) setWeapon(w)
    if (hRes.ok) setHistory(await hRes.json())
    if (mRes.ok) setMaintenance(await mRes.json())
    let accs: WeaponAccessory[] = []
    if (gRes.ok) {
      const summary: WeaponGearSummary = await gRes.json()
      accs = summary.accessoriesByWeaponId?.[weaponId] ?? []
      setMagazines(summary.magazinesByWeaponId?.[weaponId] ?? [])
      setAccessories(accs)
      setUnassignedAccessories(summary.unassignedAccessories ?? [])
    }
    await loadWeaponDocs(w, accs)
    setLoading(false)
  }, [weaponId, loadWeaponDocs])

  useEffect(() => { load() }, [load])

  const deleteWeapon = async () => {
    const res = await apiFetch(`/weapons/${weaponId}`, { method: 'DELETE' })
    setShowDeleteConfirm(false)
    if (!res.ok) {
      const d = await res.json()
      alert(d.error || 'Cannot delete')
      return
    }
    onRefresh()
    onBack()
  }

  type TimelineEvent =
    | { kind: 'shot'; id: string; at: string; rounds: number; ammoName: string; sessionNote: string | null }
    | { kind: 'maintenance'; id: string; at: string; title: string; roundCount: number; note: string | null }
    | { kind: 'added'; id: string; at: string; initialRounds: number }

  const practice = useMemo(() => {
    const sessions: any[] = history?.sessions ?? []
    const totalRounds: number = history?.totalRounds ?? 0
    const now = Date.now()
    let last30 = 0, last90 = 0, lastShot: string | null = null
    for (const s of sessions) {
      for (const st of (s.strings ?? [])) {
        const age = now - new Date(st.occurredAt).getTime()
        if (age <= 30 * 86400000) last30 += st.rounds
        if (age <= 90 * 86400000) last90 += st.rounds
        if (!lastShot || new Date(st.occurredAt) > new Date(lastShot)) lastShot = st.occurredAt
      }
    }
    return { last30, last90, lastShot, perSession: sessions.length > 0 ? Math.round(totalRounds / sessions.length) : 0 }
  }, [history])

  const timeline = useMemo<TimelineEvent[]>(() => {
    const sessions: any[] = history?.sessions ?? []
    const events: TimelineEvent[] = []
    for (const s of sessions) {
      for (const st of (s.strings ?? [])) {
        events.push({ kind: 'shot', id: `shot-${st.id}`, at: st.occurredAt, rounds: st.rounds, ammoName: st.ammoName, sessionNote: s.note ?? null })
      }
    }
    for (const l of maintenance.logs) {
      events.push({ kind: 'maintenance', id: `maint-${l.id}`, at: l.performedAt, title: l.title, roundCount: l.roundCountAtMaintenance, note: l.note })
    }
    if (weapon?.createdAt) {
      events.push({ kind: 'added', id: `added-${weapon.id}`, at: weapon.createdAt, initialRounds: weapon.initialRounds ?? 0 })
    }
    return events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [history, maintenance.logs, weapon?.id, weapon?.createdAt, weapon?.initialRounds])


  const weeks = useMemo(() => {
    const sessions: any[] = history?.sessions ?? []
    const now = Date.now()
    const buckets = Array.from({ length: 12 }, (_, i) => ({
      rounds: 0,
      start: now - (11 - i) * 7 * 86400000 - 6 * 86400000,
    }))
    for (const s of sessions) {
      for (const st of (s.strings ?? [])) {
        const idx = 11 - Math.floor((now - new Date(st.occurredAt).getTime()) / (7 * 86400000))
        if (idx >= 0 && idx < 12) buckets[idx].rounds += st.rounds
      }
    }
    return buckets.map((b, i) => ({
      key: i,
      rounds: b.rounds,
      label: new Date(b.start).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }),
    }))
  }, [history])

  if (loading) return (
    <div className="space-y-4" aria-label="Loading weapon">
      <div className="h-5 w-16 rounded bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
      <div className="h-44 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 h-40 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
        <div className="h-40 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
      </div>
    </div>
  )
  if (!weapon) return (
    <div>
      <button onClick={onBack} className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors">← Back</button>
      <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-4">Weapon not found.</p>
    </div>
  )

  const total: number = history?.totalRounds ?? 0
  const initial: number = weapon.initialRounds ?? history?.weapon?.initialRounds ?? 0
  const tracked = Math.max(0, total - initial)

  const scheduleEvals = evalWeaponSchedules(weapon, total, maintenance)
  const anyOverdue = scheduleEvals.some(e => e.overdueRounds || e.overdueDays)
  const anyDue = scheduleEvals.some(e => e.isDue)
  const dueCount = scheduleEvals.filter(e => e.isDue).length

  const byAmmoType: any[] = history?.byAmmoType ?? []

  const activityTotal = weeks.reduce((s, w) => s + w.rounds, 0)


  const coarseTime = (iso: string) => {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
    if (days <= 0) return 'today'
    if (days === 1) return 'yesterday'
    if (days < 30) return `${days}d ago`
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }

  const verdict = (() => {
    if (!practice.lastShot) return { dot: 'bg-neutral-300', text: 'No range time logged yet' }
    const ageDays = (Date.now() - new Date(practice.lastShot).getTime()) / 86400000
    if (ageDays <= 14 && practice.last30 >= 100) return { dot: 'bg-green-500', text: `Active · ${practice.last30.toLocaleString()} rds in 30d · last shot ${coarseTime(practice.lastShot)}` }
    if (ageDays <= 90) return { dot: 'bg-amber-400', text: `Recent · ${practice.last90.toLocaleString()} rds in 90d · last shot ${coarseTime(practice.lastShot)}` }
    return { dot: 'bg-neutral-300', text: `Idle · last shot ${coarseTime(practice.lastShot)}` }
  })()

  return (
    <div key={`weapon-loaded-${weaponId}`} className="anim-stagger-children">
      {/* Back */}
      <div className="flex items-center gap-3 mb-6">
        <button
          onClick={onBack}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors"
        >
          ← Back
        </button>
      </div>

      {/* Photos (2A Hero + Filmstrip) */}
      <div className="mb-6">
        <PhotoGallery
          entityType="weapon"
          entityId={weaponId}
          variant="hero"
          confirmDelete={() => confirmDialog({
            title: 'Delete photo?',
            message: 'This photo will be permanently removed.',
            confirmLabel: 'Delete',
            destructive: true,
          })}
        />
      </div>

      {/* Weapon overview + ammo side by side on wide screens */}
      <div className="md:grid md:grid-cols-3 md:gap-6 md:items-stretch mb-8">
      <div className="min-w-0 md:col-span-2">
      {/* Weapon overview card */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mb-8 md:mb-0 h-full">
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">{weapon.name}</h2>
                <button onClick={() => setEditing(true)} title="Edit weapon"
                  className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 cursor-pointer transition-colors">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07A4.5 4.5 0 018.738 17.5l-3.5.875.875-3.5a4.5 4.5 0 011.447-1.843L16.862 4.487z" /></svg>
                </button>
                {weapon.isNfa && (
                  <>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">NFA · {nfaTypeLabel(weapon.nfaType)}</span>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${weapon.nfaStatus === 'pending' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'}`}>
                      {nfaFormLabel(weapon.nfaFormType)} {weapon.nfaStatus === 'pending' ? `Pending${weapon.nfaSubmittedAt ? ` · ${nfaWaitingDays(weapon.nfaSubmittedAt)}d` : ''}` : 'Approved'}
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 mt-1 text-sm text-neutral-500 dark:text-neutral-400 flex-wrap">
                {weapon.brand && (
                  <span className="bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded-full font-medium text-neutral-700 dark:text-neutral-200">
                    {weapon.brand}
                  </span>
                )}
                <span className="bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded-full capitalize">{weapon.type}</span>
                <span className="bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded-full">{weapon.caliber}</span>
                {weapon.serialNumber && <span>S/N: {weapon.serialNumber}</span>}
                {weapon.createdAt && (
                  <span className="text-xs text-neutral-400 dark:text-neutral-500">
                    Added {new Date(weapon.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                )}
              </div>
            </div>
            {weapon.isNfa && (
              <button
                type="button"
                onClick={() => {
                  const stamp = weaponDocs.find(d => d.category === 'tax_stamp')
                  if (stamp) setStampViewerDoc(stamp)
                  else document.getElementById('weapon-documents')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
                className="shrink-0 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 cursor-pointer"
                title={weaponDocs.some(d => d.category === 'tax_stamp') ? 'Open tax stamp' : 'No tax stamp uploaded yet — jump to documents'}
              >
                Show Stamp
              </button>
            )}
          </div>
              {weapon.notes && <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-2">{weapon.notes}</p>}
            {/* Rotation status */}
            <div className="mt-3 flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
              <span className={`w-2 h-2 rounded-full shrink-0 ${verdict.dot}`} />
              <span className="truncate">{verdict.text}</span>
            </div>
              <div className="grid grid-cols-3 gap-2 mt-3">
                {[
                  { value: total.toLocaleString(), label: 'fired', sub: initial > 0 ? `${initial.toLocaleString()} prior + ${tracked.toLocaleString()} tracked` : '' },
                  { value: practice.perSession.toLocaleString(), label: 'avg/session', sub: '' },
                  { value: practice.last30.toLocaleString(), label: 'last 30d', sub: '' },
                ].map(s => (
                  <div key={s.label} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-3 py-2.5 text-left">
                    <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">{s.label}</p>
                    <p className="text-2xl font-bold tabular-nums mt-0.5">{s.value}</p>
                    {s.sub !== '' && <p className="text-[11px] leading-tight text-neutral-400 dark:text-neutral-500 tabular-nums mt-0.5">{s.sub}</p>}
                  </div>
                ))}
              </div>

              {(weapon.purchasePriceCents != null || weapon.fflTransferFeeCents != null || weapon.vendor || weapon.purchasedAt || weapon.orderNumber) && (
                <div className="mt-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/40 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="min-w-0">
                      <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">Purchase Total</p>
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100 tabular-nums">
                          {formatMoneyCents((weapon.purchasePriceCents ?? 0) + (weapon.fflTransferFeeCents ?? 0))}
                        </p>
                        {weapon.purchasedAt && <span className="text-xs text-neutral-500 dark:text-neutral-400">{new Date(weapon.purchasedAt).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span>}
                        {weapon.vendor && <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">· {weapon.vendor}</span>}
                      </div>
                    </div>
                    <button type="button" onClick={() => setPurchaseDetailsOpen(v => !v)} className="text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer underline decoration-dotted underline-offset-2">
                      ⓘ Details
                    </button>
                  </div>
                  {purchaseDetailsOpen && (
                    <div className="mt-2 pt-2 border-t border-neutral-200 dark:border-neutral-700 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                      <p className="text-neutral-500 dark:text-neutral-400">Gun price <span className="text-neutral-800 dark:text-neutral-100 tabular-nums">{weapon.purchasePriceCents != null ? formatMoneyCents(weapon.purchasePriceCents) : '—'}</span></p>
                      <p className="text-neutral-500 dark:text-neutral-400">FFL transfer <span className="text-neutral-800 dark:text-neutral-100 tabular-nums">{weapon.fflTransferFeeCents != null ? formatMoneyCents(weapon.fflTransferFeeCents) : '—'}</span></p>
                      <p className="text-neutral-500 dark:text-neutral-400">Transferring FFL <span className="text-neutral-800 dark:text-neutral-100">{weapon.fflName || '—'}</span></p>
                      <p className="text-neutral-500 dark:text-neutral-400">Order # <span className="text-neutral-800 dark:text-neutral-100">{weapon.orderNumber || '—'}</span></p>
                      {(() => {
                        const receipt = weaponDocs.find(d => d.category === 'receipt') || weaponDocs.find(d => d.category === 'ffl_transfer')
                        return receipt ? (
                          <button type="button" onClick={() => setStampViewerDoc(receipt)} className="sm:col-span-2 text-left text-xs text-blue-700 dark:text-blue-400 hover:underline cursor-pointer mt-1">Open receipt / transfer doc →</button>
                        ) : null
                      })()}
                    </div>
                  )}
                </div>
              )}

              {weapon.isNfa && (
                <div className="mt-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/40 px-3 py-2.5">
                  <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide mb-1.5">NFA details</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                    <p className="text-neutral-500 dark:text-neutral-400">Control # <span className="text-neutral-800 dark:text-neutral-100">{weapon.nfaControlNumber || '—'}</span></p>
                    <p className="text-neutral-500 dark:text-neutral-400">Registered to <span className="text-neutral-800 dark:text-neutral-100 capitalize">{weapon.nfaRegistrationType || '—'}</span></p>
                    <p className="text-neutral-500 dark:text-neutral-400">Engraving <span className="text-neutral-800 dark:text-neutral-100">{weapon.nfaEngravingText || '—'}</span></p>
                    <p className="text-neutral-500 dark:text-neutral-400">Barrel / OAL <span className="text-neutral-800 dark:text-neutral-100">{[weapon.nfaBarrelLength, weapon.nfaOverallLength].filter(Boolean).join(' / ') || '—'}</span></p>
                  </div>
                </div>
              )}
            {/* Maintenance */}
            <div onClick={() => { setMaintenanceInitialTab(undefined); setShowMaintenance(true) }} className={`mt-4 rounded-xl border px-3.5 py-3 cursor-pointer transition-colors ${anyOverdue ? 'border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/25 hover:bg-red-50 dark:hover:bg-red-950/40' : anyDue ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 hover:bg-amber-50 dark:hover:bg-amber-950/40' : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700/60'}`}>
              <div className="flex justify-between items-baseline text-xs mb-2">
                <span className="font-semibold text-neutral-700 dark:text-neutral-200 uppercase tracking-wide text-[11px]">Maintenance</span>
                <span className={`font-semibold shrink-0 ml-2 ${anyOverdue ? 'text-red-600 dark:text-red-400' : anyDue ? 'text-amber-700 dark:text-amber-300' : 'text-neutral-600 dark:text-neutral-300'}`}>
                  {scheduleEvals.length === 0 ? 'Set up →' : anyDue ? `${dueCount} due · Manage →` : 'Manage →'}
                </span>
              </div>
              {scheduleEvals.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {scheduleEvals.map(ev => {
                    const isOverdue = ev.overdueRounds || ev.overdueDays
                    return (
                      <div key={ev.schedule.id}>
                        <div className="flex justify-between items-baseline text-xs gap-2">
                          <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate">{ev.schedule.name}</span>
                          <span className={`text-[11px] shrink-0 tabular-nums ${isOverdue ? 'text-red-600 dark:text-red-400 font-semibold' : ev.dueAfterFiring ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-neutral-500 dark:text-neutral-400'}`}>
                            {ev.statusLabel}
                          </span>
                        </div>
                        {ev.schedule.intervalRounds != null && (
                          <div className="mt-1">
                            <div className="h-1.5 bg-neutral-200 dark:bg-neutral-700 rounded-full overflow-hidden">
                              <div className={`h-full ${ev.overdueRounds ? 'bg-red-500' : 'bg-neutral-900 dark:bg-neutral-100'}`} style={{ width: `${ev.pctRounds}%` }} />
                            </div>
                          </div>
                        )}
                        {ev.schedule.intervalDays != null && (
                          <div className="mt-1">
                            <div className="h-1.5 bg-neutral-200 dark:bg-neutral-700 rounded-full overflow-hidden">
                              <div className={`h-full ${ev.overdueDays ? 'bg-red-500' : 'bg-blue-600'}`} style={{ width: `${ev.pctDays}%` }} />
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">No maintenance schedule · tap to set up</p>
              )}
            </div>
        </div>
      </div>
      </div>
      <div className="min-w-0 flex flex-col gap-4 h-full">
            {/* Ammo through this gun */}
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm flex-1">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Ammo</p>
              {byAmmoType.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-2">
                  <div className="relative w-full max-w-[180px] mx-auto flex items-center justify-center">
                    <svg viewBox="0 0 120 120" className="w-full h-[180px]" aria-hidden="true">
                      <circle cx="60" cy="60" r="46" fill="none" stroke="var(--chart-grid)" strokeWidth="14" />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-2xl font-bold tabular-nums text-neutral-900 dark:text-neutral-100">0</span>
                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400">rds fired</span>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 text-center mt-3 max-w-[200px]">Ammo breakdown appears after your first range day</p>
                </div>
              ) : (
<div className="flex flex-col gap-2">
                  <div className="relative mx-auto w-full max-w-[220px]">
                    <ResponsiveContainer width="100%" height={180}>
                      <PieChart>
                        <Pie data={byAmmoType} dataKey="rounds" nameKey="name" innerRadius={62} outerRadius={85} paddingAngle={3} strokeWidth={0} onMouseEnter={(_: any, i: number) => setActiveAmmo(i)} onMouseLeave={() => setActiveAmmo(null)}>
                          {byAmmoType.map((a: any, i: number) => (
                            <Cell key={a.ammoTypeId} fill={AMMO_COLORS[i % AMMO_COLORS.length]} opacity={activeAmmo == null || activeAmmo === i ? 1 : 0.3} />
                          ))}
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-2xl font-bold tabular-nums text-neutral-900 dark:text-neutral-100">{(activeAmmo != null && byAmmoType[activeAmmo] ? byAmmoType[activeAmmo].rounds : total).toLocaleString()}</span>
                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400 max-w-[130px] truncate">{activeAmmo != null && byAmmoType[activeAmmo] ? byAmmoType[activeAmmo].name : 'rds fired'}</span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 mt-1">
                    {byAmmoType.map((a: any, i: number) => {
                      const pct = total > 0 ? Math.round((a.rounds / total) * 100) : 0
                      return (
                        <div key={a.ammoTypeId} onMouseEnter={() => setActiveAmmo(i)} onMouseLeave={() => setActiveAmmo(null)}
                          className={`flex items-center gap-1.5 text-xs rounded-md px-1 -mx-1 py-0.5 cursor-default ${activeAmmo === i ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}>
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: AMMO_COLORS[i % AMMO_COLORS.length] }} />
                          <span className="truncate text-neutral-700 dark:text-neutral-300">{a.name}</span>
                          <span className="ml-auto tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">{pct}%</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
      </div>
      </div>

      {/* Gear & Magazines */}
      {(() => {
        const totalMagCount = magazines.reduce((sum, m) => sum + m.quantity, 0)
        const mountedAccessories = accessories.filter(a => a.mounted !== false)
        const unmountedAccessories = accessories.filter(a => a.mounted === false)
        const batteryAccessories = accessories.filter(a => a.batteryType && a.batteryType.trim().length > 0)
        const hasBatterySchedule = maintenance.schedules.some(s => s.name.toLowerCase().includes("battery"))
        const showBatteryBridge = batteryAccessories.length > 0 && !hasBatterySchedule
        const batteryTypes = Array.from(new Set(batteryAccessories.map(a => a.batteryType!.trim())))

        const renderReadOnlyAccessory = (acc: WeaponAccessory) => {
          const meta = getAccessoryCategoryMeta(acc.category)
          return (
            <div key={acc.id} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/50 px-3 py-2.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${meta.chipClass}`}>
                  {meta.badge}
                </span>
                {acc.batteryType && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-neutral-200/80 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200">
                    {acc.batteryType}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 mt-1">
                {acc.name}
                {acc.brand && !acc.name.toLowerCase().includes(acc.brand.toLowerCase()) && (
                  <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400"> · {acc.brand}</span>
                )}
              </p>
              {acc.serialNumber && <p className="text-[11px] text-neutral-500 dark:text-neutral-400">S/N: {acc.serialNumber}</p>}
              {acc.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{acc.notes}</p>}
            </div>
          )
        }

        return (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mb-8">
            <div className="flex items-center justify-between mb-4">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                Gear &amp; Magazines
              </p>
              <button
                type="button"
                onClick={() => { setGearModalTab("gear"); setShowGearModal(true) }}
                className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer"
              >
                Manage →
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Magazines Section (read-only) */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Magazines</h4>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums">
                      {totalMagCount} {totalMagCount === 1 ? "mag" : "mags"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setGearModalTab("magazines"); setShowGearModal(true) }}
                    className="text-[11px] text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 underline cursor-pointer"
                  >
                    Manage
                  </button>
                </div>

                {magazines.length === 0 ? (
                  <p className="text-xs text-neutral-400 dark:text-neutral-500 py-2">
                    No magazines tracked yet.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {magazines.map(m => (
                      <div key={m.id} className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/50 px-3 py-2.5">
                        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {formatMagazineLabel(m)}
                        </p>
                        {m.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">{m.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Mounted & Unmounted (Rotation) Gear Section (read-only) */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Mounted Gear</h4>
                    {mountedAccessories.length > 0 && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums">
                        {mountedAccessories.length}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => { setGearModalTab("gear"); setShowGearModal(true) }}
                    className="text-[11px] text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 underline cursor-pointer"
                  >
                    Manage
                  </button>
                </div>

                {mountedAccessories.length === 0 ? (
                  <p className="text-xs text-neutral-400 dark:text-neutral-500 py-2">
                    No mounted gear yet.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {mountedAccessories.map(renderReadOnlyAccessory)}
                  </div>
                )}

                {unmountedAccessories.length > 0 && (
                  <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                        Unmounted / Rotation
                      </h4>
                      <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums">
                        {unmountedAccessories.length}
                      </span>
                    </div>
                    <div className="flex flex-col gap-2">
                      {unmountedAccessories.map(renderReadOnlyAccessory)}
                    </div>
                  </div>
                )}

                {showBatteryBridge && (
                  <button
                    type="button"
                    onClick={() => {
                      setMaintenanceInitialTab("schedules")
                      setShowMaintenance(true)
                    }}
                    className="mt-1 w-full text-left text-xs px-3 py-2 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-600 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer transition-colors"
                  >
                    Uses {batteryTypes.join(", ")} battery · <span className="underline font-medium">Add battery schedule in Maintenance →</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Activity — last 12 weeks */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mb-8">
        <div className="flex items-baseline justify-between mb-2">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Activity</p>
          <p className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">{activityTotal.toLocaleString()} rds / 12 wks</p>
        </div>
        <div className="h-[140px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={weeks} margin={{ top: 8, right: 4, bottom: 0, left: -18 }} barCategoryGap="30%">
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={20} tick={{ fill: 'var(--chart-tick)', fontSize: 11 }} />
              <YAxis tickLine={false} axisLine={false} width={40} allowDecimals={false}
                tick={{ fill: 'var(--chart-tick)', fontSize: 11 }}
                tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `${v}`} />
              <Tooltip content={<ActivityTooltip />} cursor={{ fill: 'var(--chart-grid)', opacity: 0.35 }} />
              <Bar dataKey="rounds" name="Rounds" fill="var(--chart-1)" radius={[3, 3, 0, 0]} maxBarSize={30} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div id="weapon-documents" className="mb-8">
        <DocumentSection
          entityType="weapon"
          entityId={weaponId}
          title="Documents"
          linkedDocs={[
            ...linkedMountedStampDocs,
            ...(linkedTrustDoc ? [{ doc: linkedTrustDoc, badge: 'Linked Account Trust', subtitle: 'Account trust' }] : []),
          ]}
          confirmDelete={(opts) => confirmDialog({ ...opts, destructive: opts.destructive ?? true })}
          onDocumentsChanged={() => { void loadWeaponDocs(weapon, accessories) }}
          defaultCategory={weapon.isNfa ? 'tax_stamp' : 'receipt'}
        />
      </div>

      {/* History — shots and maintenance, newest first */}
      {(() => {
        const renderTimelineRow = (e: TimelineEvent) => {
          const date = new Date(e.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
          return e.kind === 'shot' ? (
            <HistoryRow key={e.id}
              date={date}
              chip={<span className="text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-neutral-800 text-white">SHOT</span>}
              title={e.ammoName}
              subtitle={e.sessionNote ?? undefined}
              right={`${e.rounds.toLocaleString()} rds`}
            />
          ) : e.kind === 'maintenance' ? (
            <HistoryRow key={e.id}
              date={date}
              chip={<span className="text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-blue-600 text-white">{formatMaintenanceChip(e.title)}</span>}
              title={`@ ${e.roundCount.toLocaleString()} rds`}
              subtitle={e.note ?? undefined}
              right=""
            />
          ) : (
            <HistoryRow key={e.id}
              date={date}
              chip={<span className="text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">ADDED</span>}
              title="Added to armory"
              subtitle={e.initialRounds > 0 ? `Starting at ${e.initialRounds.toLocaleString()} prior rds` : undefined}
              right=""
            />
          )
        }
        const firstFive = timeline.slice(0, 5)
        const extraRows = timeline.slice(5)
        return (
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                History{timeline.length > 0 ? ` · ${timeline.length}` : ''}
              </h3>
              {extraRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllHistory(v => !v)}
                  aria-expanded={showAllHistory}
                  className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer transition-colors"
                >
                  <span>{showAllHistory ? 'Show less' : `Show all (${timeline.length})`}</span>
                  <span className={`acc-chev${showAllHistory ? ' open' : ''}`} aria-hidden="true">▾</span>
                </button>
              )}
            </div>
            {timeline.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-8 text-center">
                <p className="text-neutral-400 dark:text-neutral-500 text-sm">No history yet — shots and maintenance will appear here.</p>
              </div>
            ) : (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm">
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {firstFive.map(renderTimelineRow)}
                </div>
                {extraRows.length > 0 && (
                  <>
                    <div className={`acc-panel${showAllHistory ? ' open' : ''}`}>
                      <div className="acc-panel-inner">
                        <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border-t border-neutral-100 dark:border-neutral-800">
                          {extraRows.map(renderTimelineRow)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAllHistory(v => !v)}
                      aria-expanded={showAllHistory}
                      className="w-full py-2.5 px-4 border-t border-neutral-100 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 hover:bg-neutral-100/80 dark:hover:bg-neutral-800 text-xs font-medium text-neutral-600 dark:text-neutral-300 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <span>{showAllHistory ? 'Show less' : `Show ${extraRows.length} more`}</span>
                      <span className={`acc-chev${showAllHistory ? ' open' : ''}`} aria-hidden="true">▾</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )
      })()}

      {editing && (
        <WeaponFormModal
          weapon={weapon}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false)
            onRefresh()
            await load()
          }}
          onDelete={() => {
            setEditing(false)
            setShowDeleteConfirm(true)
          }}
        />
      )}
      {showMaintenance && (
        <MaintenanceModal
          weapon={weapon}
          totalRounds={total}
          maintenance={maintenance}
          initialTab={maintenanceInitialTab}
          onClose={() => { setShowMaintenance(false); setMaintenanceInitialTab(undefined) }}
          onSaved={async () => {
            const res = await apiFetch(`/weapons/${weaponId}/maintenance`)
            if (res.ok) setMaintenance(await res.json())
            onRefresh()
            const wRes = await apiFetch(`/weapons/${weaponId}`)
            if (wRes.ok) setWeapon(await wRes.json())
          }}
        />
      )}

      {stampViewerDoc && (
        <DocumentViewerModal
          doc={stampViewerDoc}
          onClose={() => setStampViewerDoc(null)}
          onChanged={(updated) => {
            setWeaponDocs(prev => prev.map(d => d.id === updated.id ? updated : d))
            setLinkedMountedStampDocs(prev => prev.map(x => x.doc.id === updated.id ? { ...x, doc: updated } : x))
            setLinkedTrustDoc(prev => prev?.id === updated.id ? updated : prev)
            setStampViewerDoc(updated)
          }}
          onDeleted={(id) => {
            setWeaponDocs(prev => prev.filter(d => d.id !== id))
            setLinkedMountedStampDocs(prev => prev.filter(x => x.doc.id !== id))
            setLinkedTrustDoc(prev => prev?.id === id ? null : prev)
            setStampViewerDoc(null)
          }}
          canEdit={stampViewerDoc.entityType === 'weapon' && stampViewerDoc.entityId === weaponId}
          confirmDelete={(opts) => confirmDialog({ ...opts, destructive: opts.destructive ?? true })}
        />
      )}
      {showGearModal && (
        <GearModal
          weapon={weapon}
          weapons={weapons}
          magazines={magazines}
          accessories={accessories}
          unassignedAccessories={unassignedAccessories}
          initialTab={gearModalTab}
          onClose={() => { setShowGearModal(false); setGearModalTab(undefined) }}
          onSaved={async () => {
            await loadGear()
            onRefresh()
          }}
        />
      )}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 anim-backdrop"
          onClick={() => setShowDeleteConfirm(false)}>
          <div className="bg-white dark:bg-neutral-900 rounded-xl shadow-xl max-w-sm w-full p-6 anim-dialog"
            onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-semibold">Delete {weapon.name}?</h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2">
              This permanently deletes the weapon and its history. This can't be undone.
            </p>
            <div className="flex gap-3 mt-4">
              <button type="button" onClick={() => setShowDeleteConfirm(false)}
                className="flex-1 px-4 py-2 border rounded-lg text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer">Cancel</button>
              <button type="button" onClick={deleteWeapon}
                className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg text-sm hover:bg-red-700 cursor-pointer">Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Home widgets ────────────────────────────────────────────────────────
// Live range-day card (tap = resume), per-pack staged cards with a blue
// Start CTA (tap body = review), and the last completed day. Transient
// action cards render only when they exist — no empty-state widget.

function LiveRangeCard({ session, onResume }: { session: RangeDaySession; onResume: () => void }) {
  const rounds = (session.strings ?? []).reduce((s, x) => s + x.rounds, 0)
  const guns = (session.weapons ?? []).map(w => w.name)
  return (
    <div className="rounded-2xl border border-[var(--danger)]/50 bg-[var(--card)] overflow-hidden flex flex-col justify-between h-full">
      <div className="p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.04em]">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--danger)] opacity-60" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--danger)]" />
            </span>
            LIVE SESSION
          </span>
          {session.startedAt && (
            <span className="font-mono text-lg font-bold tabular-nums text-[var(--fg)]">
              <TabElapsed start={session.startedAt} />
            </span>
          )}
        </div>
        <p className="text-[17px] font-bold tracking-tight text-[var(--fg)] mt-2.5 truncate">
          {session.note || (guns.length > 0 ? guns.slice(0, 2).join(' + ') : 'Active range day')}
        </p>
        <p className="font-mono text-[11px] text-[var(--muted)] tabular-nums mt-1">
          {rounds.toLocaleString()} RDS FIRED{guns.length > 0 ? ` · ${guns.slice(0, 2).join(', ')}${guns.length > 2 ? ` +${guns.length - 2}` : ''}` : ''}
        </p>
      </div>
      <div className="border-t border-dashed border-[var(--border)] bg-[var(--well)]/60 px-4 py-2.5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onResume}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger)] text-white px-3.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.04em] cursor-pointer hover:opacity-90 active:scale-[0.98] transition"
        >
          ▶ Resume Session
        </button>
        <span className="recon-micro">IN PROGRESS</span>
      </div>
    </div>
  )
}

function StagedHomeCard({ pack, ammoTypes, hasActive, onStart, onReview }: {
  pack: { id: number; rangeId?: number | null; note: string | null }
  ammoTypes: AmmoType[]
  hasActive: boolean
  onStart: (id: number) => void
  onReview: (id: number) => void
}) {
  const [detail, setDetail] = useState<any>(null)
  const [checklistOpen, setChecklistOpen] = useState(false)
  const [savedRanges, setSavedRanges] = useState<SavedRange[]>([])
  const [scanOpen, setScanOpen] = useState(false)
  useEffect(() => {
    let cancelled = false
    apiFetch(`/ammo/range-days/${pack.id}`).then(r => r.ok ? r.json() : null).then(d => { if (!cancelled) setDetail(d) }).catch(() => {})
    listRanges().then(rngs => { if (!cancelled) setSavedRanges(rngs) }).catch(() => {})
    return () => { cancelled = true }
  }, [pack.id])

  const rangeId = detail?.rangeId ?? pack.rangeId ?? null
  const matchedRange = useMemo(
    () => (rangeId != null ? savedRanges.find(r => r.id === rangeId) ?? null : null),
    [savedRanges, rangeId],
  )
  const canScanPass = Boolean(
    matchedRange?.hasMembership && (effectiveBarcodeValue(matchedRange) || matchedRange.cardPhotoDocumentId),
  )

  useEffect(() => {
    if (!matchedRange?.cardPhotoDocumentId) return
    void fetchAllDocuments().then((docs) => {
      const cardDoc = docs.find((d) => d.id === matchedRange.cardPhotoDocumentId)
      if (cardDoc) void precacheRangeDocuments([cardDoc])
    }).catch(() => {})
  }, [matchedRange?.cardPhotoDocumentId])

  const guns: { id?: number; name: string; caliber?: string }[] = (detail?.weapons ?? []).map((w: any) => ({
    id: w.id,
    name: w.name ?? `Gun #${w.id}`,
    caliber: w.caliber ?? '',
  }))
  const visibleGuns = guns.slice(0, 3)
  const extraGunCount = Math.max(0, guns.length - visibleGuns.length)
  const total = ((detail?.bag ?? []) as any[]).reduce((s, b) => s + (b.inBag ?? b.taken ?? b.quantity ?? 0), 0)
  const progress = detail ? computePackingProgress({ weapons: detail.weapons ?? [], bag: detail.bag ?? [], rangeGear: detail.rangeGear ?? null }) : null
  const allPacked = progress != null && progress.total > 0 && progress.packed === progress.total
  const pct = progress != null && progress.total > 0 ? Math.round((progress.packed / progress.total) * 100) : 0

  return (
    <>
      <div className="rounded-2xl bg-[var(--card)] text-[var(--fg)] border border-[var(--border)] overflow-hidden flex flex-col justify-between h-full">
        {progress != null && progress.total > 0 && (
          <div className="h-[3px] bg-[var(--well)] w-full">
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-300 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        <div className="p-4 pb-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.04em]">
              <span className="h-1.5 w-1.5 rounded-full bg-current shrink-0" />
              {allPacked ? 'READY // PACKED' : 'STAGED PACK'}
            </span>
            {progress != null && progress.total > 0 ? (
              <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0 ${allPacked ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--well)] text-[var(--muted)]'}`}>
                {progress.packed}/{progress.total} PACKED{allPacked ? ' ✓' : ''}
              </span>
            ) : (
              <span className="recon-micro shrink-0">STAGED</span>
            )}
          </div>

          <p className="text-[17px] font-bold tracking-tight text-[var(--fg)] truncate mt-2.5 mb-2">
            {pack.note || matchedRange?.name || 'Untitled pack'}
          </p>

          {matchedRange && (matchedRange.ruleTags.length > 0 || matchedRange.bookingUrl || canScanPass) && (
            <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
              {matchedRange.ruleTags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className={`font-mono text-[10px] font-medium px-2 py-0.5 rounded-full ${
                    rangeRuleTone(tag) === 'warn'
                      ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                      : rangeRuleTone(tag) === 'good'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'bg-[var(--well)] text-[var(--muted)]'
                  }`}
                >
                  {rangeRuleLabel(tag)}
                </span>
              ))}
              {matchedRange.bookingUrl && (
                <a
                  href={matchedRange.bookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--fg)] border border-[var(--border)] hover:opacity-80 transition"
                >
                  Book Lane ↗
                </a>
              )}
              {canScanPass && (
                <button
                  type="button"
                  onClick={() => setScanOpen(true)}
                  className="font-mono text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--fg)] text-[var(--bg)] hover:opacity-85 transition cursor-pointer"
                >
                  Scan Pass
                </button>
              )}
            </div>
          )}

          <div className="rounded-xl bg-[var(--well)] border border-[var(--border)] px-3 py-2.5 flex items-center justify-between gap-3">
            {detail == null ? (
              <p className="text-xs text-[var(--muted)]">Loading pack…</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5 flex-1 min-w-0">
                  {visibleGuns.length > 0 ? (
                    <>
                      {visibleGuns.map((g, i) => (
                        <span key={g.id ?? i} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--fg)] bg-[var(--card)] border border-[var(--border)] px-2 py-0.5 rounded-md max-w-full">
                          <span className="truncate">{g.name}</span>
                          {g.caliber && <span className="font-mono text-[10px] font-medium text-[var(--muted)] shrink-0">{g.caliber}</span>}
                        </span>
                      ))}
                      {extraGunCount > 0 && (
                        <span className="inline-flex items-center font-mono text-[11px] font-medium text-[var(--muted)] bg-[var(--card)] border border-[var(--border)] px-2 py-0.5 rounded-md">
                          +{extraGunCount}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-[var(--muted)]">No weapons selected</span>
                  )}
                </div>
                <span className="w-px self-stretch bg-[var(--border)] shrink-0" aria-hidden="true" />
                <div className="text-right shrink-0 pl-0.5">
                  <p className="recon-micro">ROUNDS</p>
                  <p className="font-mono text-base font-bold tabular-nums text-[var(--fg)] leading-tight mt-0.5">{total.toLocaleString()}</p>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="border-t border-dashed border-[var(--border)] bg-[var(--well)]/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onStart(pack.id)}
            disabled={hasActive}
            title={hasActive ? 'End the current range day first' : undefined}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] px-3.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.04em] cursor-pointer hover:opacity-90 active:scale-[0.98] transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ▶ Launch Session
          </button>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setChecklistOpen(true)}
              disabled={detail == null}
              className={`font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] tabular-nums transition-colors cursor-pointer disabled:opacity-40 ${
                allPacked ? 'text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--fg)]'
              }`}
            >
              {progress != null && progress.total > 0
                ? `Checklist ${progress.packed}/${progress.total}`
                : 'Checklist'}
            </button>
            <button
              type="button"
              onClick={() => onReview(pack.id)}
              className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:text-[var(--fg)] transition-colors cursor-pointer"
            >
              Edit ›
            </button>
          </div>
        </div>
      </div>

      {checklistOpen && detail && (
        <PackingChecklistModal
          sessionId={pack.id}
          title={detail.note || pack.note || 'Untitled pack'}
          weapons={detail.weapons ?? []}
          bag={detail.bag ?? []}
          ammoTypes={ammoTypes}
          rangeGear={detail.rangeGear ?? null}
          onUpdated={next => setDetail((prev: any) => prev ? { ...prev, rangeGear: next } : prev)}
          onClose={() => setChecklistOpen(false)}
        />
      )}
      <RangePassScanSheet
        range={scanOpen ? matchedRange : null}
        onClose={() => setScanOpen(false)}
      />
    </>
  )
}

function SessionsPerWeekTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  const sessions = Number(payload[0]?.value ?? 0)
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs">
      <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--subtle)] mb-1">{row?.rangeLabel ?? ''}</p>
      <div className="flex items-center gap-2 py-0.5">
        <span className="w-2 h-2 rounded-full shrink-0 bg-[var(--accent)]" />
        <span className="text-[var(--muted)]">Sessions</span>
        <span className="ml-auto pl-3 font-mono font-bold tabular-nums text-[var(--fg)]">{sessions}</span>
      </div>
    </div>
  )
}

function RangeActivityCard({ pastCount, lifetimeFired, sessionDates, lastEnded, onViewRange, footer }: {
  pastCount: number
  lifetimeFired: number
  sessionDates: string[]
  lastEnded: { id: number; note: string | null; startedAt: string | null; endedAt: string | null } | null
  onViewRange: () => void
  footer?: React.ReactNode
}) {
  const [lastDetail, setLastDetail] = useState<any>(null)
  useEffect(() => {
    if (lastEnded == null) { setLastDetail(null); return }
    let cancelled = false
    apiFetch(`/ammo/range-days/${lastEnded.id}`).then(r => r.ok ? r.json() : null).then(d => { if (!cancelled) setLastDetail(d) }).catch(() => {})
    return () => { cancelled = true }
  }, [lastEnded])
  const lastRounds = lastDetail ? ((lastDetail.strings ?? []) as { rounds: number }[]).reduce((s, x) => s + x.rounds, 0) : null
  const lastGuns: string[] = lastDetail ? (lastDetail.weapons ?? []).map((w: any) => w.name ?? `Gun #${w.id}`) : []
  const lastWhen = lastEnded?.endedAt ? new Date(lastEnded.endedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null

  // Monday-start week buckets for the last 8 weeks (oldest → newest).
  const { weekData, streak, thisWeek } = useMemo(() => {
    const day = 86400000
    const now = new Date(); now.setHours(0, 0, 0, 0)
    const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    const starts = Array.from({ length: 8 }, (_, i) => monday.getTime() - (7 - i) * 7 * day)
    const times = sessionDates.map(d => new Date(d).getTime()).filter(t => Number.isFinite(t))
    const counts = starts.map(s => times.filter(t => t >= s && t < s + 7 * day).length)
    let streak = 0
    for (let i = counts.length - 1; i >= 0; i--) {
      if (counts[i] > 0) streak++
      else if (i === counts.length - 1) continue
      else break
    }
    const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    const weekData = starts.map((s, i) => {
      const startDate = new Date(s)
      const endDate = new Date(s + 6 * day)
      return {
        label: `${startDate.getMonth() + 1}/${startDate.getDate()}`,
        rangeLabel: `${fmt(startDate)} – ${fmt(endDate)}`,
        sessions: counts[i],
      }
    })
    return { weekData, streak, thisWeek: counts[counts.length - 1] }
  }, [sessionDates])

  if (pastCount === 0 && !footer) return null
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
      {pastCount > 0 && (
        <div className="p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="recon-micro">03 / RANGE CADENCE</p>
              <p className="text-[15px] sm:text-base font-bold text-[var(--fg)] mt-1">
                <span className="font-mono tabular-nums">{pastCount}</span> session{pastCount !== 1 ? 's' : ''} ·{' '}
                <span className="font-mono tabular-nums">{lifetimeFired.toLocaleString()}</span> rds lifetime
              </p>
              <p className="font-mono text-[11px] text-[var(--muted)] mt-0.5 tabular-nums">
                {thisWeek} this week{streak > 0 ? ` · ${streak}-wk streak` : ''}
                {lastEnded ? ` · Last ${lastWhen ?? 'session'}${lastRounds != null ? ` (${lastRounds.toLocaleString()} rds)` : ''}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onViewRange}
              className="recon-micro shrink-0 hover:text-[var(--fg)] transition-colors cursor-pointer"
            >
              ALL SESSIONS ›
            </button>
          </div>
          {lastEnded && (lastGuns.length > 0 || lastEnded.note) && (
            <p className="text-xs text-[var(--muted)] mt-1.5 truncate">
              {lastGuns.slice(0, 2).join(', ')}{lastGuns.length > 2 ? ` +${lastGuns.length - 2} more` : ''}{lastEnded.note ? `${lastGuns.length > 0 ? ' · ' : ''}“${lastEnded.note}”` : ''}
            </p>
          )}
          <div className="mt-4">
            <div className="h-[116px] w-full" role="img" aria-label="Sessions per week, last 8 weeks">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weekData} margin={{ top: 6, right: 4, bottom: 0, left: -26 }} barCategoryGap="28%">
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--chart-tick)', fontSize: 10.5 }} />
                  <YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} tick={{ fill: 'var(--chart-tick)', fontSize: 10.5 }} />
                  <Tooltip content={<SessionsPerWeekTooltip />} cursor={{ fill: 'var(--well)', opacity: 0.7 }} />
                  <Bar dataKey="sessions" name="Sessions" fill="var(--accent)" radius={[4, 4, 2, 2]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
      {footer}
    </div>
  )
}

function LastBackupCell({ onOpen }: { onOpen: () => void }) {
  const [record, setRecord] = useState<BackupRecord | null>(getLastBackup)
  useEffect(() => {
    const refresh = () => setRecord(getLastBackup())
    window.addEventListener(BACKUP_EVENT, refresh)
    return () => window.removeEventListener(BACKUP_EVENT, refresh)
  }, [])
  const stale = record ? (Date.now() - new Date(record.at).getTime()) > 30 * 86400000 : false
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-left p-3.5 hover:bg-[var(--well)]/60 transition-colors cursor-pointer min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="recon-micro">LAST BACKUP</span>
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${record == null || stale ? 'bg-[var(--warn)]' : 'bg-[var(--accent)]'}`} />
      </div>
      <p className="text-[13px] font-semibold text-[var(--fg)] truncate mt-1">
        {record == null
          ? 'Never backed up'
          : new Date(record.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
      </p>
      <p className="font-mono text-[10.5px] text-[var(--muted)] truncate mt-0.5">
        {record == null ? 'Back up now ›' : record.kind === 'export' ? 'Exported · Verified' : 'Restored · Verified'}
      </p>
    </button>
  )
}

function InventoryDashboard({ inventory, ammoTypes, weapons, totals, maintenance, activeSession, stagedPacks, lastEnded, pastCount, sessionDates, onResume, onStartPack, onReviewPacks, onViewRange, onViewBackup, onCaliberClick, onWeaponClick, onViewAmmo, onViewWeapons }: {
  inventory: InventoryItem[]; ammoTypes: AmmoType[]; weapons: Weapon[]; totals: Record<number, number>; maintenance: WeaponMaintenanceSummary
  activeSession: RangeDaySession | null
  stagedPacks: { id: number; note: string | null }[]
  lastEnded: { id: number; note: string | null; startedAt: string | null; endedAt: string | null } | null
  pastCount: number
  sessionDates: string[]
  onResume: () => void
  onStartPack: (id: number) => void
  onReviewPacks: (id: number) => void
  onViewRange: () => void
  onViewBackup: () => void
  onCaliberClick: (group: CaliberGroup) => void
  onWeaponClick: (weaponId: number) => void
  onViewAmmo: () => void; onViewWeapons: () => void
}) {
  const totalRounds = useMemo(() => inventory.reduce((s, i) => s + i.balance, 0), [inventory])
  const caliberCount = useMemo(() => new Set(inventory.map(i => i.caliber).filter(Boolean)).size, [inventory])
  const lifetimeFired = useMemo(() => Object.values(totals).reduce((s, n) => s + n, 0), [totals])
  const topWeapon = useMemo(() => {
    if (weapons.length === 0) return null
    return [...weapons].sort((a, b) => (totals[b.id] ?? 0) - (totals[a.id] ?? 0))[0]
  }, [weapons, totals])
  const topCaliber = useMemo<CaliberGroup | null>(() => {
    const map = new Map<string, InventoryItem[]>()
    for (const item of inventory) {
      const arr = map.get(item.caliber) ?? []
      arr.push(item)
      map.set(item.caliber, arr)
    }
    let best: CaliberGroup | null = null
    for (const [caliber, items] of map) {
      const g = { caliber, items, totalBalance: items.reduce((sum, i) => sum + i.balance, 0) }
      if (!best || g.totalBalance > best.totalBalance) best = g
    }
    return best
  }, [inventory])
  const maintenanceDue = useMemo(
    () => countWeaponsMaintenanceDue(weapons, totals, maintenance),
    [weapons, totals, maintenance],
  )

  const hasHeroSession = activeSession != null || stagedPacks.length > 0

  const kpiCard = (
    <div className={`rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden ${hasHeroSession ? 'flex flex-col divide-y divide-[var(--border)] h-full' : 'grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)]'}`}>
      <button
        type="button"
        onClick={onViewAmmo}
        className="flex-1 flex items-center justify-between gap-3 px-4 py-4 text-left hover:bg-[var(--well)]/60 transition-colors cursor-pointer"
      >
        <div>
          <p className="recon-micro">01 / ROUNDS STORED</p>
          <p className="font-mono text-2xl sm:text-[26px] font-bold tabular-nums text-[var(--fg)] leading-tight mt-1">
            {totalRounds.toLocaleString()}
          </p>
        </div>
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.04em] px-2.5 py-1 rounded-full bg-[var(--well)] text-[var(--muted)] shrink-0 tabular-nums">
          {caliberCount} CAL
        </span>
      </button>
      <button
        type="button"
        onClick={onViewWeapons}
        className="flex-1 flex items-center justify-between gap-3 px-4 py-4 text-left hover:bg-[var(--well)]/60 transition-colors cursor-pointer"
      >
        <div>
          <p className="recon-micro">02 / FIREARMS</p>
          <p className="font-mono text-2xl sm:text-[26px] font-bold tabular-nums text-[var(--fg)] leading-tight mt-1">
            {String(weapons.length).padStart(2, '0')}
          </p>
        </div>
        {maintenanceDue > 0 ? (
          <span
            title={`${maintenanceDue} maintenance due`}
            aria-label={`${maintenanceDue} maintenance due`}
            className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] whitespace-nowrap text-[var(--danger)] bg-[var(--danger-soft)] rounded-full px-2.5 py-1 shrink-0 tabular-nums"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-current" />
            {maintenanceDue} DUE
          </span>
        ) : (
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.04em] px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
            CLEAN
          </span>
        )}
      </button>
    </div>
  )

  const footerStrip = (
    <div className={`grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] ${pastCount > 0 ? 'border-t border-[var(--border)]' : ''}`}>
      {topWeapon ? (
        <button
          type="button"
          onClick={() => onWeaponClick(topWeapon.id)}
          className="w-full text-left p-3.5 hover:bg-[var(--well)]/60 transition-colors cursor-pointer min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="recon-micro">TOP WEAPON</span>
            <span className="text-[var(--subtle)] text-xs">›</span>
          </div>
          <p className="text-[13px] font-semibold text-[var(--fg)] truncate mt-1">{topWeapon.name}</p>
          <p className="font-mono text-[10.5px] text-[var(--muted)] mt-0.5 tabular-nums">
            {(totals[topWeapon.id] ?? 0).toLocaleString()} rds fired
          </p>
        </button>
      ) : (
        <button
          type="button"
          onClick={onViewWeapons}
          className="w-full text-left p-3.5 hover:bg-[var(--well)]/60 transition-colors cursor-pointer min-w-0"
        >
          <span className="recon-micro">TOP WEAPON</span>
          <p className="text-[13px] font-semibold text-[var(--muted)] mt-1">None yet</p>
          <p className="font-mono text-[10.5px] text-[var(--subtle)] mt-0.5">Add firearm ›</p>
        </button>
      )}

      {topCaliber ? (
        <button
          type="button"
          onClick={() => onCaliberClick(topCaliber)}
          className="w-full text-left p-3.5 hover:bg-[var(--well)]/60 transition-colors cursor-pointer min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="recon-micro">TOP CALIBER</span>
            <span className="text-[var(--subtle)] text-xs">›</span>
          </div>
          <p className="text-[13px] font-semibold text-[var(--fg)] truncate mt-1">{topCaliber.caliber}</p>
          <p className="font-mono text-[10.5px] text-[var(--muted)] mt-0.5 tabular-nums">
            {topCaliber.totalBalance.toLocaleString()} rds stored
          </p>
        </button>
      ) : (
        <button
          type="button"
          onClick={onViewAmmo}
          className="w-full text-left p-3.5 hover:bg-[var(--well)]/60 transition-colors cursor-pointer min-w-0"
        >
          <span className="recon-micro">TOP CALIBER</span>
          <p className="text-[13px] font-semibold text-[var(--muted)] mt-1">None yet</p>
          <p className="font-mono text-[10.5px] text-[var(--subtle)] mt-0.5">Add ammo ›</p>
        </button>
      )}

      <LastBackupCell onOpen={onViewBackup} />
    </div>
  )

  return (
    <div className="anim-stagger-children space-y-3">
      {hasHeroSession ? (
        <div className="grid grid-cols-1 md:grid-cols-[1.35fr_1fr] gap-3 items-stretch">
          <div className="flex flex-col gap-3">
            {activeSession && (
              <LiveRangeCard session={activeSession} onResume={onResume} />
            )}
            {stagedPacks.map(p => (
              <StagedHomeCard key={p.id} pack={p} ammoTypes={ammoTypes} hasActive={activeSession != null} onStart={onStartPack} onReview={onReviewPacks} />
            ))}
          </div>
          {kpiCard}
        </div>
      ) : (
        kpiCard
      )}

      <RangeActivityCard
        pastCount={pastCount}
        lifetimeFired={lifetimeFired}
        sessionDates={sessionDates}
        lastEnded={lastEnded}
        onViewRange={onViewRange}
        footer={footerStrip}
      />
    </div>
  )
}

function formatSessionDuration(started: Date | null, ended: Date | null): string {
  if (!started) return 'Not started'
  if (!ended) return 'In progress'
  const mins = Math.max(0, Math.round((ended.getTime() - started.getTime()) / 60000))
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

function RangeDayDetailView({ sessionId, onBack, onRangeChanged }: { sessionId: number; onBack: () => void; onRangeChanged?: (rangeId: number | null) => void }) {
  const confirmDialog = useConfirm()
  const [detail, setDetail] = useState<any>(null)
  const [txs, setTxs] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [ammoTypes, setAmmoTypes] = useState<AmmoType[]>([])
  const [savedRanges, setSavedRanges] = useState<SavedRange[]>([])
  const [savingRange, setSavingRange] = useState(false)
  const [gearExpanded, setGearExpanded] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    Promise.all([
      apiFetch(`/ammo/range-days/${sessionId}`).then(r => r.ok ? r.json() : null),
      apiFetch(`/ammo/range-days/${sessionId}/transactions`).then(r => r.ok ? r.json() : []),
      apiFetch('/ammo/types').then(r => r.ok ? r.json() : []),
      listRanges().catch(() => [] as SavedRange[]),
    ]).then(([d, t, a, rngs]) => {
      if (cancelled) return
      setDetail(d)
      setTxs(Array.isArray(t) ? t : [])
      setAmmoTypes(Array.isArray(a) ? a : [])
      setSavedRanges(Array.isArray(rngs) ? rngs : [])
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [sessionId])

  const handleTagRange = async (nextRangeId: number | null) => {
    setSavingRange(true)
    try {
      const res = await apiFetch(`/ammo/range-days/${sessionId}/range`, {
        method: 'PATCH',
        body: JSON.stringify({ rangeId: nextRangeId }),
      })
      if (res.ok) {
        const updated = await res.json()
        const resolved = updated.rangeId ?? null
        setDetail((prev: any) => prev ? { ...prev, rangeId: resolved } : prev)
        onRangeChanged?.(resolved)
      }
    } finally {
      setSavingRange(false)
    }
  }

  const typeById = useMemo(() => new Map(ammoTypes.map(t => [t.id, t])), [ammoTypes])

  if (loading) return (
    <div className="space-y-4" aria-label="Loading session">
      <div className="flex items-center gap-3 mb-2">
        <button
          type="button"
          onClick={onBack}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors"
        >
          ← Range Days
        </button>
      </div>
      <div className="h-32 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
      <div className="h-44 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
    </div>
  )

  if (!detail) return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <button
          type="button"
          onClick={onBack}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors"
        >
          ← Range Days
        </button>
      </div>
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 text-sm text-neutral-500 dark:text-neutral-400">
        Session not found.
      </div>
    </div>
  )

  const started = detail.startedAt ? new Date(detail.startedAt) : null
  const ended = detail.endedAt ? new Date(detail.endedAt) : null
  const duration = formatSessionDuration(started, ended)
  const isActive = detail.startedAt != null && detail.endedAt == null
  const strings: any[] = detail.strings ?? []
  const totalFired = strings.reduce((s: number, x: any) => s + (x.rounds ?? 0), 0)
  const byWeapon = new Map<number, number>()
  const byAmmo = new Map<number, number>()
  for (const s of strings) {
    byWeapon.set(s.weaponId, (byWeapon.get(s.weaponId) ?? 0) + s.rounds)
    byAmmo.set(s.ammoTypeId, (byAmmo.get(s.ammoTypeId) ?? 0) + s.rounds)
  }
  const weaponBreakdown = [...byWeapon.entries()].sort((a, b) => b[1] - a[1])
  const ammoBreakdown = [...byAmmo.entries()].sort((a, b) => b[1] - a[1])
  const sessionCostCents = txs.filter((t: any) => t.rangeDaySessionId === sessionId && t.price != null).reduce((s: number, t: any) => s + t.price, 0)
  const estimatedAmmoCostCents: number | null = detail.estimatedAmmoCostCents ?? null
  const pricedRounds: number = Number(detail.pricedRounds ?? 0)
  const ammoCostByType: Record<number, { rounds: number; costCents: number | null; avgCentsPerRound: number | null }> = detail.ammoCostByType ?? {}
  const acquired = txs.filter((t: any) => t.type === 'acquisition' && t.rangeDaySessionId === sessionId)
  const bag: any[] = detail.bag ?? []

  const rangeGear: RangeDayGearPlan | null = detail.rangeGear ?? null
  const gearMags = (rangeGear?.magazines ?? []).filter(m => m.quantity > 0)
  const gearAccessories = rangeGear?.accessories ?? []
  const gearEssentials = rangeGear?.essentials ?? []
  const gearCount = gearMags.length + gearAccessories.length + gearEssentials.length
  const weaponById = new Map<number, any>((detail.weapons ?? []).map((w: any) => [w.id, w]))

  const hasNote = Boolean(detail.note && String(detail.note).trim())
  const headline = hasNote
    ? String(detail.note).trim()
    : started
      ? started.toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })
      : 'Staged pack'
  const dateSubtitle = started
    ? `${started.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${duration}`
    : 'Clock starts on Start range day'

  return (
    <div key={`session-loaded-${sessionId}`} className="anim-stagger-children">
      {/* Back */}
      <div className="flex items-center gap-3 mb-6">
        <button
          type="button"
          onClick={onBack}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer transition-colors"
        >
          ← Range Days
        </button>
      </div>

      {/* Overview card */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-6 shadow-sm mb-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100 break-words">{headline}</h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 tabular-nums">{dateSubtitle}</p>
            {savedRanges.length > 0 && (
              <div className="mt-2.5 flex items-center gap-2">
                <label className={`inline-flex items-center gap-1.5 text-xs rounded-full border pl-2.5 pr-1 py-0.5 transition-colors ${
                  detail.rangeId != null
                    ? 'border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                    : 'border-dashed border-neutral-300 dark:border-neutral-600 bg-neutral-50 dark:bg-neutral-800/60 text-neutral-600 dark:text-neutral-300'
                }`}>
                  <span aria-hidden="true">📍</span>
                  <select
                    aria-label="Tag range for this trip"
                    disabled={savingRange}
                    value={detail.rangeId ?? ''}
                    onChange={(e) => void handleTagRange(e.target.value ? Number(e.target.value) : null)}
                    className="bg-transparent text-xs font-medium focus:outline-none cursor-pointer pr-6 py-0.5 max-w-[220px] truncate"
                  >
                    <option value="">{detail.rangeId != null ? 'No range (untag)' : '+ Tag range'}</option>
                    {savedRanges.map(r => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </label>
                {savingRange && <span className="text-[11px] text-neutral-400">Saving…</span>}
              </div>
            )}
          </div>
          <span className={`text-xs px-2.5 py-1 rounded-full font-medium shrink-0 ${
            isActive
              ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
              : started
                ? 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                : 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
          }`}>
            {isActive ? 'Active' : started ? 'Completed' : 'Staged'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
          <div className="rounded-lg bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3.5 py-3">
            <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">Rounds fired</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-neutral-900 dark:text-neutral-100">{totalFired.toLocaleString()}</p>
          </div>
          <div className="rounded-lg bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3.5 py-3">
            <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">Weapons</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-neutral-900 dark:text-neutral-100">{detail.weapons?.length ?? 0}</p>
          </div>
          <div className="rounded-lg bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3.5 py-3">
            <div className="flex items-center gap-1.5">
              <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">Est. ammo cost</p>
              <span className="relative inline-flex items-center group">
                <button
                  type="button"
                  aria-label="How estimated ammo cost is calculated"
                  className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-neutral-300 dark:border-neutral-600 text-[9px] font-bold leading-none text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-200 hover:border-neutral-400 cursor-help focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
                >
                  i
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-52 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-[11px] leading-snug font-normal normal-case tracking-normal px-2.5 py-2 shadow-lg z-20"
                >
                  {estimatedAmmoCostCents != null && pricedRounds < totalFired
                    ? `Locked at your average round cost when shot (${pricedRounds.toLocaleString()} of ${totalFired.toLocaleString()} rds priced). Later purchases won't change this.`
                    : 'Locked at your average round cost when shot. Adding cheaper or free rounds later won’t change this.'}
                </span>
              </span>
            </div>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-neutral-900 dark:text-neutral-100">
              {estimatedAmmoCostCents != null ? `~$${(estimatedAmmoCostCents / 100).toFixed(2)}` : '—'}
            </p>
          </div>
          <div className="rounded-lg bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-3.5 py-3">
            <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">On-site cost</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5 text-neutral-900 dark:text-neutral-100">{sessionCostCents ? `$${(sessionCostCents / 100).toFixed(2)}` : '—'}</p>
          </div>
        </div>
      </div>

      {/* Target Photos */}
      <div className="mb-6">
        <PhotoGallery
          entityType="range_day"
          entityId={sessionId}
          variant="grid"
          groupTargets
          confirmDelete={() => confirmDialog({
            title: 'Delete target photo?',
            message: 'This target photo will be permanently removed.',
            confirmLabel: 'Delete',
            destructive: true,
          })}
        />
      </div>

      {/* Rounds breakdown */}
      {(weaponBreakdown.length > 0 || ammoBreakdown.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          {weaponBreakdown.length > 0 && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 shadow-sm">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-3">Rounds by Weapon</p>
              <div className="space-y-3">
                {weaponBreakdown.map(([wid, rds], idx) => {
                  const w = weaponById.get(wid)
                  const pct = totalFired > 0 ? Math.round((rds / totalFired) * 100) : 0
                  return (
                    <div key={wid}>
                      <div className="flex items-baseline justify-between gap-2 text-sm mb-1">
                        <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {w?.name ?? `Weapon #${wid}`}
                          {w?.caliber ? <span className="text-xs text-neutral-400 dark:text-neutral-500 font-normal"> · {w.caliber}</span> : null}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-neutral-700 dark:text-neutral-300 shrink-0">
                          {rds.toLocaleString()} rds <span className="text-neutral-400 dark:text-neutral-500 font-normal">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.max(4, pct)}%`,
                            backgroundColor: AMMO_COLORS[idx % AMMO_COLORS.length],
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {ammoBreakdown.length > 0 && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 shadow-sm">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-3">Rounds by Ammo Type</p>
              <div className="space-y-3">
                {ammoBreakdown.map(([aid, rds], idx) => {
                  const t = typeById.get(aid)
                  const pct = totalFired > 0 ? Math.round((rds / totalFired) * 100) : 0
                  const cInfo = ammoCostByType[aid]
                  return (
                    <div key={aid}>
                      <div className="flex items-baseline justify-between gap-2 text-sm mb-1">
                        <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {t?.name ?? `Type #${aid}`}
                          {t?.caliber ? <span className="text-xs text-neutral-400 dark:text-neutral-500 font-normal"> · {t.caliber}</span> : null}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-neutral-700 dark:text-neutral-300 shrink-0">
                          {rds.toLocaleString()} rds
                          {cInfo?.costCents != null ? (
                            <span className="text-neutral-500 dark:text-neutral-400 font-normal">
                              {' '}· ~${(cInfo.costCents / 100).toFixed(2)}
                              {cInfo.avgCentsPerRound != null ? ` ($${(cInfo.avgCentsPerRound / 100).toFixed(2)}/rd)` : ''}
                            </span>
                          ) : (
                            <span className="text-neutral-400 dark:text-neutral-500 font-normal"> ({pct}%)</span>
                          )}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.max(4, pct)}%`,
                            backgroundColor: AMMO_COLORS[idx % AMMO_COLORS.length],
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Gear brought (collapsible) */}
      {gearCount > 0 && (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-sm mb-6 overflow-hidden">
          <button
            type="button"
            onClick={() => setGearExpanded(prev => !prev)}
            className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Gear brought</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums font-medium">
                {gearCount} item{gearCount !== 1 ? 's' : ''}
              </span>
            </div>
            <span className="text-xs text-neutral-400 dark:text-neutral-500">{gearExpanded ? 'Hide ▴' : 'Show ▾'}</span>
          </button>
          {gearExpanded && (
            <div className="px-5 pb-5 pt-1 border-t border-neutral-100 dark:border-neutral-800 space-y-4">
              {gearMags.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold text-neutral-400 dark:text-neutral-500 uppercase tracking-wide mb-2">Magazines</p>
                  <div className="flex flex-wrap gap-2">
                    {gearMags.map(m => {
                      const w = weaponById.get(m.weaponId)
                      return (
                        <span
                          key={`${m.weaponId}-${m.magazineId}`}
                          className={`text-xs px-2.5 py-1 rounded-lg border ${
                            m.packed
                              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                              : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                          }`}
                        >
                          {m.packed ? '✓ ' : ''}{w?.name ? `${w.name}: ` : ''}{m.label} × {m.quantity}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}
              {gearAccessories.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold text-neutral-400 dark:text-neutral-500 uppercase tracking-wide mb-2">Accessories</p>
                  <div className="flex flex-wrap gap-2">
                    {gearAccessories.map(a => {
                      const w = a.weaponId != null ? weaponById.get(a.weaponId) : null
                      const checked = a.mounted || a.packed
                      return (
                        <span
                          key={a.accessoryId}
                          className={`text-xs px-2.5 py-1 rounded-lg border ${
                            checked
                              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                              : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                          }`}
                        >
                          {checked ? '✓ ' : ''}{a.name}{w?.name ? ` (${w.name})` : ''}{a.mounted ? ' · mounted' : ''}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}
              {gearEssentials.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold text-neutral-400 dark:text-neutral-500 uppercase tracking-wide mb-2">Essentials</p>
                  <div className="flex flex-wrap gap-2">
                    {gearEssentials.map(e => (
                      <span
                        key={e.id}
                        className={`text-xs px-2.5 py-1 rounded-lg border ${
                          e.packed
                            ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                            : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                        }`}
                      >
                        {e.packed ? '✓ ' : ''}{e.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Acquired on-site */}
      {acquired.length > 0 && (
        <div className="mb-6">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Acquired on-site</p>
          <div className="space-y-1.5">
            {acquired.map((tx: any) => {
              const entry = tx.entries?.find((e: any) => !e.isBalancing)
              const t = entry ? typeById.get(entry.ammoTypeId) : null
              const qty = entry ? Math.abs(entry.quantity) : 0
              const perRd = qty > 0 && tx.price != null ? (tx.price / qty / 100) : null
              return (
                <div key={tx.id} className="flex justify-between items-center text-sm border border-green-100 bg-green-50 dark:border-green-900/60 dark:bg-green-950/30 rounded-xl px-4 py-2.5">
                  <span className="text-neutral-900 dark:text-neutral-100">{t?.name ?? `Type #${entry?.ammoTypeId}`} <span className="font-medium text-green-700 dark:text-green-400">+{qty.toLocaleString()} rds</span></span>
                  <span className="tabular-nums font-medium text-neutral-900 dark:text-neutral-100">{tx.price != null ? `$${(tx.price / 100).toFixed(2)}` : '—'}{perRd != null ? <span className="text-neutral-500 dark:text-neutral-400 font-normal"> (${perRd.toFixed(2)}/rd)</span> : null}</span>
                </div>
              )
            })}
          </div>
          <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-2">Price shown is total paid for that acquisition; per-round is price ÷ quantity. Avg $/round in Inventory is lifetime avg across all acquisitions where price was tracked.</p>
        </div>
      )}

      {/* Strings */}
      <div className="mb-6">
        <div className="flex items-baseline justify-between mb-2">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Strings</p>
          {strings.length > 0 && (
            <span className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">{strings.length} string{strings.length !== 1 ? 's' : ''}</span>
          )}
        </div>
        {strings.length === 0 ? (
          <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-6 text-center">
            <p className="text-sm text-neutral-400 dark:text-neutral-500">No shots recorded.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm divide-y divide-neutral-100 dark:divide-neutral-800">
            {strings.map((s: any) => {
              const w = weaponById.get(s.weaponId)
              const t = typeById.get(s.ammoTypeId)
              return (
                <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                      {w?.name ?? `W#${s.weaponId}`} <span className="text-neutral-400 dark:text-neutral-500 font-normal">· {t?.name ?? `A#${s.ammoTypeId}`}</span>
                    </p>
                    {s.note && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 italic">“{s.note}”</p>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{s.rounds.toLocaleString()} rds</span>
                    <span className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">{new Date(s.occurredAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Bag / Returned to storage */}
      {bag.length > 0 && (
        <div className="mb-6">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">{detail.endedAt ? 'Returned to storage' : 'Bag at end'}</p>
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm divide-y divide-neutral-100 dark:divide-neutral-800">
            {bag.map((b: any) => {
              const t = typeById.get(b.ammoTypeId)
              const fired = strings.filter((s: any) => s.ammoTypeId === b.ammoTypeId).reduce((acc: number, s: any) => acc + (s.rounds ?? 0), 0)
              const isEnded = !!detail.endedAt
              if (isEnded) {
                const returned = Math.max(0, b.taken + b.acquired - fired)
                return (
                  <div key={b.ammoTypeId} className="flex flex-wrap justify-between gap-2 text-sm px-4 py-3">
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">{t?.name ?? `Type #${b.ammoTypeId}`}</span>
                    <span className="tabular-nums text-neutral-500 dark:text-neutral-400">{returned.toLocaleString()} returned{fired > 0 ? `, ${fired.toLocaleString()} fired` : ''} (took {b.taken.toLocaleString()}{b.acquired > 0 ? ` +${b.acquired.toLocaleString()} on-site` : ''})</span>
                  </div>
                )
              }
              return (
                <div key={b.ammoTypeId} className="flex flex-wrap justify-between gap-2 text-sm px-4 py-3">
                  <span className="font-medium text-neutral-900 dark:text-neutral-100">{t?.name ?? `Type #${b.ammoTypeId}`}</span>
                  <span className="tabular-nums text-neutral-500 dark:text-neutral-400">{b.inBag.toLocaleString()} in bag (took {b.taken.toLocaleString()}{b.acquired > 0 ? ` +${b.acquired.toLocaleString()} on-site` : ''}{fired > 0 ? `, ${fired.toLocaleString()} fired` : ''})</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function PackingChecklistModal({
  sessionId,
  title,
  weapons,
  bag,
  ammoTypes,
  rangeGear,
  onUpdated,
  onClose,
}: {
  sessionId: number
  title: string
  weapons: Weapon[]
  bag: BagItem[]
  ammoTypes: AmmoType[]
  rangeGear: RangeDayGearPlan | null
  onUpdated: (next: RangeDayGearPlan) => void
  onClose: () => void
}) {
  const [gear, setGear] = useState<RangeDayGearPlan>(() => ({
    magazines: rangeGear?.magazines ?? [],
    accessories: rangeGear?.accessories ?? [],
    essentials: rangeGear?.essentials ?? [],
    packedWeaponIds: rangeGear?.packedWeaponIds ?? [],
    packedAmmoIds: rangeGear?.packedAmmoIds ?? [],
  }))
  const [saveError, setSaveError] = useState('')

  const persistGear = async (next: RangeDayGearPlan) => {
    const prev = gear
    setGear(next)
    setSaveError('')
    onUpdated(next)
    try {
      const res = await apiFetch(`/ammo/range-days/${sessionId}/gear`, {
        method: 'PATCH',
        body: JSON.stringify({ rangeGear: next }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        setGear(prev)
        onUpdated(prev)
        setSaveError(d.error || 'Could not save checklist update')
      }
    } catch {
      setGear(prev)
      onUpdated(prev)
      setSaveError('Network error saving checklist')
    }
  }

  const toggleWeaponPacked = (weaponId: number) => {
    const cur = gear.packedWeaponIds ?? []
    const nextIds = cur.includes(weaponId) ? cur.filter(id => id !== weaponId) : [...cur, weaponId]
    void persistGear({ ...gear, packedWeaponIds: nextIds })
  }

  const toggleAmmoPacked = (ammoTypeId: number) => {
    const cur = gear.packedAmmoIds ?? []
    const nextIds = cur.includes(ammoTypeId) ? cur.filter(id => id !== ammoTypeId) : [...cur, ammoTypeId]
    void persistGear({ ...gear, packedAmmoIds: nextIds })
  }

  const toggleMagPacked = (magazineId: number) => {
    const nextMags = gear.magazines.map(m => m.magazineId === magazineId ? { ...m, packed: !m.packed } : m)
    void persistGear({ ...gear, magazines: nextMags })
  }

  const toggleAccPacked = (accessoryId: number) => {
    const nextAccs = gear.accessories.map(a => a.accessoryId === accessoryId ? { ...a, packed: !a.packed } : a)
    void persistGear({ ...gear, accessories: nextAccs })
  }

  const toggleEssentialPacked = (id: string) => {
    const nextEss = gear.essentials.map(e => e.id === id ? { ...e, packed: !e.packed } : e)
    void persistGear({ ...gear, essentials: nextEss })
  }

  const typeById = new Map(ammoTypes.map(t => [t.id, t]))
  const weaponById = new Map(weapons.map(w => [w.id, w]))
  const packedWeaponSet = new Set(gear.packedWeaponIds ?? [])
  const packedAmmoSet = new Set(gear.packedAmmoIds ?? [])
  const magsToPack = gear.magazines.filter(m => m.quantity > 0)
  const rotationGear = gear.accessories.filter(a => !a.mounted)
  const mountedByWeapon = new Map<number, string[]>()
  for (const a of gear.accessories.filter(x => x.mounted && x.weaponId != null)) {
    const list = mountedByWeapon.get(a.weaponId!) ?? []
    list.push(a.name)
    mountedByWeapon.set(a.weaponId!, list)
  }

  const { packed, total } = computePackingProgress({ weapons, bag, rangeGear: gear })
  const pct = total > 0 ? Math.round((packed / total) * 100) : 0

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 pt-[max(0.75rem,env(safe-area-inset-top))] px-0 pb-0 sm:p-4 anim-backdrop" onClick={onClose}>
      <div
        className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 max-w-lg w-full max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100 truncate">Packing Checklist</h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">{title}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 text-xl leading-none cursor-pointer"
              aria-label="Close"
            >
              ×
            </button>
          </div>

          {/* Progress Bar */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-medium text-neutral-600 dark:text-neutral-300">
                {packed} of {total} packed
              </span>
              <span className={`tabular-nums font-semibold ${total > 0 && packed === total ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-500 dark:text-neutral-400'}`}>
                {pct}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-200 ${total > 0 && packed === total ? 'bg-emerald-500' : 'bg-blue-600'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {saveError && <p className="text-xs text-red-500">{saveError}</p>}

          {total === 0 ? (
            <p className="text-sm text-neutral-400 dark:text-neutral-500 py-4 text-center">
              Nothing in this pack yet — edit the pack list to add weapons, ammo, or gear.
            </p>
          ) : (
            <div className="space-y-4">
              {/* Weapons */}
              {weapons.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Weapons</p>
                  <div className="space-y-1.5">
                    {weapons.map(w => {
                      const checked = packedWeaponSet.has(w.id)
                      const mounted = mountedByWeapon.get(w.id) ?? []
                      return (
                        <label
                          key={w.id}
                          className="flex items-start gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2.5 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleWeaponPacked(w.id)}
                            className="mt-0.5 w-4 h-4 rounded accent-black dark:accent-white cursor-pointer shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-sm font-medium ${checked ? 'line-through text-neutral-400 dark:text-neutral-500' : 'text-neutral-900 dark:text-neutral-100'}`}>
                                {w.name}
                              </span>
                              <span className="text-xs text-neutral-400 dark:text-neutral-500 shrink-0">{w.caliber}</span>
                            </div>
                            {mounted.length > 0 && (
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                                Mounted: {mounted.join(' · ')}
                              </p>
                            )}
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Magazines */}
              {magsToPack.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Magazines</p>
                  <div className="space-y-1.5">
                    {magsToPack.map(m => {
                      const w = weaponById.get(m.weaponId)
                      return (
                        <label
                          key={m.magazineId}
                          className="flex items-center gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2.5 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                        >
                          <input
                            type="checkbox"
                            checked={m.packed}
                            onChange={() => toggleMagPacked(m.magazineId)}
                            className="w-4 h-4 rounded accent-black dark:accent-white cursor-pointer shrink-0"
                          />
                          <span className={`text-sm flex-1 truncate ${m.packed ? 'line-through text-neutral-400 dark:text-neutral-500' : 'text-neutral-900 dark:text-neutral-100'}`}>
                            <span className="font-semibold tabular-nums">{m.quantity}×</span> {m.label}
                            {w && <span className="text-neutral-400 dark:text-neutral-500"> · {w.name}</span>}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Gear & Holsters */}
              {rotationGear.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Gear &amp; Holsters</p>
                  <div className="space-y-1.5">
                    {rotationGear.map(a => {
                      const w = a.weaponId != null ? weaponById.get(a.weaponId) : null
                      const meta = getAccessoryCategoryMeta(a.category)
                      return (
                        <label
                          key={a.accessoryId}
                          className="flex items-center gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2.5 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                        >
                          <input
                            type="checkbox"
                            checked={a.packed}
                            onChange={() => toggleAccPacked(a.accessoryId)}
                            className="w-4 h-4 rounded accent-black dark:accent-white cursor-pointer shrink-0"
                          />
                          <span className={`text-sm flex-1 truncate ${a.packed ? 'line-through text-neutral-400 dark:text-neutral-500' : 'text-neutral-900 dark:text-neutral-100'}`}>
                            {a.name}
                            {w && <span className="text-neutral-400 dark:text-neutral-500"> · {w.name}</span>}
                          </span>
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${meta.chipClass}`}>{meta.badge}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Ammo */}
              {bag.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Ammo</p>
                  <div className="space-y-1.5">
                    {bag.map(b => {
                      const checked = packedAmmoSet.has(b.ammoTypeId)
                      const t = typeById.get(b.ammoTypeId)
                      const qty = b.inBag ?? b.taken ?? 0
                      return (
                        <label
                          key={b.ammoTypeId}
                          className="flex items-center gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2.5 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAmmoPacked(b.ammoTypeId)}
                            className="w-4 h-4 rounded accent-black dark:accent-white cursor-pointer shrink-0"
                          />
                          <span className={`text-sm flex-1 truncate ${checked ? 'line-through text-neutral-400 dark:text-neutral-500' : 'text-neutral-900 dark:text-neutral-100'}`}>
                            {t?.name ?? `Type #${b.ammoTypeId}`}
                          </span>
                          <span className="text-xs tabular-nums font-semibold text-neutral-600 dark:text-neutral-300 shrink-0">
                            {qty.toLocaleString()} rds
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Range Essentials */}
              {gear.essentials.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Range Essentials</p>
                  <div className="space-y-1.5">
                    {gear.essentials.map(e => (
                      <label
                        key={e.id}
                        className="flex items-center gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2.5 cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                      >
                        <input
                          type="checkbox"
                          checked={e.packed}
                          onChange={() => toggleEssentialPacked(e.id)}
                          className="w-4 h-4 rounded accent-black dark:accent-white cursor-pointer shrink-0"
                        />
                        <span className={`text-sm flex-1 truncate ${e.packed ? 'line-through text-neutral-400 dark:text-neutral-500' : 'text-neutral-900 dark:text-neutral-100'}`}>
                          {e.label}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-black text-white rounded-lg text-sm font-medium hover:opacity-80 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function RangeDaysTab({ onPack, onEdit, onRecap, hasActive, refreshKey = 0, onChanged }: { onPack: () => void; onEdit: (init: StageInitial) => void; onRecap: (id: number) => void; hasActive: boolean; refreshKey?: number; onChanged?: () => void }) {
  const confirmDialog = useConfirm()
  const [sessions, setSessions] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [viewingId, setViewingId] = useState<number | null>(null)
  const [checklistSessionId, setChecklistSessionId] = useState<number | null>(null)
  const [actionError, setActionError] = useState('')
  const [ammoTypes, setAmmoTypes] = useState<AmmoType[]>([])
  const [savedRanges, setSavedRanges] = useState<SavedRange[]>([])
  const [taggingSessionId, setTaggingSessionId] = useState<number | null>(null)
  const [stageDetail, setStageDetail] = useState<Record<number, any>>({})
  const [searchQuery, setSearchQuery] = useState('')
  const [weaponFilter, setWeaponFilter] = useState('')

  const load = () => {
    setLoading(true)
    apiFetch('/ammo/range-days')
      .then(r => r.ok ? r.json() : [])
      .then((arr: any[]) => setSessions(Array.isArray(arr) ? arr.sort((a, b) => (new Date(b.startedAt ?? 0).getTime() || 0) - (new Date(a.startedAt ?? 0).getTime() || 0)) : []))
      .finally(() => setLoading(false))
  }
  useEffect(load, [refreshKey])
  useEffect(() => {
    apiFetch('/ammo/types').then(r => r.ok ? r.json() : []).then(t => setAmmoTypes(Array.isArray(t) ? t : [])).catch(() => {})
    listRanges().then(rngs => setSavedRanges(Array.isArray(rngs) ? rngs : [])).catch(() => {})
  }, [])
  const rangeNameById = useMemo(() => new Map(savedRanges.map(r => [r.id, r.name])), [savedRanges])

  const handleQuickTagRange = async (sessionId: number, rangeId: number | null) => {
    setTaggingSessionId(sessionId)
    try {
      const res = await apiFetch(`/ammo/range-days/${sessionId}/range`, {
        method: 'PATCH',
        body: JSON.stringify({ rangeId }),
      })
      if (res.ok) {
        const updated = await res.json()
        const resolved = updated.rangeId ?? null
        setSessions(prev => prev.map(x => x.id === sessionId ? { ...x, rangeId: resolved } : x))
      }
    } finally {
      setTaggingSessionId(null)
    }
  }
  const stagedIds = sessions.filter((s: any) => s.status === 'staged').map((s: any) => s.id).sort().join(',')
  useEffect(() => {
    const ids = sessions.filter((s: any) => s.status === 'staged').map((s: any) => s.id)
    ids.forEach((id: number) => {
      if (stageDetail[id] !== undefined) return
      apiFetch(`/ammo/range-days/${id}`).then(r => r.ok ? r.json() : null).then(d => {
        if (d) setStageDetail(prev => ({ ...prev, [id]: d }))
      }).catch(() => {})
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stagedIds])
  const typeById = new Map(ammoTypes.map(t => [t.id, t]))

  const deleteStaged = async (id: number) => {
    const ok = await confirmDialog({
      title: 'Delete staged pack list?',
      message: 'Nothing has left storage.',
      confirmLabel: 'Delete',
    })
    if (!ok) return
    const res = await apiFetch(`/ammo/range-days/${id}`, { method: 'DELETE' })
    if (!res.ok) { const d = await res.json().catch(() => ({})); setActionError(d.error || 'Could not delete'); return }
    load()
    onChanged?.()
  }
  const editStaged = async (id: number) => {
    setActionError('')
    const res = await apiFetch(`/ammo/range-days/${id}`)
    if (!res.ok) { setActionError('Could not load pack list'); return }
    onEdit(packDetailToInit(id, await res.json()))
  }

  const staged = useMemo(() => sessions.filter((s: any) => s.startedAt == null), [sessions])
  const past = useMemo(() => sessions.filter((s: any) => s.startedAt != null), [sessions])

  const pastWeapons = useMemo(() => {
    const map = new Map<number, { id: number; name: string; caliber: string }>()
    for (const s of past) {
      for (const w of (s.weapons ?? []) as { id: number; name: string; caliber: string }[]) {
        if (!map.has(w.id)) map.set(w.id, w)
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [past])

  const filteredPast = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return past.filter((s: any) => {
      const ws: { id: number; name: string; caliber: string }[] = s.weapons ?? []
      if (weaponFilter && !ws.some(w => String(w.id) === weaponFilter)) return false
      if (!q) return true
      if (s.note && String(s.note).toLowerCase().includes(q)) return true
      const rName = s.rangeId != null ? rangeNameById.get(s.rangeId) : null
      if (rName && rName.toLowerCase().includes(q)) return true
      if (ws.some(w => w.name.toLowerCase().includes(q) || w.caliber.toLowerCase().includes(q))) return true
      return false
    })
  }, [past, searchQuery, weaponFilter, rangeNameById])

  const groupedPast = useMemo(() => {
    const groups: { key: string; label: string; totalRounds: number; sessions: any[] }[] = []
    const byKey = new Map<string, { key: string; label: string; totalRounds: number; sessions: any[] }>()
    for (const s of filteredPast) {
      const d = new Date(s.startedAt)
      const key = `${d.getFullYear()}-${d.getMonth()}`
      let g = byKey.get(key)
      if (!g) {
        g = {
          key,
          label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
          totalRounds: 0,
          sessions: [],
        }
        byKey.set(key, g)
        groups.push(g)
      }
      g.sessions.push(s)
      g.totalRounds += Number(s.totalRounds ?? 0)
    }
    return groups
  }, [filteredPast])

  if (viewingId != null) return (
    <div key={`range-day-${viewingId}`} className="anim-push">
      <RangeDayDetailView
        sessionId={viewingId}
        onBack={() => setViewingId(null)}
        onRangeChanged={(rangeId) => {
          setSessions(prev => prev.map(x => x.id === viewingId ? { ...x, rangeId } : x))
        }}
      />
    </div>
  )

  const hasFilters = searchQuery.trim() !== '' || weaponFilter !== ''

  return (
    <div className="anim-stagger-children">
      {staged.length > 0 && (
        <div className="mb-6 space-y-3">
          {staged.map((s: any) => {
            const d = stageDetail[s.id]
            const guns: { id?: number; name: string; caliber?: string }[] = (d?.weapons ?? []).map((w: any) => ({
              id: w.id,
              name: w.name ?? `Gun #${w.id}`,
              caliber: w.caliber ?? '',
            }))
            const visibleGuns = guns.slice(0, 3)
            const extraGunCount = Math.max(0, guns.length - visibleGuns.length)
            const total = ((d?.bag ?? []) as any[]).reduce((sum, b) => sum + (b.inBag ?? b.taken ?? b.quantity ?? 0), 0)
            const progress = d ? computePackingProgress({ weapons: d.weapons ?? [], bag: d.bag ?? [], rangeGear: d.rangeGear ?? s.rangeGear ?? null }) : null
            const allPacked = progress != null && progress.total > 0 && progress.packed === progress.total
            const pct = progress != null && progress.total > 0 ? Math.round((progress.packed / progress.total) * 100) : 0
            return (
              <div key={s.id} className="rounded-2xl bg-zinc-900 text-zinc-50 border border-zinc-800 overflow-hidden shadow-sm dark:shadow-none">
                {progress != null && progress.total > 0 && (
                  <div className="h-[3px] bg-zinc-800 w-full">
                    <div
                      className={`h-full transition-[width,background-color] duration-300 ease-out ${allPacked ? 'bg-green-600' : 'bg-blue-500'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
                <div className="p-3.5 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider transition-colors duration-200 ${allPacked ? 'text-green-400' : 'text-blue-300'}`}>
                      <span className="h-1.5 w-1.5 rounded-full bg-current shrink-0" />
                      {allPacked ? 'Ready to shoot' : 'Staged pack'}
                    </span>
                    {progress != null && progress.total > 0 ? (
                      <span className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0 transition-colors duration-200 ${allPacked ? 'bg-green-950 text-green-300' : 'bg-zinc-800 text-zinc-300'}`}>
                        {progress.packed}/{progress.total} packed{allPacked ? ' ✓' : ''}
                      </span>
                    ) : (
                      <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 shrink-0">Staged</span>
                    )}
                  </div>

                  <p className="text-base font-bold tracking-tight text-zinc-50 truncate mt-1 mb-2.5">
                    {s.note || 'Untitled pack'}
                  </p>

                  <div className="rounded-xl bg-zinc-800/70 border border-zinc-700/60 px-3 py-2.5 flex items-center justify-between gap-3">
                    {d == null ? (
                      <p className="text-xs text-zinc-400">Loading pack…</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-1.5 flex-1 min-w-0">
                          {visibleGuns.length > 0 ? (
                            <>
                              {visibleGuns.map((g, i) => (
                                <span key={g.id ?? i} className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-100 bg-zinc-800 border border-zinc-700/80 px-2 py-0.5 rounded-md max-w-full">
                                  <span className="truncate">{g.name}</span>
                                  {g.caliber && <span className="text-[11px] font-normal text-zinc-400 shrink-0">{g.caliber}</span>}
                                </span>
                              ))}
                              {extraGunCount > 0 && (
                                <span className="inline-flex items-center text-xs font-medium text-zinc-400 bg-zinc-800/80 border border-zinc-700/60 px-2 py-0.5 rounded-md">
                                  +{extraGunCount} more
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-zinc-400">No weapons selected</span>
                          )}
                        </div>
                        <span className="w-px self-stretch bg-zinc-700/80 shrink-0" aria-hidden="true" />
                        <div className="text-right shrink-0 pl-0.5">
                          <p className="text-[9px] uppercase tracking-wider text-zinc-400">Rounds</p>
                          <p className="text-base font-bold tabular-nums text-zinc-50 leading-tight">{total.toLocaleString()}</p>
                        </div>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onRecap(s.id)}
                    disabled={hasActive}
                    title={hasActive ? 'End the current range day first' : undefined}
                    className={`group mt-3 w-full px-3.5 py-2.5 rounded-xl text-sm font-bold flex items-center justify-between border transition-all duration-200 active:scale-[0.985] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      allPacked
                        ? 'bg-green-600 border-green-600 text-white hover:bg-green-500'
                        : 'bg-zinc-800 border-zinc-700 text-zinc-100 hover:bg-zinc-700/80'
                    }`}
                  >
                    <span>Start range day</span>
                    <span className="transition-transform duration-200 group-hover:translate-x-0.5">→</span>
                  </button>
                </div>

                <div className="border-t border-dashed border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => editStaged(s.id)}
                      className="text-xs font-semibold text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteStaged(s.id)}
                      className="text-xs font-semibold text-red-400/90 hover:text-red-300 transition-colors cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setChecklistSessionId(s.id)}
                    disabled={d == null}
                    className={`text-xs font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-40 ${
                      allPacked
                        ? 'text-green-400 hover:text-green-300'
                        : progress != null && progress.total > 0
                          ? 'text-blue-300 hover:text-blue-200'
                          : 'text-zinc-300 hover:text-zinc-100'
                    }`}
                  >
                    {progress != null && progress.total > 0
                      ? allPacked
                        ? `Checklist (${progress.packed}/${progress.total} ✓)`
                        : `Review checklist (${progress.packed}/${progress.total})`
                      : 'Checklist'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {checklistSessionId != null && stageDetail[checklistSessionId] && (
        <PackingChecklistModal
          sessionId={checklistSessionId}
          title={stageDetail[checklistSessionId].note || 'Untitled pack'}
          weapons={stageDetail[checklistSessionId].weapons ?? []}
          bag={stageDetail[checklistSessionId].bag ?? []}
          ammoTypes={ammoTypes}
          rangeGear={stageDetail[checklistSessionId].rangeGear ?? null}
          onUpdated={(nextGear) => {
            setStageDetail(prev => ({
              ...prev,
              [checklistSessionId]: { ...prev[checklistSessionId], rangeGear: nextGear },
            }))
            setSessions(prev => prev.map(x => x.id === checklistSessionId ? { ...x, rangeGear: nextGear } : x))
          }}
          onClose={() => setChecklistSessionId(null)}
        />
      )}
      {actionError && <p className="text-red-500 text-sm mb-3">{actionError}</p>}

      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Past Range Days</h3>
        <div className="flex items-center gap-3">
          <span className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">
            {hasFilters ? `${filteredPast.length} of ${past.length}` : `${past.length} session${past.length !== 1 ? 's' : ''}`}
          </span>
          <button
            onClick={onPack}
            className="text-xs px-3 py-1.5 bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 rounded-lg font-medium cursor-pointer hover:opacity-80"
          >
            + Pack for later
          </button>
        </div>
      </div>

      {past.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-2 mb-5">
          <input
            type="search"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search notes, weapons, or caliber…"
            aria-label="Search past range days"
            className="flex-1 px-3 py-2 text-sm rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-500"
          />
          {pastWeapons.length > 0 && (
            <select
              value={weaponFilter}
              onChange={e => setWeaponFilter(e.target.value)}
              aria-label="Filter by weapon"
              className="sm:w-52 px-3 py-2 text-sm rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-500"
            >
              <option value="">All weapons</option>
              {pastWeapons.map(w => (
                <option key={w.id} value={String(w.id)}>{w.name}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-neutral-400 dark:text-neutral-500">Loading…</p>
      ) : staged.length === 0 && past.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 dark:border-neutral-600 p-10 text-center">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No range days yet — start one from the Start button below, or pack one ahead of time.</p>
        </div>
      ) : past.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 dark:border-neutral-600 p-8 text-center">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No completed range days yet.</p>
        </div>
      ) : groupedPast.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 dark:border-neutral-600 p-8 text-center">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No range days match your filter.</p>
          <button
            type="button"
            onClick={() => { setSearchQuery(''); setWeaponFilter('') }}
            className="mt-2 text-xs text-neutral-600 dark:text-neutral-300 underline hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedPast.map(group => (
            <div key={group.key}>
              <div className="flex items-baseline justify-between mb-2.5 px-0.5">
                <h4 className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">{group.label}</h4>
                <span className="text-xs text-neutral-400 dark:text-neutral-500 tabular-nums">
                  {group.sessions.length} session{group.sessions.length !== 1 ? 's' : ''} · {group.totalRounds.toLocaleString()} rds
                </span>
              </div>
              <div className="space-y-2.5">
                {group.sessions.map((s: any) => {
                  const started = new Date(s.startedAt)
                  const ended = s.endedAt ? new Date(s.endedAt) : null
                  const duration = formatSessionDuration(started, ended)
                  const isActive = s.startedAt != null && s.endedAt == null
                  const hasNote = Boolean(s.note && String(s.note).trim())
                  const headline = hasNote
                    ? String(s.note).trim()
                    : started.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
                  const dateShort = started.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                  const sessionWeapons: { id: number; name: string; caliber: string }[] = s.weapons ?? []
                  const totalRounds = Number(s.totalRounds ?? 0)
                  const onSiteSpendCents = Number(s.onSiteSpendCents ?? 0)
                  const estimatedAmmoCostCents: number | null = s.estimatedAmmoCostCents != null ? Number(s.estimatedAmmoCostCents) : null
                  const taggedRangeName = s.rangeId != null ? rangeNameById.get(s.rangeId) ?? null : null
                  return (
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setViewingId(s.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setViewingId(s.id) }
                      }}
                      className="w-full text-left rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-4 py-3.5 hover:border-neutral-400 dark:hover:border-neutral-500 hover:shadow-sm transition-all cursor-pointer flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{headline}</p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 tabular-nums">{dateShort} · {duration}</p>
                        {(taggedRangeName || savedRanges.length > 0 || sessionWeapons.length > 0 || onSiteSpendCents > 0 || estimatedAmmoCostCents != null) && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            {taggedRangeName ? (
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 border border-blue-200/80 dark:border-blue-800/70 font-medium">
                                📍 {taggedRangeName}
                              </span>
                            ) : savedRanges.length > 0 ? (
                              <span
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                className="inline-flex items-center"
                              >
                                <select
                                  aria-label={`Tag range for ${headline}`}
                                  disabled={taggingSessionId === s.id}
                                  value=""
                                  onChange={(e) => {
                                    if (e.target.value) void handleQuickTagRange(s.id, Number(e.target.value))
                                  }}
                                  className="text-[11px] pl-2 pr-6 py-0.5 rounded-full border border-dashed border-neutral-300 dark:border-neutral-600 bg-neutral-50 dark:bg-neutral-800/70 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-500 font-medium cursor-pointer focus:outline-none"
                                >
                                  <option value="">{taggingSessionId === s.id ? 'Tagging…' : '+ Tag range'}</option>
                                  {savedRanges.map(r => (
                                    <option key={r.id} value={r.id}>{r.name}</option>
                                  ))}
                                </select>
                              </span>
                            ) : null}
                            {sessionWeapons.map(w => (
                              <span
                                key={w.id}
                                className="text-[11px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 font-medium"
                              >
                                {w.name}
                              </span>
                            ))}
                            {estimatedAmmoCostCents != null && (
                              <span
                                title="Estimated ammo cost locked at your average cost per round when fired"
                                className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200/70 dark:border-amber-900/60 tabular-nums font-medium"
                              >
                                ~${(estimatedAmmoCostCents / 100).toFixed(2)} ammo
                              </span>
                            )}
                            {onSiteSpendCents > 0 && (
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-900/60 tabular-nums font-medium">
                                ${(onSiteSpendCents / 100).toFixed(2)} on-site
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <p className="text-base font-bold text-neutral-900 dark:text-neutral-100 tabular-nums leading-tight">
                            {totalRounds.toLocaleString()} <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">rds</span>
                          </p>
                          <span className={`inline-block mt-1 text-[11px] px-2 py-0.5 rounded-full font-medium ${
                            isActive
                              ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                              : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'
                          }`}>
                            {isActive ? 'Active' : 'Completed'}
                          </span>
                        </div>
                        <span className="text-neutral-300 dark:text-neutral-600 text-lg leading-none" aria-hidden="true">›</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ExportImportTab({ onImported }: { onImported?: () => void }) {
  const confirmDialog = useConfirm()
  const [exportFormat, setExportFormat] = useState<'zip' | 'json'>('zip')
  const [preview, setPreview] = useState<any>(null)
  const [zipFile, setZipFile] = useState<File | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [mode, setMode] = useState<'merge' | 'replace'>('merge')
  const [status, setStatus] = useState<string>('')
  const [statusKind, setStatusKind] = useState<'success' | 'error' | null>(null)
  const [exporting, setExporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [includeSensitiveVault, setIncludeSensitiveVault] = useState(true)
  const [shotCooldownMs, setShotCooldownMs] = useState<number>(() => getShotCooldownMs())
  const [lastBackup, setLastBackup] = useState<BackupRecord | null>(getLastBackup)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const refresh = () => setLastBackup(getLastBackup())
    window.addEventListener(BACKUP_EVENT, refresh)
    return () => window.removeEventListener(BACKUP_EVENT, refresh)
  }, [])

  const backupStale = lastBackup ? (Date.now() - new Date(lastBackup.at).getTime()) > 30 * 86400000 : false

  const handleExport = async () => {
    if (exporting) return
    setExporting(true)
    setStatus('')
    setStatusKind(null)
    try {
      const dateStamp = new Date().toISOString().slice(0, 10)
      if (exportFormat === 'zip') {
        const token = localStorage.getItem(TOKEN_KEY)
        const res = await fetch(`${API_BASE}/export/full?includeSensitive=${includeSensitiveVault ? 'true' : 'false'}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Export failed' }))
          setStatus(d.error || 'Full export failed')
          setStatusKind('error')
          return
        }
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `ay-armory-full-backup-${dateStamp}.zip`
        document.body.appendChild(a)
        a.click()
        a.remove()
        URL.revokeObjectURL(url)
        const sizeMb = (blob.size / (1024 * 1024)).toFixed(2)
        setStatus(`Exported full backup (.zip, ${sizeMb} MB) with all armory data and photos.`)
        setStatusKind('success')
        recordBackup('export', `full .zip backup (${sizeMb} MB)`)
      } else {
        const res = await apiFetch('/export')
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Failed' }))
          setStatus(d.error || 'Export failed')
          setStatusKind('error')
          return
        }
        const data = await res.json()
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `ay-armory-backup-${dateStamp}.json`
        document.body.appendChild(a)
        a.click()
        a.remove()
        URL.revokeObjectURL(url)
        setStatus(`Exported ${data.weapons?.length ?? 0} weapons, ${data.weaponMagazines?.length ?? 0} mag sets, ${data.weaponAccessories?.length ?? 0} gear items, ${data.weaponMaintenanceSchedules?.length ?? 0} maintenance schedules, ${data.weaponMaintenanceLogs?.length ?? 0} maintenance logs, ${data.ammoTypes?.length ?? 0} ammo types, ${data.ammoTransactions?.length ?? 0} transactions`)
        setStatusKind('success')
        recordBackup('export', `${data.weapons?.length ?? 0} guns · ${data.ammoTypes?.length ?? 0} types · ${data.ammoTransactions?.length ?? 0} transactions`)
      }
    } catch (err) {
      setStatus(err instanceof TypeError ? 'Failed to connect to server' : 'Export failed')
      setStatusKind('error')
    } finally {
      setExporting(false)
    }
  }

  const loadBackupFile = async (file: File) => {
    setFileName(file.name)
    const isZip = file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed'
    if (isZip) {
      setZipFile(file)
      setPreview(null)
      setStatus('')
      setStatusKind(null)
      return
    }
    setZipFile(null)
    try {
      const text = await file.text()
      const json = JSON.parse(text)
      if (!json.version) throw new Error('Invalid backup: missing version')
      setPreview(json)
      setStatus('')
      setStatusKind(null)
    } catch (err: any) {
      setStatus(err.message || 'Invalid JSON')
      setStatusKind('error')
      setPreview(null)
    }
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    await loadBackupFile(file)
  }

  const onDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    await loadBackupFile(file)
  }

  const clearSelectedFile = () => {
    setPreview(null)
    setZipFile(null)
    setFileName(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  const handleImport = async () => {
    if ((!preview && !zipFile) || busy) return
    if (mode === 'replace') {
      const ok = await confirmDialog({
        title: 'Replace all armory data?',
        message: 'All existing weapons, photos, magazines, gear, maintenance schedules & logs, ammo types, transactions, and range days will be permanently deleted and replaced with this backup.',
        confirmLabel: 'Replace everything',
        destructive: true,
      })
      if (!ok) return
    }
    setBusy(true)
    setStatus('')
    setStatusKind(null)
    try {
      let res: Response
      if (zipFile) {
        const token = localStorage.getItem(TOKEN_KEY)
        const form = new FormData()
        form.set('file', zipFile)
        form.set('mode', mode)
        res = await fetch(`${API_BASE}/import/full`, {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: form,
        })
      } else {
        res = await apiFetch('/import', {
          method: 'POST',
          body: JSON.stringify({ ...preview, mode }),
        })
      }
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setStatus(d.error || 'Import failed')
        setStatusKind('error')
        return
      }
      evictPhotoCache()
      const photoPart = d.imported?.photos != null ? `, photos: ${d.imported.photos}` : ''
      setStatus(`Imported — weapons: ${d.imported?.weapons ?? 0}${photoPart}, mags: ${d.imported?.weaponMagazines ?? 0}, gear: ${d.imported?.weaponAccessories ?? 0}, schedules: ${d.imported?.weaponMaintenanceSchedules ?? 0}, maint logs: ${d.imported?.weaponMaintenanceLogs ?? 0}, ammoTypes: ${d.imported?.ammoTypes ?? 0}, sessions: ${d.imported?.rangeDaySessions ?? 0}, txs: ${d.imported?.transactions ?? 0} (${mode})`)
      setStatusKind('success')
      clearSelectedFile()
      recordBackup('import', `restored ${d.imported?.weapons ?? 0} guns${d.imported?.photos ? ` · ${d.imported.photos} photos` : ''}${d.imported?.documents ? ` · ${d.imported.documents} docs` : ''} (${mode})`)
      onImported?.()
    } catch (err) {
      setStatus(err instanceof TypeError ? 'Failed to connect to server' : 'Import failed')
      setStatusKind('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl">
      <h3 className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Backup &amp; Restore</h3>
      <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1">Export a full archive with photos (.zip) or a lightweight data-only backup (.json), then restore into any account.</p>

      <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-4 py-3 flex items-center gap-3">
        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${lastBackup == null || backupStale ? 'bg-amber-500' : 'bg-green-600'}`} />
        <div className="min-w-0">
          <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">Last backup</p>
          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate mt-0.5">
            {lastBackup == null
              ? 'Never backed up'
              : `${new Date(lastBackup.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${lastBackup.kind === 'export' ? 'exported' : 'restored'}`}
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
            {lastBackup == null ? 'Download a backup below to protect your armory data.' : lastBackup.summary}
          </p>
        </div>
      </div>

      {/* Live Range Day Preferences */}
      <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Range Day Shot Cooldown</h4>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              How long the green shot confirmation &amp; Undo ring stays visible after shooting before returning to Load.
            </p>
          </div>
          <span className="text-xs font-semibold tabular-nums px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 shrink-0">
            {SHOT_COOLDOWN_OPTIONS.find(o => o.ms === shotCooldownMs)?.label ?? `${(shotCooldownMs / 1000).toFixed(1)}s`}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Post-shoot cooldown timing">
          {SHOT_COOLDOWN_OPTIONS.map(opt => {
            const active = shotCooldownMs === opt.ms
            return (
              <button
                key={opt.ms}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setShotCooldownMs(opt.ms)
                  saveShotCooldownMs(opt.ms)
                }}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                  active
                    ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900'
                    : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Export (4B-1 Format Cards) */}
      <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5">
        <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Export</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3">
          <button
            type="button"
            onClick={() => setExportFormat('zip')}
            className={`text-left rounded-xl border p-3.5 cursor-pointer transition-colors ${
              exportFormat === 'zip'
                ? 'border-neutral-900 dark:border-white bg-neutral-50 dark:bg-neutral-800/80 ring-1 ring-neutral-900 dark:ring-white'
                : 'border-neutral-200 dark:border-neutral-700 hover:border-neutral-300 dark:hover:border-neutral-600'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Full Backup</span>
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200">.zip</span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">All armory data, documents, and weapon/gear/target photos.</p>
          </button>

          <button
            type="button"
            onClick={() => setExportFormat('json')}
            className={`text-left rounded-xl border p-3.5 cursor-pointer transition-colors ${
              exportFormat === 'json'
                ? 'border-neutral-900 dark:border-white bg-neutral-50 dark:bg-neutral-800/80 ring-1 ring-neutral-900 dark:ring-white'
                : 'border-neutral-200 dark:border-neutral-700 hover:border-neutral-300 dark:hover:border-neutral-600'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Data Only</span>
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200">.json</span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Lightweight JSON without images. 100% backwards-compatible.</p>
          </button>
        </div>

        {exportFormat === 'zip' && (
          <label className="mt-3 flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSensitiveVault}
              onChange={(e) => setIncludeSensitiveVault(e.target.checked)}
              className="rounded border-neutral-300 dark:border-neutral-600"
            />
            <span>Include sensitive Account Vault files (.eft fingerprints, passport photo, trust)</span>
          </label>
        )}

        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="mt-3.5 w-full sm:w-auto px-4 py-2 bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 rounded-lg text-sm font-medium hover:opacity-85 disabled:opacity-50 cursor-pointer transition-opacity"
        >
          {exporting
            ? 'Exporting…'
            : exportFormat === 'zip'
              ? 'Download Full Backup (.zip)'
              : 'Download Data Backup (.json)'}
        </button>
      </div>

      <div className="mt-4 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5">
        <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Restore (Import)</h4>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Pick a <span className="font-mono">.zip</span> full backup or <span className="font-mono">.json</span> data backup. Choose Merge (skip dupes) or Replace (wipe then restore).</p>
        <div className="flex gap-2 mt-3">
          <label className={`flex-1 flex items-center gap-2 px-3 py-2 border rounded-lg cursor-pointer transition-colors ${mode === 'merge' ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white font-medium' : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800'}`}>
            <input type="radio" name="mode" checked={mode === 'merge'} onChange={() => setMode('merge')} className="accent-current" />
            <span className="text-sm">Merge</span>
          </label>
          <label className={`flex-1 flex items-center gap-2 px-3 py-2 border rounded-lg cursor-pointer transition-colors ${mode === 'replace' ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white font-medium' : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800'}`}>
            <input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} className="accent-current" />
            <span className="text-sm">Replace</span>
          </label>
        </div>

        <input ref={fileRef} type="file" accept=".json,.zip,application/json,application/zip" onChange={onFile} className="sr-only" />
        <div
          role="button"
          tabIndex={0}
          onClick={() => fileRef.current?.click()}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click() } }}
          onDragOver={e => { e.preventDefault(); setDragging(true) }}
          onDragLeave={e => { e.preventDefault(); setDragging(false) }}
          onDrop={onDrop}
          className={`mt-3 rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer transition-colors ${
            dragging
              ? 'border-neutral-900 dark:border-white bg-neutral-100 dark:bg-neutral-800/80'
              : 'border-neutral-300 dark:border-neutral-700 bg-neutral-50/60 dark:bg-neutral-950/40 hover:border-neutral-400 dark:hover:border-neutral-500'
          }`}
        >
          <svg className="mx-auto h-6 w-6 text-neutral-400 dark:text-neutral-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          {fileName ? (
            <div className="mt-2">
              <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">{fileName}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Click or drop another .zip or .json file to replace</p>
            </div>
          ) : (
            <div className="mt-2">
              <p className="text-sm font-medium text-neutral-700 dark:text-neutral-200">Drop backup archive here, or click to browse</p>
              <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-0.5">Accepts <span className="font-mono">.zip</span> (with photos) or <span className="font-mono">.json</span> backup files</p>
            </div>
          )}
        </div>

        {(preview || zipFile) && (
          <div className="mt-3 rounded-lg bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 p-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-neutral-900 dark:text-neutral-100">
                {zipFile
                  ? `Full Archive (.zip) · ${(zipFile.size / (1024 * 1024)).toFixed(2)} MB`
                  : `Preview — v${preview.version} exported ${preview.exportedAt ? new Date(preview.exportedAt).toLocaleString() : ''}`}
              </p>
              <button type="button" onClick={clearSelectedFile} className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer shrink-0">Clear</button>
            </div>
            {zipFile ? (
              <p className="text-neutral-500 dark:text-neutral-400 mt-1">
                Restores armory data and re-imports all embedded photos with remapped IDs.
              </p>
            ) : (
              <p className="text-neutral-500 dark:text-neutral-400 mt-1">
                {preview.weapons?.length ?? 0} weapons ·{' '}
                {(Array.isArray(preview.weaponMagazines) || Array.isArray(preview.weaponAccessories)) && (
                  <>
                    {preview.weaponMagazines?.length ?? 0} mag sets · {preview.weaponAccessories?.length ?? 0} gear ·{' '}
                  </>
                )}
                {Array.isArray(preview.weaponMaintenanceSchedules)
                  ? `${preview.weaponMaintenanceSchedules.length} schedules · ${preview.weaponMaintenanceLogs?.length ?? 0} maint logs`
                  : `${preview.weaponCleanings?.length ?? 0} cleanings`}{' '}
                · {preview.ammoTypes?.length ?? 0} ammo types · {preview.ammoTransactions?.length ?? 0} transactions · {preview.rangeDaySessions?.length ?? 0} range days
              </p>
            )}
            {mode === 'replace' && (
              <p className="mt-2 text-red-600 dark:text-red-400 font-medium">
                Warning: Replace mode permanently deletes your current armory data and photos before restoring.
              </p>
            )}
            <button
              type="button"
              onClick={handleImport}
              disabled={busy}
              className={`mt-3 w-full px-4 py-2 text-white rounded-lg text-sm font-medium disabled:opacity-40 cursor-pointer transition-colors ${
                mode === 'replace'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {busy ? 'Importing…' : `Import ${zipFile ? 'Full Archive ' : ''}as ${mode}`}
            </button>
          </div>
        )}

        {status && statusKind && (
          <div
            role={statusKind === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs tabular-nums whitespace-pre-wrap ${
              statusKind === 'success'
                ? 'border-green-200 dark:border-green-900/60 bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-200'
                : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
            }`}
          >
            {status}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Dashboard View ────────────────────────────────────────────────────────

type QuickAction = 'acquire' | 'expend' | 'adjust' | 'new-type' | null


// ── Bottom TabBar (openGym-style) ─────────────────────────────────────────
// Fixed bottom nav: Home | Range | (O) Start | Ammo | Guns.
// Sub-pages keep their parent lit (backup → home), like openGym's
// settings → home mapping. The live RangeDayView is full-screen so the
// bar never needs a body.no-tabbar mode.

function TabElapsed({ start }: { start: string }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const ms = Math.max(0, Date.now() - new Date(start).getTime())
  const m = Math.floor(ms / 60000)
  const h = Math.floor(m / 60)
  const mm = h > 0 ? String(m % 60).padStart(2, '0') : String(m)
  const hh = h > 0 ? `${h}:` : ''
  return <span className="tab-time">{hh}{mm}</span>
}

// Hand-drawn stroke icons on a 24×24 grid (openGym convention):
// strokes only, round caps/joins, width from --icon-stroke, live area 3…21.
function TabIcon({ name, size = 25 }: { name: 'home' | 'range' | 'play' | 'ammo' | 'guns' | 'gear' | 'alert'; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    home: <path d="M3.5 10.7 12 3.8l8.5 6.9M5.9 9.4V19a1.4 1.4 0 0 0 1.4 1.4h9.4A1.4 1.4 0 0 0 18.1 19V9.4" />,
    range: <><circle cx="12" cy="12" r="8.2" /><circle cx="12" cy="12" r="4.6" /><circle cx="12" cy="12" r="1.1" /></>,
    play: <path d="M8.4 5.6 18 12l-9.6 6.4Z" />,
    ammo: <><path d="M3.5 7.5 12 3.5l8.5 4v9l-8.5 4-8.5-4Z" /><path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9" /></>,
    guns: <><path d="M2.5 8.5h15v3.5h-15Z" /><path d="M5.5 8.5V6.8M14.5 8.5V6.8" /><path d="M13 12l-1.5 8h4L17.5 12" /><path d="M8.5 12v1.8c0 1.6 1.1 2.7 2.7 2.7H13" /></>,
    alert: <><path d="M12 3.5 21 20H3Z" /><path d="M12 9.5v4.5" /><circle cx="12" cy="16.8" r="0.7" fill="currentColor" stroke="none" /></>,
    gear: <><path d="M20.48 10.59 20.48 13.41 18.58 13.72 17.87 15.43 19 17 17 19 15.43 17.87 13.72 18.58 13.41 20.48 10.59 20.48 10.28 18.58 8.57 17.87 7 19 5 17 6.13 15.43 5.42 13.72 3.52 13.41 3.52 10.59 5.42 10.28 6.13 8.57 5 7 7 5 8.57 6.13 10.28 5.42 10.59 3.52 13.41 3.52 13.72 5.42 15.43 6.13 17 5 19 7 17.87 8.57 18.58 10.28Z" /><circle cx="12" cy="12" r="3.1" /></>,
  }
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="var(--icon-stroke, 1.65)" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function BottomTabBar({ tab, activeSession, stagedCount, cleaningDue, onGo, onStart, onResume }: {
  tab: TabKey
  activeSession: RangeDaySession | null
  stagedCount: number
  cleaningDue: number
  onGo: (tab: TabKey) => void
  onStart: () => void
  onResume: () => void
}) {
  // Ranges lives under Range, Vault lives under Guns, and Backup/Apps live under Home.
  const on = (k: TabKey) =>
    tab === k ||
    (tab === 'ranges' && k === 'range') ||
    (tab === 'vault' && k === 'guns') ||
    ((tab === 'backup' || tab === 'tools') && k === 'home')
  const running = !!activeSession?.startedAt
  const staged = !activeSession && stagedCount > 0
  const actionAria = running ? 'Resume range day' : staged ? 'Start staged range day' : 'Start range day'
  const actionHandler = running ? onResume : onStart
  const actionStateClass = (activeSession ? ' rec' : '') + (staged ? ' staged' : '')

  const navItems: { key: TabKey; icon: 'home' | 'range' | 'ammo' | 'guns'; label: string; dot?: boolean }[] = [
    { key: 'home', icon: 'home', label: 'Home' },
    { key: 'range', icon: 'range', label: 'Range', dot: stagedCount > 0 },
    { key: 'ammo', icon: 'ammo', label: 'Ammo' },
    { key: 'guns', icon: 'guns', label: 'Guns', dot: cleaningDue > 0 },
  ]

  return (
    <nav id="tabbar" aria-label="Primary">
      {/* Mobile (< 768px): Dynamic Island */}
      <div className="nav-island">
        {navItems.map(item => {
          const active = on(item.key)
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onGo(item.key)}
              className={`isl-btn${active ? ' on' : ''}`}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
            >
              <span className="tab-ic">
                <span className="icn" aria-hidden="true"><TabIcon name={item.icon} size={17} /></span>
                {item.dot && <span className="tab-dot" aria-hidden="true" />}
              </span>
              <span className="tab-label">{item.label}</span>
            </button>
          )
        })}
        <span className="isl-sep" aria-hidden="true" />
        <button
          type="button"
          className={`isl-start${actionStateClass}`}
          onClick={actionHandler}
          aria-label={actionAria}
        >
          <span className="icn" aria-hidden="true"><TabIcon name="play" size={14} /></span>
          <span>
            {running && activeSession?.startedAt ? (
              <TabElapsed start={activeSession.startedAt} />
            ) : activeSession ? (
              'Resume'
            ) : (
              'Start'
            )}
          </span>
        </button>
      </div>

      {/* Desktop / iPad (>= 768px): Glass Split */}
      <div className="nav-glass-split">
        <div className="glass-capsule">
          {navItems.map(item => {
            const active = on(item.key)
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onGo(item.key)}
                className={`gc-btn${active ? ' on' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <span className="tab-ic">
                  <span className="icn" aria-hidden="true"><TabIcon name={item.icon} size={16} /></span>
                  {item.dot && <span className="tab-dot" aria-hidden="true" />}
                </span>
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className={`glass-orb${actionStateClass}`}
          onClick={actionHandler}
          aria-label={actionAria}
          title={actionAria}
        >
          <span className="icn" aria-hidden="true"><TabIcon name="play" size={16} /></span>
          {running && activeSession?.startedAt && (
            <TabElapsed start={activeSession.startedAt} />
          )}
          {staged && (
            <span className="orb-badge" aria-hidden="true">{stagedCount}</span>
          )}
        </button>
      </div>
    </nav>
  )
}


function DashboardView({ user, onLogout, onRangeDayStart, activeSession, onResumeRangeDay, onStartRangeDay, onPackRangeDay, onEditStaged, theme, onToggleTheme }: {
  user: User
  onLogout: () => void
  onRangeDayStart: (session: RangeDaySession) => void
  activeSession: RangeDaySession | null
  onResumeRangeDay: () => void
  onStartRangeDay: () => void
  onPackRangeDay: () => void
  onEditStaged: (init: StageInitial) => void
  theme: 'light' | 'dark'
  onToggleTheme: () => void
}) {
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [ammoTypes, setAmmoTypes] = useState<AmmoType[]>([])
  const [weapons, setWeapons] = useState<Weapon[]>([])
  const [savedRanges, setSavedRanges] = useState<SavedRange[]>([])
  const [rangesLoading, setRangesLoading] = useState(false)
  const loadSavedRanges = useCallback(async () => {
    setRangesLoading(true)
    try {
      const data = await listRanges()
      setSavedRanges(data)
    } catch {
      // ignore
    } finally {
      setRangesLoading(false)
    }
  }, [])
  useEffect(() => {
    void loadSavedRanges()
  }, [loadSavedRanges])
  const [inventoryLoading, setInventoryLoading] = useState(true)
  const [activeAction, setActiveAction] = useState<QuickAction>(null)
  const [showPpr, setShowPpr] = useState(false)
  const [ammoSearch, setAmmoSearch] = useState('')
  const [ammoStock, setAmmoStock] = useState<'all' | 'in' | 'low' | 'empty'>('all')
  const [ammoCaliber, setAmmoCaliber] = useState('all')
  const [ammoBrand, setAmmoBrand] = useState('all')
  const [ammoSort, setAmmoSort] = useState<'rounds' | 'caliber' | 'stock'>('rounds')
  const [ammoView, setAmmoView] = usePersistedView('ay-armory-ammo-view')
  const [tab, setTab] = useState<TabKey>('home')
  const [viewingCaliberName, setViewingCaliberName] = useState<string | null>(null)
  const [viewingWeaponId, setViewingWeaponId] = useState<number | null>(null)
  const [viewingAmmoId, setViewingAmmoId] = useState<number | null>(null)
  const routeRef = useRef('')
  const go = (p: { tab?: TabKey; caliber?: string | null; weaponId?: number | null; ammoId?: number | null }) => {
    const next = {
      tab,
      caliber: viewingCaliberName,
      weaponId: viewingWeaponId,
      ammoId: viewingAmmoId,
      ...p,
    }
    setTab(next.tab)
    setViewingCaliberName(next.caliber)
    setViewingWeaponId(next.weaponId)
    setViewingAmmoId(next.ammoId)
    const h = encodeRoute(next)
    routeRef.current = h
    if (window.location.hash !== h) window.location.hash = h
  }
  useEffect(() => {
    const apply = (h: string) => {
      if (h === routeRef.current) return
      routeRef.current = h
      const r = decodeRoute(h)
      setTab(r.tab as typeof tab)
      setViewingCaliberName(r.caliber)
      setViewingWeaponId(r.weaponId)
      setViewingAmmoId(r.ammoId)
    }
    apply(window.location.hash || '#/home')
    const onHash = () => apply(window.location.hash)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const [txRefreshKey, setTxRefreshKey] = useState(0)
  const [stagedPacks, setStagedPacks] = useState<{ id: number; note: string | null }[]>([])
  const [lastEnded, setLastEnded] = useState<{ id: number; note: string | null; startedAt: string | null; endedAt: string | null } | null>(null)
  const [pastCount, setPastCount] = useState(0)
  const [sessionDates, setSessionDates] = useState<string[]>([])
  const [recapPackId, setRecapPackId] = useState<number | null>(null)
  useEffect(() => {
    apiFetch('/ammo/range-days')
      .then(r => r.ok ? r.json() : [])
      .then((arr: any[]) => {
        if (!Array.isArray(arr)) { setStagedPacks([]); setLastEnded(null); setPastCount(0); setSessionDates([]); return }
        setStagedPacks(arr.filter((s: any) => s.startedAt == null).map((s: any) => ({ id: s.id, note: s.note ?? null })))
        const started = arr.filter((s: any) => s.startedAt != null)
        setPastCount(started.length)
        setSessionDates(started.map((s: any) => s.startedAt).filter((d: unknown): d is string => typeof d === 'string'))
        const ended = started
          .filter((s: any) => s.endedAt != null)
          .sort((a: any, b: any) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime())
        setLastEnded(ended.length > 0 ? { id: ended[0].id, note: ended[0].note ?? null, startedAt: ended[0].startedAt, endedAt: ended[0].endedAt } : null)
      })
      .catch(() => {})
  }, [txRefreshKey, activeSession])
  const [weaponTotals, setWeaponTotals] = useState<Record<number, number>>({})
  const [weaponMaintenance, setWeaponMaintenance] = useState<WeaponMaintenanceSummary>({})
  const [gearCount, setGearCount] = useState(0)
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep | null>(null)
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(isOnboardingDismissed)

  useEffect(() => {
    apiFetch('/weapons/gear-summary')
      .then(r => r.ok ? r.json() : null)
      .then((g: WeaponGearSummary | null) => {
        if (!g) return
        const mags = Object.values(g.magazinesByWeaponId ?? {}).reduce((s, arr) => s + arr.length, 0)
        const accs = Object.values(g.accessoriesByWeaponId ?? {}).reduce((s, arr) => s + arr.length, 0) + (g.unassignedAccessories?.length ?? 0)
        setGearCount(mags + accs)
      })
      .catch(() => {})
  }, [txRefreshKey, weapons])

  // Derive the current CaliberGroup from live inventory so balance cards stay
  // up to date whenever loadInventory() resolves after a quick action.
  const viewingCaliber = useMemo<CaliberGroup | null>(() => {
    if (!viewingCaliberName) return null
    const items = inventory.filter(i => i.caliber === viewingCaliberName)
    if (items.length === 0) return null
    return {
      caliber: viewingCaliberName,
      items,
      totalBalance: items.reduce((sum, i) => sum + i.balance, 0),
    }
  }, [viewingCaliberName, inventory])

  const viewingWeapon = viewingWeaponId != null
    ? weapons.find(w => w.id === viewingWeaponId) ?? null
    : null

  const ammoGroups = useMemo<CaliberGroup[]>(() => {
    const map = new Map<string, InventoryItem[]>()
    for (const item of inventory) {
      const arr = map.get(item.caliber) ?? []
      arr.push(item)
      map.set(item.caliber, arr)
    }
    return [...map.entries()].map(([caliber, items]) => ({
      caliber, items, totalBalance: items.reduce((sum, i) => sum + i.balance, 0),
    }))
  }, [inventory])

  const ammoCalibers = useMemo(
    () => [...new Set(inventory.map(i => i.caliber).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [inventory],
  )
  const ammoBrands = useMemo(
    () => [...new Set(inventory.map(i => i.brand).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b)),
    [inventory],
  )

  const filteredAmmoGroups = useMemo<CaliberGroup[]>(() => {
    const q = ammoSearch.trim().toLowerCase()
    const groups: CaliberGroup[] = []
    for (const group of ammoGroups) {
      if (ammoCaliber !== 'all' && group.caliber !== ammoCaliber) continue
      const items = group.items.filter(item => {
        if (ammoBrand !== 'all' && (item.brand ?? '') !== ammoBrand) return false
        if (!q) return true
        const haystack = [item.caliber, item.name, item.brand, item.grain != null ? `${item.grain}gr` : '', item.grain != null ? String(item.grain) : '']
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        return haystack.includes(q)
      })
      if (items.length === 0) continue
      const totalBalance = items.reduce((sum, i) => sum + i.balance, 0)
      if (ammoStock === 'in' && totalBalance <= 0) continue
      if (ammoStock === 'low' && (totalBalance <= 0 || totalBalance > 199)) continue
      if (ammoStock === 'empty' && totalBalance !== 0) continue
      groups.push({ caliber: group.caliber, items, totalBalance })
    }
    groups.sort((a, b) => {
      if (ammoSort === 'caliber') return a.caliber.localeCompare(b.caliber)
      if (ammoSort === 'stock') return a.totalBalance - b.totalBalance
      return b.totalBalance - a.totalBalance
    })
    return groups
  }, [ammoGroups, ammoSearch, ammoStock, ammoCaliber, ammoBrand, ammoSort])

  const clearAmmoFilters = () => {
    setAmmoSearch('')
    setAmmoStock('all')
    setAmmoCaliber('all')
    setAmmoBrand('all')
  }

  const loadInventory = useCallback(async () => {
    setInventoryLoading(true)
    const safeJson = async (res: Response, fallback: unknown) => {
      if (!res.ok) return fallback
      try { return await res.json() } catch { return fallback }
    }
    const [invRes, typesRes, weaponsRes] = await Promise.all([
      apiFetch('/ammo/inventory'),
      apiFetch('/ammo/types'),
      apiFetch('/weapons'),
    ])
    setInventory(await safeJson(invRes, []))
    setAmmoTypes(await safeJson(typesRes, []))
    setWeapons(await safeJson(weaponsRes, []))
    setInventoryLoading(false)
  }, [])

  useEffect(() => { loadInventory() }, [loadInventory])

  useEffect(() => {
    let cancelled = false
    apiFetch('/weapons/firing-summary')
      .then(r => r.ok ? r.json() : [])
      .then((arr: { weaponId: number; totalRounds: number }[]) => {
        if (cancelled) return
        const m: Record<number, number> = {}
        for (const t of arr) m[t.weaponId] = t.totalRounds
        setWeaponTotals(m)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [weapons.length])

  useEffect(() => {
    if (weapons.length === 0) { setWeaponMaintenance({}); return }
    let cancelled = false
    apiFetch('/weapons/maintenance-summary')
      .then(r => r.ok ? r.json() : {})
      .then((summary: WeaponMaintenanceSummary) => {
        if (!cancelled) setWeaponMaintenance(summary ?? {})
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [weapons])

  const confirmDialog = useConfirm()
  const [vaultAccessories, setVaultAccessories] = useState<WeaponAccessory[]>([])

  useEffect(() => {
    if (tab !== 'vault') return
    let cancelled = false
    apiFetch('/weapons/gear')
      .then(r => (r.ok ? r.json() : null))
      .then((summary: WeaponGearSummary | null) => {
        if (cancelled || !summary) return
        const all: WeaponAccessory[] = [
          ...Object.values(summary.accessoriesByWeaponId ?? {}).flat(),
          ...(summary.unassignedAccessories ?? []),
        ]
        setVaultAccessories(all)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [tab])

  const handleActionSuccess = () => {
    setActiveAction(null)
    loadInventory()
    setTxRefreshKey(k => k + 1)
  }

  // Reload a staged pack into the wizard at the review step ("reload it and
  // hit start"). Falls back to the Range tab if the pack won't load.
  const reviewPack = async (id: number) => {
    const res = await apiFetch(`/ammo/range-days/${id}`)
    if (!res.ok) { go({ tab: 'range', caliber: null, weaponId: null, ammoId: null }); return }
    onEditStaged(packDetailToInit(id, await res.json()))
  }

  const handleAddAmmo = async (rows: AddAmmoRow[], note: string) => {
    for (const r of rows) {
      if (r.kind === 'existing') {
        await apiFetch('/ammo/transactions', {
          method: 'POST',
          body: JSON.stringify({
            type: 'acquisition',
            occurredAt: new Date().toISOString(),
            note: note || null,
            ...(r.price ? { price: Math.round(Number(r.price) * 100) } : {}),
            entries: [{ ammoTypeId: r.ammoTypeId, quantity: r.quantity }],
          }),
        })
      } else {
        const res = await apiFetch('/ammo/types', {
          method: 'POST',
          body: JSON.stringify({
            name: r.name,
            caliber: r.caliber,
            ...(r.brand ? { brand: r.brand } : {}),
            ...(r.grain ? { grain: Number(r.grain) } : {}),
          }),
        })
        if (!res.ok) continue
        const t = await res.json()
        await apiFetch('/ammo/transactions', {
          method: 'POST',
          body: JSON.stringify({
            type: 'acquisition',
            occurredAt: new Date().toISOString(),
            note: note || null,
            ...(r.price ? { price: Math.round(Number(r.price) * 100) } : {}),
            entries: [{ ammoTypeId: t.id, quantity: r.quantity }],
          }),
        })
      }
    }
    handleActionSuccess()
  }

  const handleRangeDayStart = (session: RangeDaySession) => {
    setActiveAction(null)
    onRangeDayStart(session)
  }

  const gunsDue = useMemo(
    () => countWeaponsMaintenanceDue(weapons, weaponTotals, weaponMaintenance),
    [weapons, weaponTotals, weaponMaintenance],
  )

  const totalAmmoRounds = useMemo(
    () => inventory.reduce((sum, i) => sum + i.balance, 0),
    [inventory],
  )
  const maxAmmoGroupBalance = useMemo(
    () => Math.max(500, ...ammoGroups.map(g => g.totalBalance)),
    [ammoGroups],
  )

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      <header className="border-b border-[var(--border)] bg-[var(--glass)] backdrop-blur-md sticky top-0 z-10">
        <div className="mx-auto max-w-6xl flex items-center justify-between px-4 sm:px-6 h-14 sm:h-16">
          <button
            type="button"
            onClick={() => {
              setActiveAction(null)
              go({ tab: 'home', caliber: null, weaponId: null, ammoId: null })
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
            className="flex items-center gap-2 text-lg sm:text-xl font-bold tracking-tight text-[var(--fg)] cursor-pointer hover:opacity-80 active:scale-[0.98] transition-[opacity,transform]"
            aria-label="Go to Home"
          >
            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            <span>ay-armory</span>
          </button>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button onClick={() => go({ tab: 'tools', caliber: null, weaponId: null, ammoId: null })} title="Apps, Labs & Calculators"
              className={`h-8 sm:h-9 px-3 sm:px-3.5 rounded-full border font-mono text-[11px] font-semibold uppercase tracking-[0.03em] cursor-pointer transition-colors ${
                tab === 'tools'
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--well)]'
              }`}>
              Apps
            </button>
            <AccountMenu
              email={user.email}
              firstName={user.firstName}
              theme={theme}
              backupActive={tab === 'backup'}
              onToggleTheme={onToggleTheme}
              onOpenBackup={() => go({ tab: 'backup', caliber: null, weaponId: null, ammoId: null })}
              onLogout={onLogout}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 sm:pt-8 pb-32">
        {tab === 'home' && viewingWeaponId == null && viewingCaliberName == null && (
          <div className="mb-5">
            <p className="recon-micro mb-1">AY-ARMORY · 01 // OVERVIEW</p>
            <h2 className="text-2xl font-bold tracking-tight text-[var(--fg)]">
              Welcome{user.firstName ? `, ${user.firstName}` : ''}
            </h2>
          </div>
        )}

        {recapPackId != null && (
          <PackRecapSheet
            packId={recapPackId}
            hasActive={activeSession != null}
            onStarted={s => { setRecapPackId(null); onRangeDayStart(s) }}
            onClose={() => setRecapPackId(null)}
            onEdit={init => { setRecapPackId(null); onEditStaged(init) }}
          />
        )}

        {tab === 'home' && (
          viewingWeapon ? (
            <div key={`weapon-${viewingWeapon.id}`} className="anim-push">
              <WeaponDetailView
                weaponId={viewingWeapon.id}
                weapons={weapons}
                onBack={() => go({ weaponId: null })}
                onRefresh={loadInventory}
              />
            </div>
          ) : viewingCaliber ? (
            <div key={`caliber-${viewingCaliber.caliber}`} className="anim-push">
              <CaliberDetailView
                group={viewingCaliber}
                refreshKey={txRefreshKey}
                onChanged={handleActionSuccess}
                onBack={() => go({ caliber: null, ammoId: null })}
                onWeaponClick={id => go({ weaponId: id })}
                viewingItemId={viewingAmmoId}
                onViewItem={(id: number | null) => go({ ammoId: id })}
              />
            </div>
          ) : inventoryLoading ? (
            <div className="space-y-3" aria-label="Loading inventory">
              <div className="grid grid-cols-2 gap-2">
                <div className="h-[76px] rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
                <div className="h-[76px] rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
              </div>
              <div className="h-36 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
              <div className="grid grid-cols-2 gap-2">
                <div className="h-24 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
                <div className="h-24 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/70 animate-pulse" />
              </div>
            </div>
          ) : (
            <div key="home">
              {!onboardingDismissed && (
                <OnboardingHomeCard
                  weaponsCount={weapons.length}
                  gearCount={gearCount}
                  ammoCount={inventory.length}
                  hasSchedule={Object.values(weaponMaintenance).some(m => (m?.schedules?.length ?? 0) > 0)}
                  onStartWizard={step => setOnboardingStep(step)}
                  onRestoreBackup={() => go({ tab: 'backup', caliber: null, weaponId: null, ammoId: null })}
                  onDismiss={() => { dismissOnboarding(); setOnboardingDismissed(true) }}
                />
              )}
              <InventoryDashboard
                inventory={inventory}
                ammoTypes={ammoTypes}
                weapons={weapons}
                totals={weaponTotals}
                maintenance={weaponMaintenance}
                activeSession={activeSession}
                stagedPacks={stagedPacks}
                lastEnded={lastEnded}
                pastCount={pastCount}
                sessionDates={sessionDates}
                onResume={onResumeRangeDay}
                onStartPack={setRecapPackId}
                onReviewPacks={reviewPack}
                onViewRange={() => go({ tab: 'range', caliber: null, weaponId: null, ammoId: null })}
                onViewBackup={() => go({ tab: 'backup', caliber: null, weaponId: null, ammoId: null })}
                onCaliberClick={g => go({ caliber: g.caliber })}
                onWeaponClick={id => go({ weaponId: id })}
                onViewAmmo={() => go({ tab: 'ammo', caliber: null, weaponId: null, ammoId: null })}
                onViewWeapons={() => go({ tab: 'guns', caliber: null, weaponId: null, ammoId: null })}
              />
            </div>
          )
        )}

        {tab === 'ammo' && (
          viewingCaliber ? (
            <div key={`caliber-${viewingCaliber.caliber}`} className="anim-push">
              <CaliberDetailView
                group={viewingCaliber}
                refreshKey={txRefreshKey}
                onChanged={handleActionSuccess}
                onBack={() => go({ caliber: null, ammoId: null })}
                onWeaponClick={id => go({ weaponId: id })}
                viewingItemId={viewingAmmoId}
                onViewItem={(id: number | null) => go({ ammoId: id })}
              />
            </div>
          ) : (
            <div key="ammo" className="anim-stagger-children">
              <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
                <div>
                  <p className="recon-micro mb-1">03 // INVENTORY</p>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-2xl font-bold tracking-tight text-[var(--fg)]">Ammunition</h2>
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.04em] px-2.5 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)] tabular-nums">
                      {totalAmmoRounds.toLocaleString()} RDS
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPpr(true)}
                    title="Price Per Round Calculator"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] px-3.5 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] cursor-pointer hover:border-[var(--accent)]/60 hover:text-[var(--accent)] transition-colors"
                  >
                    PPR Calc
                  </button>
                  <button
                    onClick={() => setActiveAction(activeAction === 'acquire' ? null : 'acquire')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.04em] cursor-pointer hover:opacity-90 active:scale-[0.98] transition"
                  >
                    + Add Ammo
                  </button>
                </div>
              </div>
              {activeAction === 'acquire' && (
                <div className="mb-6">
                  <AddAmmoModal
                    ammoTypes={ammoTypes}
                    caption="Adds to your inventory."
                    onSubmit={handleAddAmmo}
                    onClose={() => setActiveAction(null)}
                  />
                </div>
              )}
              {inventoryLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-label="Loading inventory">
                  <div className="h-36 rounded-2xl bg-[var(--card)] border border-[var(--border)] animate-pulse" />
                  <div className="h-36 rounded-2xl bg-[var(--card)] border border-[var(--border)] animate-pulse" />
                  <div className="h-36 rounded-2xl bg-[var(--card)] border border-[var(--border)] animate-pulse hidden lg:block" />
                </div>
              ) : inventory.length === 0 ? (
                <>
                  <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center">
                    <p className="text-[var(--muted)] mb-4">No ammo types yet — add some to get started.</p>
                    <button
                      onClick={() => setActiveAction(activeAction === 'new-type' ? null : 'new-type')}
                      className={`rounded-full font-mono text-[11px] font-bold uppercase tracking-[0.04em] px-4 py-2 transition-opacity cursor-pointer ${activeAction === 'new-type' ? 'bg-[var(--well)] text-[var(--fg)] border border-[var(--border)]' : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90'}`}
                    >
                      {activeAction === 'new-type' ? 'Cancel' : '+ New Ammo Type'}
                    </button>
                  </div>
                  {activeAction === 'new-type' && (
                    <QuickForm title="New Ammo Type" onClose={() => setActiveAction(null)}>
                      <NewTypeForm onSuccess={handleActionSuccess} onClose={() => setActiveAction(null)} />
                    </QuickForm>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="relative min-w-0 flex-1">
                        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[var(--subtle)]">
                          <SearchIcon />
                        </span>
                        <input
                          type="text"
                          value={ammoSearch}
                          onChange={e => setAmmoSearch(e.target.value)}
                          placeholder="Search caliber, type, brand, grain"
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--well)] py-2 pl-9 pr-3 text-sm text-[var(--fg)] placeholder:text-[var(--subtle)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                        />
                      </div>
                      <ViewToggle value={ammoView} onChange={setAmmoView} />
                    </div>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                      <div className="inline-flex flex-wrap items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--well)] p-0.5" role="group" aria-label="Stock status">
                        {(['all', 'in', 'low', 'empty'] as const).map(status => {
                          const active = ammoStock === status
                          return (
                            <button
                              key={status}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setAmmoStock(status)}
                              className={`px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-[0.03em] rounded-full cursor-pointer transition-colors ${active ? 'bg-[var(--card)] text-[var(--fg)]' : 'text-[var(--muted)] hover:text-[var(--fg)]'}`}
                            >
                              {status === 'all' ? 'All' : status === 'in' ? 'In Stock' : status === 'low' ? 'Low' : 'Empty'}
                            </button>
                          )
                        })}
                      </div>
                      <select aria-label="Filter by caliber" value={ammoCaliber} onChange={e => setAmmoCaliber(e.target.value)} className={FILTER_SELECT_CLASS}>
                        <option value="all">All calibers</option>
                        {ammoCalibers.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                      {ammoBrands.length > 1 && (
                        <select aria-label="Filter by brand" value={ammoBrand} onChange={e => setAmmoBrand(e.target.value)} className={FILTER_SELECT_CLASS}>
                          <option value="all">All brands</option>
                          {ammoBrands.map(b => <option key={b} value={b}>{b}</option>)}
                        </select>
                      )}
                      <select aria-label="Sort ammo" value={ammoSort} onChange={e => setAmmoSort(e.target.value as 'rounds' | 'caliber' | 'stock')} className={FILTER_SELECT_CLASS}>
                        <option value="rounds">Most Rounds</option>
                        <option value="caliber">Caliber A–Z</option>
                        <option value="stock">Lowest Stock</option>
                      </select>
                    </div>
                  </div>

                  {filteredAmmoGroups.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--card)] p-10 text-center">
                      <p className="mb-4 text-sm text-[var(--muted)]">No ammo matches your filters.</p>
                      <button onClick={clearAmmoFilters} className="rounded-full font-mono text-[11px] font-bold uppercase tracking-[0.04em] px-4 py-2 bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 transition-opacity cursor-pointer">
                        Clear filters
                      </button>
                    </div>
                  ) : ammoView === 'list' ? (
                    <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
                      <div className="divide-y divide-[var(--border)]">
                        {filteredAmmoGroups.map(group => {
                          const brands = [...new Set(group.items.map(i => i.brand).filter((b): b is string => !!b))]
                          const grains = [...new Set(group.items.map(i => i.grain).filter((g): g is number => g != null))]
                          const previewParts: string[] = []
                          if (brands.length > 0) previewParts.push(brands.slice(0, 3).join(' · ') + (brands.length > 3 ? ` +${brands.length - 3}` : ''))
                          if (grains.length > 0) previewParts.push(grains.slice(0, 3).map(g => `${g}gr`).join(', ') + (grains.length > 3 ? '…' : ''))
                          const isEmpty = group.totalBalance <= 0
                          const isLow = !isEmpty && group.totalBalance < 200
                          const pct = isEmpty ? 0 : Math.min(100, Math.max(6, Math.round((group.totalBalance / maxAmmoGroupBalance) * 100)))
                          const barTone = isEmpty ? 'bg-[var(--danger)]' : isLow ? 'bg-[var(--warn)]' : 'bg-[var(--accent)]'
                          return (
                            <button
                              key={group.caliber}
                              type="button"
                              onClick={() => go({ caliber: group.caliber })}
                              className="block w-full px-4 py-3.5 text-left transition-colors hover:bg-[var(--well)]/60 cursor-pointer focus:outline-none focus-visible:bg-[var(--well)]/60"
                            >
                              <div className="flex items-baseline justify-between gap-3">
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                  <span className="truncate text-[15px] font-bold text-[var(--fg)]">{group.caliber}</span>
                                  <span className="recon-micro shrink-0">
                                    {String(group.items.length).padStart(2, '0')} {group.items.length === 1 ? 'TYPE' : 'TYPES'}
                                  </span>
                                  {isEmpty && (
                                    <span className="font-mono text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
                                      EMPTY
                                    </span>
                                  )}
                                  {isLow && (
                                    <span className="font-mono text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--warn-soft)] text-[var(--warn)]">
                                      LOW
                                    </span>
                                  )}
                                </div>
                                <div className="shrink-0 font-mono text-lg font-bold leading-tight tabular-nums text-[var(--fg)]">
                                  {group.totalBalance.toLocaleString()}{' '}
                                  <span className="text-[10.5px] font-medium text-[var(--muted)]">RDS</span>
                                </div>
                              </div>
                              <div className="mt-2 h-[5px] rounded-full bg-[var(--well)] overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-[width] duration-300 ${barTone}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="mt-1.5 flex items-center justify-between gap-2">
                                <span className="truncate text-[11px] text-[var(--muted)]">
                                  {previewParts.length > 0 ? previewParts.join(' · ') : 'Tap for caliber details'}
                                </span>
                                <span className="recon-micro shrink-0">DETAILS ›</span>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {filteredAmmoGroups.map(group => {
                        const brands = [...new Set(group.items.map(i => i.brand).filter((b): b is string => !!b))]
                        const grains = [...new Set(group.items.map(i => i.grain).filter((g): g is number => g != null))]
                        const previewParts: string[] = []
                        if (brands.length > 0) previewParts.push(brands.slice(0, 2).join(' · ') + (brands.length > 2 ? ` +${brands.length - 2}` : ''))
                        if (grains.length > 0) previewParts.push(grains.slice(0, 3).map(g => `${g}gr`).join(', '))
                        const isEmpty = group.totalBalance <= 0
                        const isLow = !isEmpty && group.totalBalance < 200
                        const pct = isEmpty ? 0 : Math.min(100, Math.max(6, Math.round((group.totalBalance / maxAmmoGroupBalance) * 100)))
                        const barTone = isEmpty ? 'bg-[var(--danger)]' : isLow ? 'bg-[var(--warn)]' : 'bg-[var(--accent)]'
                        return (
                          <div key={group.caliber} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden flex flex-col hover:border-[var(--subtle)] transition-colors">
                            <button
                              type="button"
                              onClick={() => go({ caliber: group.caliber })}
                              className="flex-1 p-4 text-left hover:bg-[var(--well)]/40 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[15px] font-bold text-[var(--fg)] truncate">{group.caliber}</p>
                                {isEmpty ? (
                                  <span className="shrink-0 font-mono text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
                                    EMPTY
                                  </span>
                                ) : isLow ? (
                                  <span className="shrink-0 font-mono text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--warn-soft)] text-[var(--warn)]">
                                    LOW
                                  </span>
                                ) : (
                                  <span className="recon-micro shrink-0">
                                    {String(group.items.length).padStart(2, '0')} {group.items.length === 1 ? 'TYPE' : 'TYPES'}
                                  </span>
                                )}
                              </div>
                              <p className="font-mono text-2xl font-bold tabular-nums text-[var(--fg)] mt-2.5">
                                {group.totalBalance.toLocaleString()}{' '}
                                <span className="text-[10.5px] font-medium text-[var(--muted)]">RDS</span>
                              </p>
                              <div className="mt-2.5 h-[5px] rounded-full bg-[var(--well)] overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-[width] duration-300 ${barTone}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <p className="text-[11px] text-[var(--muted)] truncate mt-2">
                                {previewParts.length > 0 ? previewParts.join(' · ') : 'Tap for caliber details'}
                              </p>
                            </button>
                            <div className="flex border-t border-[var(--border)] divide-x divide-[var(--border)]">
                              <button
                                type="button"
                                onClick={() => setActiveAction('adjust')}
                                className="flex-1 py-2.5 px-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:bg-[var(--well)] hover:text-[var(--fg)] transition-colors cursor-pointer"
                              >
                                Adjust
                              </button>
                              <button
                                type="button"
                                onClick={() => go({ caliber: group.caliber })}
                                className="flex-1 py-2.5 px-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:bg-[var(--well)] hover:text-[var(--fg)] transition-colors cursor-pointer"
                              >
                                History
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 mt-5">
                    <button
                      onClick={() => setActiveAction(activeAction === 'expend' ? null : 'expend')}
                      className={`px-3 py-1.5 rounded-full font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] border cursor-pointer transition-colors ${activeAction === 'expend' ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]' : 'bg-[var(--card)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)] hover:bg-[var(--well)]'}`}
                    >
                      - Expend
                    </button>
                    <button
                      onClick={() => setActiveAction(activeAction === 'adjust' ? null : 'adjust')}
                      className={`px-3 py-1.5 rounded-full font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] border cursor-pointer transition-colors ${activeAction === 'adjust' ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]' : 'bg-[var(--card)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)] hover:bg-[var(--well)]'}`}
                    >
                      Adjust
                    </button>
                    <button
                      onClick={() => setActiveAction(activeAction === 'new-type' ? null : 'new-type')}
                      className={`px-3 py-1.5 rounded-full font-mono text-[10.5px] font-semibold uppercase tracking-[0.04em] border cursor-pointer transition-colors ${activeAction === 'new-type' ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]' : 'bg-[var(--card)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)] hover:bg-[var(--well)]'}`}
                    >
                      + New Type
                    </button>
                  </div>
                  {activeAction === 'expend' && ammoTypes.length > 0 && (
                    <QuickForm title="Record Expenditure" onClose={() => setActiveAction(null)}>
                      <ExpendForm ammoTypes={ammoTypes} onSuccess={handleActionSuccess} onClose={() => setActiveAction(null)} />
                    </QuickForm>
                  )}
                  {activeAction === 'expend' && ammoTypes.length === 0 && (
                    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 mt-4">
                      <p className="text-sm text-[var(--muted)]">Create an ammo type first.</p>
                    </div>
                  )}
                  {activeAction === 'adjust' && ammoTypes.length > 0 && (
                    <QuickForm title="Adjust Inventory" onClose={() => setActiveAction(null)}>
                      <AdjustForm ammoTypes={ammoTypes} onSuccess={handleActionSuccess} onClose={() => setActiveAction(null)} />
                    </QuickForm>
                  )}
                  {activeAction === 'new-type' && (
                    <QuickForm title="New Ammo Type" onClose={() => setActiveAction(null)}>
                      <NewTypeForm onSuccess={handleActionSuccess} onClose={() => setActiveAction(null)} />
                    </QuickForm>
                  )}
                  <details className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
                    <summary className="px-4 py-3 font-mono text-xs font-semibold uppercase tracking-[0.04em] text-[var(--fg)] cursor-pointer list-none flex items-center justify-between hover:bg-[var(--well)]/50 transition-colors">
                      <span>Manage types · {ammoTypes.length}</span>
                      <span className="text-[var(--subtle)]">›</span>
                    </summary>
                    <div className="px-4 pb-4 border-t border-[var(--border)] pt-4">
                      <AmmoTypeManager ammoTypes={ammoTypes} onRefresh={loadInventory} />
                    </div>
                  </details>
                </>
              )}
            </div>
          )
        )}

        {tab === 'guns' && (
          viewingWeapon ? (
            <div key={`weapon-${viewingWeapon.id}`} className="anim-push">
              <WeaponDetailView
                weaponId={viewingWeapon.id}
                weapons={weapons}
                onBack={() => go({ weaponId: null })}
                onRefresh={loadInventory}
              />
            </div>
          ) : (
            <div key="guns" className="space-y-4">
              <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1" role="tablist" aria-label="Armory sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={true}
                  onClick={() => go({ tab: 'guns', caliber: null, weaponId: null, ammoId: null })}
                  className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer transition-colors"
                >
                  Armory
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  onClick={() => go({ tab: 'vault', caliber: null, weaponId: null, ammoId: null })}
                  className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer transition-colors"
                >
                  Docs &amp; Vault
                </button>
              </div>
              <WeaponManager weapons={weapons} onRefresh={loadInventory} onWeaponClick={id => go({ weaponId: id })} />
            </div>
          )
        )}

        {tab === 'range' && (
          <div key="range" className="flex flex-col gap-6 anim-stagger-children">
            <div className="inline-flex w-fit items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1" role="tablist" aria-label="Range sections">
              <button
                type="button"
                role="tab"
                aria-selected={true}
                onClick={() => go({ tab: 'range', caliber: null, weaponId: null, ammoId: null })}
                className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer transition-colors"
              >
                Sessions
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => go({ tab: 'ranges', caliber: null, weaponId: null, ammoId: null })}
                className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer transition-colors"
              >
                Saved Ranges
              </button>
            </div>
            <section>
              <RangeDaysTab onPack={onPackRangeDay} onEdit={onEditStaged} onRecap={setRecapPackId} hasActive={activeSession != null} refreshKey={txRefreshKey} onChanged={() => setTxRefreshKey(k => k + 1)} />
            </section>
            <section>
              <h3 className="text-sm font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-3">History</h3>
              <TransactionHistory ammoTypes={ammoTypes} />
            </section>
          </div>
        )}

        {tab === 'backup' && (
          <div key="backup" className="anim-push">
            <button onClick={() => go({ tab: 'home', caliber: null, weaponId: null, ammoId: null })} className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer mb-4">← Back to Home</button>
            <ExportImportTab onImported={loadInventory} />
          </div>
        )}

        {tab === 'tools' && (
          <div key="tools" className="anim-push">
            <button onClick={() => go({ tab: 'home', caliber: null, weaponId: null, ammoId: null })} className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer mb-4">← Back to Home</button>
            <AppsHub
              onOpenPpr={() => setShowPpr(true)}
              onOpenBackup={() => go({ tab: 'backup', caliber: null, weaponId: null, ammoId: null })}
              onOpenVault={() => go({ tab: 'vault', caliber: null, weaponId: null, ammoId: null })}
              onOpenRanges={() => go({ tab: 'ranges', caliber: null, weaponId: null, ammoId: null })}
            />
          </div>
        )}

        {tab === 'ranges' && (
          <div key="ranges" className="space-y-4 anim-push">
            <div className="inline-flex w-fit items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1" role="tablist" aria-label="Range sections">
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => go({ tab: 'range', caliber: null, weaponId: null, ammoId: null })}
                className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer transition-colors"
              >
                Sessions
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={true}
                onClick={() => go({ tab: 'ranges', caliber: null, weaponId: null, ammoId: null })}
                className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer transition-colors"
              >
                Saved Ranges
              </button>
            </div>
            <RangesHubPage
              ranges={savedRanges}
              loading={rangesLoading}
              onReload={loadSavedRanges}
              onBack={() => go({ tab: 'range', caliber: null, weaponId: null, ammoId: null })}
              onStartRangeDayAt={(r) =>
                onEditStaged({
                  rangeId: r.id,
                  note: r.name,
                  weaponIds: [],
                  ammo: [],
                  rangeGear: null,
                })
              }
            />
          </div>
        )}

        {tab === 'vault' && (
          <div key="vault" className="space-y-4 anim-push">
            <div className="inline-flex w-fit items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1" role="tablist" aria-label="Armory sections">
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => go({ tab: 'guns', caliber: null, weaponId: null, ammoId: null })}
                className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer transition-colors"
              >
                Armory
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={true}
                onClick={() => go({ tab: 'vault', caliber: null, weaponId: null, ammoId: null })}
                className="px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold uppercase tracking-[0.04em] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer transition-colors"
              >
                Docs &amp; Vault
              </button>
            </div>
            <DocumentsVaultPage
              weapons={weapons}
              accessories={vaultAccessories}
              onBack={() => go({ tab: 'guns', caliber: null, weaponId: null, ammoId: null })}
              onWeaponClick={(id) => go({ tab: 'guns', weaponId: id, caliber: null, ammoId: null })}
              confirmDialog={confirmDialog}
            />
          </div>
        )}
      </main>
      <BottomTabBar
        tab={tab}
        activeSession={activeSession}
        stagedCount={stagedPacks.length}
        cleaningDue={gunsDue}
        onGo={(t) => { setActiveAction(null); go({ tab: t, caliber: null, weaponId: null, ammoId: null }) }}
        onStart={() => { if (stagedPacks.length > 0) setRecapPackId(stagedPacks[0].id); else onStartRangeDay() }}
        onResume={onResumeRangeDay}
      />
      {showPpr && <PprCalculatorModal onClose={() => setShowPpr(false)} />}
      {onboardingStep != null && (
        <OnboardingWizard
          initialStep={onboardingStep}
          existingWeapons={weapons}
          apiFetch={apiFetch}
          onClose={() => { setOnboardingStep(null); loadInventory(); setTxRefreshKey(k => k + 1) }}
          onCompleted={() => { setOnboardingStep(null); setOnboardingDismissed(true); loadInventory(); setTxRefreshKey(k => k + 1) }}
        />
      )}
    </div>
  )
}

// ── Auth View ─────────────────────────────────────────────────────────────

function AuthView({ onLogin }: { onLogin: (user: User, token: string) => void }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const toggleMode = () => {
    setMode(m => (m === 'signin' ? 'signup' : 'signin'))
    setError('')
    setConfirmPassword('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setError('')
    if (mode === 'signup') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters')
        return
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match')
        return
      }
    }
    setSubmitting(true)
    const endpoint = mode === 'signin' ? '/auth/login' : '/auth/signup'
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      let data: { error?: string; user?: User; token?: string }
      try { data = await res.json() } catch { setError(`Server error (${res.status})`); return }
      if (!res.ok) { setError(data.error || 'Something went wrong'); return }
      onLogin(data.user!, data.token!)
    } catch (err) {
      setError(err instanceof TypeError ? 'Failed to connect to server' : 'Unknown error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex items-center justify-center min-h-screen px-4 bg-neutral-50 dark:bg-neutral-950">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-4 max-w-sm w-full rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 sm:p-8 shadow-sm"
      >
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">ay-armory</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            {mode === 'signin' ? 'Sign in to your armory' : 'Create your account'}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="auth-email" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            required
            onChange={e => setEmail(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-900/20 dark:focus:ring-white/25"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="auth-password" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
            Password
          </label>
          <div className="relative">
            <input
              id="auth-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              placeholder="Password"
              value={password}
              required
              minLength={mode === 'signup' ? 8 : undefined}
              onChange={e => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 pr-16 text-sm rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-900/20 dark:focus:ring-white/25"
            />
            <button
              type="button"
              onClick={() => setShowPassword(s => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 px-2 py-1 text-xs font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          {mode === 'signup' && (
            <p className="text-[11px] text-neutral-400 dark:text-neutral-500">Use at least 8 characters.</p>
          )}
        </div>

        {mode === 'signup' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="auth-confirm-password" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Confirm Password
            </label>
            <input
              id="auth-confirm-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Confirm password"
              value={confirmPassword}
              required
              onChange={e => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-900/20 dark:focus:ring-white/25"
            />
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 w-full text-sm font-semibold px-6 py-2.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 cursor-pointer hover:opacity-85 disabled:opacity-50 transition-opacity"
        >
          {submitting
            ? (mode === 'signin' ? 'Signing in…' : 'Creating account…')
            : (mode === 'signin' ? 'Sign In' : 'Sign Up')}
        </button>

        <button
          type="button"
          onClick={toggleMode}
          disabled={submitting}
          className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 disabled:opacity-50 cursor-pointer transition-colors"
        >
          {mode === 'signin' ? "Don't have an account? Sign Up" : 'Already have an account? Sign In'}
        </button>
      </form>
    </div>
  )
}

// ── App root ──────────────────────────────────────────────────────────────

const APP_TABS = ['home', 'range', 'ammo', 'guns', 'backup', 'tools', 'vault', 'ranges'] as const
type TabKey = typeof APP_TABS[number]

// Legacy top-tab hashes map onto the 5 bottom tabs (openGym-style:
// sub-pages keep their parent lit, e.g. backup lights Home).
const LEGACY_TAB_MAP: Record<string, TabKey> = {
  inventory: 'home',
  'range-days': 'range',
  history: 'range',
  ammo: 'ammo',
  types: 'ammo',
  weapons: 'guns',
  home: 'home',
  range: 'range',
  guns: 'guns',
  backup: 'backup',
  tools: 'tools',
  apps: 'tools',
  vault: 'vault',
  documents: 'vault',
  ranges: 'ranges',
}

function encodeRoute(r: { tab: string; caliber: string | null; weaponId: number | null; ammoId: number | null }): string {
  const tab = LEGACY_TAB_MAP[r.tab] ?? 'home'
  let h = '#/' + tab
  if ((tab === 'guns') && r.weaponId != null) return h + '/' + r.weaponId
  if (r.caliber) h += '/' + encodeURIComponent(r.caliber)
  if (r.caliber && r.ammoId != null) h += '/' + r.ammoId
  if (r.weaponId != null) h += '/w/' + r.weaponId
  return h
}

function decodeRoute(hash: string): { tab: string; caliber: string | null; weaponId: number | null; ammoId: number | null } {
  const fallback = { tab: 'home', caliber: null, weaponId: null, ammoId: null }
  try {
    const segs = hash.replace(/^#\/?/, '').split('/').filter(s => s.length > 0)
    if (segs.length === 0) return fallback
    const raw = segs[0]
    const mapped = LEGACY_TAB_MAP[raw] ?? null
    if (!mapped) return fallback
    const tab = mapped
    const rest = segs.slice(1)
    let caliber: string | null = null
    let weaponId: number | null = null
    let ammoId: number | null = null
    if (tab === 'guns') {
      if (rest[0] != null && /^\d+$/.test(rest[0])) weaponId = Number(rest[0])
    } else {
      let i = 0
      if (rest[0] != null && rest[0] !== 'w') {
        caliber = decodeURIComponent(rest[0])
        i = 1
      }
      if (caliber != null && rest[i] != null && /^\d+$/.test(rest[i])) {
        ammoId = Number(rest[i])
        i += 1
      }
      if (rest[i] === 'w' && rest[i + 1] != null && /^\d+$/.test(rest[i + 1])) weaponId = Number(rest[i + 1])
    }
    return { tab, caliber, weaponId, ammoId }
  } catch {
    return fallback
  }
}

function AppInner() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeSession, setActiveSession] = useState<RangeDaySession | null>(null)
  const [page, setPage] = useState<'dashboard' | 'range-day' | 'range-day-start' | 'range-day-stage'>('dashboard')
  const [stageInitial, setStageInitial] = useState<StageInitial | null>(null)
  const [ammoTypes, setAmmoTypes] = useState<AmmoType[]>([])
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('ay-armory-theme')
      if (saved === 'light' || saved === 'dark') return saved
    } catch { /* private mode — fall through to system preference */ }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    try { localStorage.setItem('ay-armory-theme', theme) } catch { /* private mode */ }
  }, [theme])

  // On mount, restore session from localStorage
  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) { setLoading(false); return }

    fetch('/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(res => res.ok ? res.json() : Promise.reject())
      .then(async data => {
        setUser(data.user)
        // Check for active range day session
        const sessRes = await apiFetch('/ammo/range-days')
        if (sessRes.ok) {
          const sessions: RangeDaySession[] = await sessRes.json()
          const active = sessions.find(s => s.startedAt != null && s.endedAt == null)
          if (active) {
            const detailRes = await apiFetch(`/ammo/range-days/${active.id}`)
            if (detailRes.ok) setActiveSession(await detailRes.json())
            else setActiveSession(active)
            setPage('range-day')
          }
        }
        const typesRes = await apiFetch('/ammo/types')
        if (typesRes.ok) setAmmoTypes(await typesRes.json())
      })
      .catch(() => localStorage.removeItem(TOKEN_KEY))
      .finally(() => setLoading(false))
  }, [])

  const handleLogin = (u: User, token: string) => {
    localStorage.setItem(TOKEN_KEY, token)
    setUser(u)
  }

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_KEY)
    evictPhotoCache()
    void clearDocumentOfflineCache()
    setUser(null)
    setActiveSession(null)
    setPage('dashboard')
  }

  const handleRangeDayStart = (session: RangeDaySession) => {
    setActiveSession(session)
    setPage('range-day')
  }

  // Wizard results route by outcome: live sessions enter the live view,
  // staged packs land back on the range-days tab.
  const handleWizardComplete = (s: RangeDaySession) => {
    setStageInitial(null)
    if (s.startedAt != null) {
      setActiveSession(s)
      setPage('range-day')
    } else {
      setPage('dashboard')
      window.location.hash = '#/range-days'
    }
  }

  const handleSessionEnd = () => {
    setActiveSession(null)
    setPage('dashboard')
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen text-neutral-500 dark:text-neutral-400">
        Loading...
      </div>
    )
  }

  if (!user) {
    return <AuthView onLogin={handleLogin} />
  }

  if (page === 'range-day' && activeSession) {
    return (
      <RangeDayView
        session={activeSession}
        ammoTypes={ammoTypes}
        onSessionEnd={handleSessionEnd}
        onBack={() => setPage('dashboard')}
      />
    )
  }

  if (page === 'range-day-stage') {
    return (
      <RangeDayStartWizard
        staged={stageInitial == null}
        initial={stageInitial}
        onComplete={handleWizardComplete}
        onCancel={() => { setStageInitial(null); setPage('dashboard') }}
      />
    )
  }

  if (page === 'range-day-start') {
    return (
      <RangeDayStartWizard
        onComplete={handleWizardComplete}
        onCancel={() => setPage('dashboard')}
      />
    )
  }

  return (
    <DashboardView
      user={user}
      onLogout={handleLogout}
      onRangeDayStart={handleRangeDayStart}
      activeSession={activeSession}
      onResumeRangeDay={() => setPage('range-day')}
      onStartRangeDay={() => setPage('range-day-start')}
      onPackRangeDay={() => { setStageInitial(null); setPage('range-day-stage') }}
      onEditStaged={(init: StageInitial) => { setStageInitial(init); setPage('range-day-stage') }}
      theme={theme}
      onToggleTheme={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
    />
  )
}

function App() {
  return (
    <ConfirmProvider>
      <AppInner />
    </ConfirmProvider>
  )
}

export default App
