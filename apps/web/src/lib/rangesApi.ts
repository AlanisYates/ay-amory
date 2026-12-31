import type { BarcodeFormat } from './barcodeSvg'

export type RangeEnvironment = 'indoor' | 'outdoor' | 'both'
export type RangeBillingCycle = 'monthly' | '6_month' | 'annual' | 'lifetime'

export type SavedRange = {
  id: number
  userId: number
  name: string
  address: string | null
  phone: string | null
  environment: RangeEnvironment
  isHome: boolean
  ruleTags: string[]
  caliberLimits: string | null
  bookingUrl: string | null
  hours: string | null
  notes: string | null
  hasMembership: boolean
  membershipTier: string | null
  memberId: string | null
  barcodeValue: string | null
  barcodeFormat: BarcodeFormat
  billingCycle: RangeBillingCycle | null
  membershipCostCents: number | null
  autoRenew: boolean
  renewalDate: string | null
  waiverExpiresAt: string | null
  perks: string | null
  cardPhotoDocumentId: number | null
  createdAt: string
  updatedAt: string
}

export type SaveRangePayload = {
  name: string
  address?: string | null
  phone?: string | null
  environment?: RangeEnvironment
  isHome?: boolean
  ruleTags?: string[]
  caliberLimits?: string | null
  bookingUrl?: string | null
  hours?: string | null
  notes?: string | null
  hasMembership?: boolean
  membershipTier?: string | null
  memberId?: string | null
  barcodeValue?: string | null
  barcodeFormat?: BarcodeFormat
  billingCycle?: RangeBillingCycle | null
  membershipCostCents?: number | null
  autoRenew?: boolean
  renewalDate?: string | null
  waiverExpiresAt?: string | null
  perks?: string | null
  cardPhotoDocumentId?: number | null
}

export const RANGE_RULE_PRESETS: { key: string; label: string; tone?: 'warn' | 'good' | 'neutral' }[] = [
  { key: 'no_steel_case', label: 'No steel case', tone: 'warn' },
  { key: 'no_green_tip', label: 'No green tip / AP', tone: 'warn' },
  { key: 'brass_only', label: 'Brass case only', tone: 'warn' },
  { key: 'no_shotgun', label: 'No shotgun / slugs only', tone: 'warn' },
  { key: 'lead_free', label: 'Lead-free only', tone: 'warn' },
  { key: 'no_rapid_fire', label: 'No rapid fire', tone: 'neutral' },
  { key: 'nfa_allowed', label: 'NFA allowed', tone: 'good' },
  { key: 'holster_draw_ok', label: 'Holster draw OK', tone: 'good' },
]

export function rangeRuleLabel(tag: string): string {
  const preset = RANGE_RULE_PRESETS.find((r) => r.key === tag)
  if (preset) return preset.label
  return tag.replace(/_/g, ' ')
}

export function rangeRuleTone(tag: string): 'warn' | 'good' | 'neutral' {
  return RANGE_RULE_PRESETS.find((r) => r.key === tag)?.tone ?? 'neutral'
}

export function rangeEnvironmentLabel(env: RangeEnvironment): string {
  if (env === 'outdoor') return 'Outdoor'
  if (env === 'both') return 'Indoor & Outdoor'
  return 'Indoor'
}

export function billingCycleLabel(cycle: RangeBillingCycle | null | undefined): string {
  if (cycle === 'monthly') return 'Monthly'
  if (cycle === '6_month') return '6-Month'
  if (cycle === 'annual') return 'Annual'
  if (cycle === 'lifetime') return 'Lifetime'
  return '—'
}

export function daysUntilDate(iso: string | null | undefined): number | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return null
  return Math.ceil((t - Date.now()) / (24 * 60 * 60 * 1000))
}

export function formatShortUtcDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function effectiveBarcodeValue(range: Pick<SavedRange, 'barcodeValue' | 'memberId'>): string {
  return (range.barcodeValue || range.memberId || '').trim()
}

// ── Soft Ammo-Rule Matcher (never hard-blocks) ───────────────────────────────
export type AmmoLikeForRules = {
  name: string
  caliber: string
  brand?: string | null
  description?: string | null
}

export function checkAmmoAgainstRangeRules(ammo: AmmoLikeForRules, ruleTags: string[]): string[] {
  if (!ruleTags || ruleTags.length === 0) return []
  const hay = `${ammo.name} ${ammo.brand ?? ''} ${ammo.description ?? ''} ${ammo.caliber}`.toLowerCase()
  const warnings: string[] = []

  const hasSteel = /\b(steel|tula|tulamo|wolf|barnaul|bimetal|bi-metal|lacquer|polyformance|monarch steel)\b/i.test(hay) &&
    !/\bwolf\s+gold\b/i.test(hay)
  const hasGreenTip = /\b(green\s*tip|m855|ss109|steel\s*core|penetrator|armor\s*piercing|\bap\b|m855a1)\b/i.test(hay)
  const hasAluminum = /\b(aluminum|aluminium|blazer\s+alum)/i.test(hay)
  const isShotgun = /\b(12\s*ga|20\s*ga|410|16\s*ga|shotgun|buckshot|birdshot)\b/i.test(hay)
  const isSlug = /\bslug\b/i.test(hay)
  const isLeadFree = /\b(lead[- ]?free|frangible|copper\s+solid|tmj|total\s+metal\s+jacket|sintox|cleanfire)\b/i.test(hay)

  if (ruleTags.includes('no_steel_case') && hasSteel) {
    warnings.push('No steel case rule')
  }
  if (ruleTags.includes('brass_only') && (hasSteel || hasAluminum)) {
    warnings.push('Brass case only rule')
  }
  if (ruleTags.includes('no_green_tip') && hasGreenTip) {
    warnings.push('No green tip / AP rule')
  }
  if (ruleTags.includes('no_shotgun') && isShotgun && !isSlug) {
    warnings.push('No shotgun / slugs only rule')
  }
  if (ruleTags.includes('lead_free') && !isLeadFree) {
    warnings.push('Lead-free only range')
  }

  return warnings
}

// ── Offline Pass Cache (localStorage for zero-signal indoor lanes) ───────────
const OFFLINE_RANGES_KEY = 'ay-armory-offline-ranges-v1'

export function cacheRangesOffline(ranges: SavedRange[]): void {
  try {
    localStorage.setItem(OFFLINE_RANGES_KEY, JSON.stringify(ranges))
  } catch {
    // ignore storage quota errors
  }
}

export function getOfflineCachedRanges(): SavedRange[] {
  try {
    const raw = localStorage.getItem(OFFLINE_RANGES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SavedRange[]) : []
  } catch {
    return []
  }
}

// ── API Client ───────────────────────────────────────────────────────────────
const TOKEN_KEY = 'ay-armory-token'

function authHeaders(): HeadersInit {
  const token = localStorage.getItem(TOKEN_KEY)
  return token
    ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    : { 'Content-Type': 'application/json' }
}

export async function listRanges(): Promise<SavedRange[]> {
  try {
    const res = await fetch('/ranges', { headers: authHeaders() })
    if (!res.ok) throw new Error(`Failed to load ranges (${res.status})`)
    const data = (await res.json()) as SavedRange[]
    cacheRangesOffline(data)
    return data
  } catch (err) {
    const cached = getOfflineCachedRanges()
    if (cached.length > 0) return cached
    throw err
  }
}

export async function createRange(payload: SaveRangePayload): Promise<SavedRange> {
  const res = await fetch('/ranges', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || `Failed to create range (${res.status})`)
  return data as SavedRange
}

export async function updateRange(id: number, payload: Partial<SaveRangePayload>): Promise<SavedRange> {
  const res = await fetch(`/ranges/${id}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || `Failed to update range (${res.status})`)
  return data as SavedRange
}

export async function deleteRange(id: number): Promise<void> {
  const res = await fetch(`/ranges/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  })
  if (!res.ok && res.status !== 204) {
    const data = await res.json().catch(() => ({}))
    throw new Error((data as { error?: string }).error || `Failed to delete range (${res.status})`)
  }
}
