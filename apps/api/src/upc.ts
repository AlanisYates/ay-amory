export type UpcParsedSuggestion = {
  rawTitle: string | null
  name: string | null
  brand: string | null
  caliber: string | null
  grain: number | null
  bulletType: string | null
  boxSize: number | null
}

export type ExternalUpcStatus = 'hit' | 'miss' | 'rate_limited' | 'error'

export type ExternalUpcLookupResult = {
  status: ExternalUpcStatus
  suggestion: UpcParsedSuggestion | null
  message?: string
}

/**
 * Strip whitespace and hyphen separators from a raw barcode string.
 * Returns null if empty or not a string.
 */
export function normalizeUpc(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/[\s-]+/g, '')
  return cleaned.length > 0 ? cleaned : null
}

/**
 * Accept UPC-A (12), UPC-E (6-8), EAN-8 (8), EAN-13 (13), and Code-128 alphanumeric barcodes.
 */
export function isValidUpcCode(code: string): boolean {
  return /^[A-Za-z0-9]{6,32}$/.test(code)
}

/**
 * Return equivalent barcode candidates for local matching.
 * UPC-A (12 digits) is equivalent to EAN-13 with a leading '0' (13 digits).
 */
export function upcCandidates(code: string): string[] {
  const candidates = new Set<string>([code])
  if (/^\d{12}$/.test(code)) {
    candidates.add(`0${code}`)
  } else if (/^0\d{12}$/.test(code)) {
    candidates.add(code.slice(1))
  }
  return Array.from(candidates)
}

const CALIBER_PATTERNS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b9\s*mm\s*(?:luger|parabellum|nato|x\s*19)?\b/i, canonical: '9mm' },
  { pattern: /\b9\s*x\s*19\b/i, canonical: '9mm' },
  { pattern: /\b5\.56\s*(?:mm)?\s*(?:nato|x\s*45)?\b/i, canonical: '5.56 NATO' },
  { pattern: /(?:\b|\.)223\s*(?:rem(?:ington)?|wylde)?\b/i, canonical: '.223 Rem' },
  { pattern: /(?:\b|\.)300\s*(?:aac\s*)?(?:blk|blackout)\b/i, canonical: '300 Blackout' },
  { pattern: /(?:\b|\.)308\s*(?:win(?:chester)?)?\b/i, canonical: '.308 Win' },
  { pattern: /\b7\.62\s*x\s*51\b/i, canonical: '7.62x51 NATO' },
  { pattern: /\b7\.62\s*x\s*39\b/i, canonical: '7.62x39' },
  { pattern: /\b6\.5\s*(?:cm|creedmoor)\b/i, canonical: '6.5 Creedmoor' },
  { pattern: /(?:\b|\.)45\s*(?:acp|auto)\b/i, canonical: '.45 ACP' },
  { pattern: /(?:\b|\.)40\s*(?:s&w|sw|smith\s*&?\s*wesson)\b/i, canonical: '.40 S&W' },
  { pattern: /(?:\b|\.)380\s*(?:acp|auto)\b/i, canonical: '.380 ACP' },
  { pattern: /(?:\b|\.)38\s*(?:spl|special)\b/i, canonical: '.38 Special' },
  { pattern: /(?:\b|\.)357\s*(?:mag(?:num)?)\b/i, canonical: '.357 Magnum' },
  { pattern: /\b10\s*mm\s*(?:auto)?\b/i, canonical: '10mm Auto' },
  { pattern: /(?:\b|\.)22\s*(?:lr|long\s*rifle)\b/i, canonical: '.22 LR' },
  { pattern: /(?:\b|\.)22\s*(?:wmr|mag(?:num)?)\b/i, canonical: '.22 WMR' },
  { pattern: /(?:\b|\.)17\s*hmr\b/i, canonical: '.17 HMR' },
  { pattern: /\b5\.7\s*x\s*28\s*(?:mm)?\b/i, canonical: '5.7x28mm' },
  { pattern: /(?:\b|\.)30[- ]06\b/i, canonical: '.30-06' },
  { pattern: /\b12\s*(?:ga(?:uge)?)\b/i, canonical: '12 Gauge' },
  { pattern: /\b20\s*(?:ga(?:uge)?)\b/i, canonical: '20 Gauge' },
  { pattern: /(?:\b|\.)410\s*(?:ga(?:uge)?|bore)\b/i, canonical: '.410 Bore' },
]

const BULLET_TYPE_PATTERNS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\bfmj[\s-]*bt\b/i, canonical: 'FMJ-BT' },
  { pattern: /\bfull\s+metal\s+jacket\b|\bfmj\b/i, canonical: 'FMJ' },
  { pattern: /\btmj\b|\btotal\s+metal\s+jacket\b/i, canonical: 'TMJ' },
  { pattern: /\bcmj\b/i, canonical: 'CMJ' },
  { pattern: /\bjacketed\s+hollow\s+point\b|\bjhp\b/i, canonical: 'JHP' },
  { pattern: /\bgdhp\b/i, canonical: 'GDHP' },
  { pattern: /\bhst\b/i, canonical: 'HST' },
  { pattern: /\bftx\b/i, canonical: 'FTX' },
  { pattern: /\bbthp\b|\bboat\s+tail\s+hollow\s+point\b/i, canonical: 'BTHP' },
  { pattern: /\botm\b|\bopen\s+tip\s+match\b/i, canonical: 'OTM' },
  { pattern: /\beld[\s-]*(?:match|m)\b/i, canonical: 'ELD Match' },
  { pattern: /\bv[\s-]*max\b/i, canonical: 'V-MAX' },
  { pattern: /\bsst\b/i, canonical: 'SST' },
  { pattern: /\bcprn\b|\bcopper[\s-]*plated\s+round\s+nose\b/i, canonical: 'CPRN' },
  { pattern: /\blrn\b|\blead\s+round\s+nose\b/i, canonical: 'LRN' },
  { pattern: /\bsoft\s+point\b|\bjsp\b|\bsp\b/i, canonical: 'SP' },
  { pattern: /\bhollow\s+point\b|\bhp\b/i, canonical: 'HP' },
  { pattern: /\b00\s*buck(?:shot)?\b/i, canonical: '00 Buck' },
  { pattern: /\bbuckshot\b/i, canonical: 'Buckshot' },
  { pattern: /\bslug\b/i, canonical: 'Slug' },
  { pattern: /#(\d+(?:\.\d+)?)\s*shot\b/i, canonical: 'Birdshot' },
  { pattern: /\bm193\b/i, canonical: 'FMJ (M193)' },
  { pattern: /\bm855\b/i, canonical: 'FMJ (M855)' },
]

const KNOWN_BRANDS: string[] = [
  'Sellier & Bellot',
  'Prvi Partizan',
  'Buffalo Bore',
  'Sig Sauer',
  'Blazer Brass',
  'American Eagle',
  'Federal',
  'Hornady',
  'Winchester',
  'Remington',
  'Blazer',
  'CCI',
  'Speer',
  'PMC',
  'Fiocchi',
  'Magtech',
  'Aguila',
  'Browning',
  'Norma',
  'Lapua',
  'Nosler',
  'Barnes',
  'Underwood',
  'Tula',
  'Wolf',
  'Igman',
  'IMI',
  'PPU',
  'Monarch',
  "Herter's",
]

function extractCaliber(text: string): string | null {
  for (const { pattern, canonical } of CALIBER_PATTERNS) {
    if (pattern.test(text)) return canonical
  }
  return null
}

function extractGrain(text: string): number | null {
  const match = text.match(/\b(\d{2,3})\s*(?:gr(?:ain)?s?)\b/i)
  if (!match) return null
  const val = Number(match[1])
  return Number.isInteger(val) && val >= 15 && val <= 900 ? val : null
}

function extractBulletType(text: string): string | null {
  for (const { pattern, canonical } of BULLET_TYPE_PATTERNS) {
    const m = text.match(pattern)
    if (m) {
      if (canonical === 'Birdshot' && m[1]) return `#${m[1]} Shot`
      return canonical
    }
  }
  return null
}

function extractBoxSize(text: string): number | null {
  const patterns = [
    /\b(\d{1,4})\s*(?:rds?|rounds?)\b/i,
    /\b(\d{1,4})\s*\/\s*(?:box|bx|pack|pk|tray)\b/i,
    /\b(\d{1,4})\s*(?:ct|count|pack|pk)\b/i,
    /\b(\d{1,4})\s*-\s*(?:pack|count|round|rd)\b/i,
    /\bbox\s+of\s+(\d{1,4})\b/i,
  ]
  for (const p of patterns) {
    const match = text.match(p)
    if (match) {
      const val = Number(match[1])
      if (Number.isInteger(val) && val >= 1 && val <= 5000) return val
    }
  }
  return null
}

function extractBrand(title: string, explicitBrand?: string | null): string | null {
  const trimmedExplicit = typeof explicitBrand === 'string' ? explicitBrand.trim() : ''
  if (trimmedExplicit) return trimmedExplicit

  const lower = title.toLowerCase()
  for (const b of KNOWN_BRANDS) {
    if (lower.includes(b.toLowerCase())) {
      return b
    }
  }
  return null
}

function buildSuggestedName(parts: {
  rawTitle: string | null
  brand: string | null
  caliber: string | null
  grain: number | null
  bulletType: string | null
}): string | null {
  const segments: string[] = []
  if (parts.brand) segments.push(parts.brand)
  if (parts.caliber) segments.push(parts.caliber)
  if (parts.grain != null) segments.push(`${parts.grain}gr`)
  if (parts.bulletType) segments.push(parts.bulletType)

  if (segments.length >= 2) {
    return segments.join(' ')
  }
  if (parts.rawTitle) {
    return parts.rawTitle.slice(0, 80)
  }
  return null
}

/**
 * Best-effort parser for ammo product metadata returned by UPCitemdb.
 */
export function parseUpcProduct(input: {
  title?: string | null
  brand?: string | null
  description?: string | null
}): UpcParsedSuggestion {
  const rawTitle = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : null
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  const combined = [rawTitle ?? '', description].filter(Boolean).join(' ')

  const brand = extractBrand(combined, input.brand)
  const caliber = extractCaliber(combined)
  const grain = extractGrain(combined)
  const bulletType = extractBulletType(combined)
  const boxSize = extractBoxSize(combined)
  const name = buildSuggestedName({ rawTitle, brand, caliber, grain, bulletType })

  return {
    rawTitle,
    name,
    brand,
    caliber,
    grain,
    bulletType,
    boxSize,
  }
}

const UPCITEMDB_TRIAL_URL = 'https://api.upcitemdb.com/prod/trial/lookup'
const EXTERNAL_TIMEOUT_MS = 4000

/**
 * Tier 2 lookup against the free UPCitemdb trial endpoint.
 * Always resolves safely — never throws on timeout, rate-limit, offline, or malformed response.
 */
export async function lookupUpcExternal(
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExternalUpcLookupResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), EXTERNAL_TIMEOUT_MS)

  try {
    const url = `${UPCITEMDB_TRIAL_URL}?upc=${encodeURIComponent(code)}`
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })

    if (res.status === 429) {
      return {
        status: 'rate_limited',
        suggestion: null,
        message: 'Public UPC lookup rate limit reached — enter details manually or link an existing ammo type.',
      }
    }

    if (res.status === 404) {
      return {
        status: 'miss',
        suggestion: null,
        message: 'No product found in public UPC directory.',
      }
    }

    if (!res.ok) {
      return {
        status: 'error',
        suggestion: null,
        message: `Public UPC lookup unavailable (HTTP ${res.status}).`,
      }
    }

    const payload = (await res.json()) as {
      items?: Array<{ title?: string; brand?: string; description?: string }>
    }

    const first = Array.isArray(payload?.items) ? payload.items[0] : undefined
    if (!first || (!first.title && !first.brand && !first.description)) {
      return {
        status: 'miss',
        suggestion: null,
        message: 'No product found in public UPC directory.',
      }
    }

    return {
      status: 'hit',
      suggestion: parseUpcProduct({
        title: first.title ?? null,
        brand: first.brand ?? null,
        description: first.description ?? null,
      }),
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    return {
      status: 'error',
      suggestion: null,
      message: isAbort
        ? 'Public UPC lookup timed out — enter details manually.'
        : 'Public UPC lookup unavailable (offline or network error).',
    }
  } finally {
    clearTimeout(timer)
  }
}
