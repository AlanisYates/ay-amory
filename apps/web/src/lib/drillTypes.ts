export type DrillMode = 'dry-fire' | 'live-fire' | 'both'

export type DrillCategory =
  | 'draw'
  | 'reload'
  | 'speed'
  | 'cadence'
  | 'reactive'
  | 'custom'

export type BeepTone = 'start' | 'par' | 'tick'

export type DrillStep =
  | {
      id: string
      type: 'speak'
      text: string
    }
  | {
      id: string
      type: 'callout'
      label?: string
      options: string[]
    }
  | {
      id: string
      type: 'wait'
      minSec: number
      maxSec?: number
      label?: string
    }
  | {
      id: string
      type: 'beep'
      tone: BeepTone
      label?: string
    }

export interface DrillDefinition {
  id: string
  name: string
  description?: string
  mode: DrillMode
  category: DrillCategory
  roundsPerRep: number
  distanceYards?: number
  reps: number // 0 = endless until stopped
  restSec: number // 0 = wait for manual "Next Rep" tap
  steps: DrillStep[]
  builtIn?: boolean
  createdAt?: string
}

/**
 * V2 Hardware Sensor Hook:
 * In MVP, shots can be optionally simulated via tap/spacebar.
 * In V2, an ESP32 companion sensor plugs into this exact event shape.
 */
export interface ShotEvent {
  id: string
  offsetMs: number
  splitMs: number
  source: 'manual-sim' | 'sensor'
  peak?: number
}

export interface RepLog {
  repNumber: number
  completedAt: string
  calloutPicked?: string
  parTargetSec?: number
  shots: ShotEvent[]
}

export interface DrillSessionLog {
  id: string
  drillId: string
  drillName: string
  mode: 'dry-fire' | 'live-fire'
  startedAt: string
  completedAt: string
  completedReps: number
  plannedReps: number
  totalRounds: number
  repLogs: RepLog[]
}

export interface DrillExportBundle {
  schemaVersion: 1
  app: 'ay-amory-drills'
  exportedAt: string
  drills: Omit<DrillDefinition, 'builtIn'>[]
}

export function makeId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`
}

export function getParTimeSec(drill: DrillDefinition): number | null {
  const startIdx = drill.steps.findIndex(
    (s) => s.type === 'beep' && s.tone === 'start',
  )
  const parIdx = drill.steps.findIndex(
    (s, idx) => idx > startIdx && s.type === 'beep' && s.tone === 'par',
  )
  if (startIdx === -1 || parIdx === -1) return null

  let sum = 0
  for (let i = startIdx + 1; i < parIdx; i++) {
    const step = drill.steps[i]
    if (step.type === 'wait') {
      sum += step.minSec
    }
  }
  return sum > 0 ? Math.round(sum * 100) / 100 : null
}

export function formatStepChip(step: DrillStep): string {
  switch (step.type) {
    case 'speak':
      return `"${step.text}"`
    case 'callout':
      return `Random (${step.options.length})`
    case 'wait':
      if (step.maxSec && step.maxSec > step.minSec) {
        return `${step.minSec}–${step.maxSec}s`
      }
      return `${step.minSec}s`
    case 'beep':
      if (step.tone === 'start') return 'START BEEP'
      if (step.tone === 'par') return 'PAR BEEP'
      return 'TICK'
  }
}

export function exportDrillsToJson(drills: DrillDefinition[]): string {
  const bundle: DrillExportBundle = {
    schemaVersion: 1,
    app: 'ay-amory-drills',
    exportedAt: new Date().toISOString(),
    drills: drills.map((drill) => {
      const copy: Partial<DrillDefinition> = { ...drill }
      delete copy.builtIn
      return copy as Omit<DrillDefinition, 'builtIn'>
    }),
  }
  return JSON.stringify(bundle, null, 2)
}

function validateStep(raw: unknown, idx: number): DrillStep {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Step #${idx + 1} must be an object.`)
  }
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id : makeId('step')

  switch (obj.type) {
    case 'speak': {
      const text = typeof obj.text === 'string' ? obj.text.trim() : ''
      if (!text) throw new Error(`Step #${idx + 1} (speak) requires non-empty "text".`)
      return { id, type: 'speak', text }
    }
    case 'callout': {
      const options = Array.isArray(obj.options)
        ? obj.options
            .map((o) => (typeof o === 'string' ? o.trim() : String(o).trim()))
            .filter(Boolean)
        : []
      if (options.length < 2) {
        throw new Error(`Step #${idx + 1} (callout) needs at least 2 options.`)
      }
      const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined
      return { id, type: 'callout', options, label }
    }
    case 'wait': {
      const minSec = Number(obj.minSec)
      if (!Number.isFinite(minSec) || minSec < 0.05 || minSec > 120) {
        throw new Error(`Step #${idx + 1} (wait) needs "minSec" between 0.05 and 120.`)
      }
      const maxSecRaw = obj.maxSec !== undefined ? Number(obj.maxSec) : undefined
      const maxSec =
        maxSecRaw !== undefined && Number.isFinite(maxSecRaw) && maxSecRaw > minSec
          ? Math.min(120, maxSecRaw)
          : undefined
      const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined
      return { id, type: 'wait', minSec, maxSec, label }
    }
    case 'beep': {
      const tone = obj.tone
      if (tone !== 'start' && tone !== 'par' && tone !== 'tick') {
        throw new Error(`Step #${idx + 1} (beep) tone must be "start", "par", or "tick".`)
      }
      const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined
      return { id, type: 'beep', tone, label }
    }
    default:
      throw new Error(
        `Step #${idx + 1} has unsupported type "${String(obj.type)}". Expected speak, callout, wait, or beep.`,
      )
  }
}

function validateDrill(raw: unknown, idx: number): DrillDefinition {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Drill #${idx + 1} must be an object.`)
  }
  const obj = raw as Record<string, unknown>
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!name) throw new Error(`Drill #${idx + 1} is missing a "name".`)

  const modeRaw = obj.mode
  const mode: DrillMode =
    modeRaw === 'dry-fire' || modeRaw === 'live-fire' || modeRaw === 'both'
      ? modeRaw
      : 'both'

  const catRaw = obj.category
  const validCategories: DrillCategory[] = [
    'draw',
    'reload',
    'speed',
    'cadence',
    'reactive',
    'custom',
  ]
  const category: DrillCategory =
    typeof catRaw === 'string' && validCategories.includes(catRaw as DrillCategory)
      ? (catRaw as DrillCategory)
      : 'custom'

  const roundsPerRep = Math.max(0, Math.round(Number(obj.roundsPerRep ?? 0) || 0))
  const reps = Math.max(0, Math.round(Number(obj.reps ?? 5) || 0))
  const restSec = Math.max(0, Math.round((Number(obj.restSec ?? 4) || 0) * 10) / 10)
  const distanceYards =
    obj.distanceYards !== undefined && Number.isFinite(Number(obj.distanceYards))
      ? Math.max(1, Math.round(Number(obj.distanceYards)))
      : undefined

  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    throw new Error(`Drill "${name}" must include at least one step.`)
  }
  const steps = obj.steps.map((s, sIdx) => validateStep(s, sIdx))

  return {
    id: makeId('drill'),
    name,
    description:
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim()
        : undefined,
    mode,
    category,
    roundsPerRep,
    distanceYards,
    reps,
    restSec,
    steps,
    builtIn: false,
    createdAt: new Date().toISOString(),
  }
}

export function parseImportedDrills(rawText: string): {
  drills: DrillDefinition[]
  error?: string
} {
  const trimmed = rawText.trim()
  if (!trimmed) {
    return { drills: [], error: 'Paste a drill JSON object or bundle to import.' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (err) {
    return {
      drills: [],
      error: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
    }
  }

  let candidates: unknown[]
  if (Array.isArray(parsed)) {
    candidates = parsed
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as Record<string, unknown>).drills)
  ) {
    candidates = (parsed as Record<string, unknown>).drills as unknown[]
  } else if (parsed && typeof parsed === 'object') {
    candidates = [parsed]
  } else {
    return { drills: [], error: 'JSON must be a drill object, an array of drills, or an export bundle.' }
  }

  if (candidates.length === 0) {
    return { drills: [], error: 'No drills found in the JSON.' }
  }

  try {
    const drills = candidates.map((item, idx) => validateDrill(item, idx))
    return { drills }
  } catch (err) {
    return {
      drills: [],
      error: err instanceof Error ? err.message : 'Validation failed.',
    }
  }
}
