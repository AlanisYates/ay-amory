// Pure client-side helpers for the Post-Range-Day Target Review flow:
// per-target group metrics (MPI, spread, mean radius) in normalized image
// space and real-world inches/MOA, photo → range-day string matching, and
// localStorage keys for "review saved" markers.
//
// All math is side-effect free (easy to unit-test); only hasSavedTargetReview
// touches localStorage, and it degrades to `false` outside a browser.

import { parseRoundsFromCaption } from './targetGrouping'

/** A detected shot hole in normalized image space (0..1). */
export interface GroupHole {
  x: number
  y: number
  multiHit?: boolean
  manual?: boolean
}

export interface GroupMetrics {
  holeCount: number
  multiHitCount: number
  manualCount: number
  /** Mean point of impact in normalized (0..1) image space; null with no holes. */
  mpi: { x: number; y: number } | null
  /** Max pairwise hole distance, normalized to image width (y scaled by aspect). 0 below 2 holes. */
  spreadWidthFraction: number
  /** Average distance from the MPI, normalized to image width. 0 below 2 holes. */
  meanRadiusFraction: number
  /** spreadWidthFraction × target width (inches); null unless targetWidthIn > 0 and ≥ 2 holes. */
  spreadInches: number | null
  /** meanRadiusFraction × target width (inches); null unless targetWidthIn > 0 and ≥ 2 holes. */
  meanRadiusInches: number | null
  /** spreadInches ÷ (distanceYd × 1.047 / 100); null unless both inputs are available. */
  spreadMoa: number | null
}

export interface GroupMetricsOptions {
  /** Physical target face width in inches. */
  targetWidthIn?: number
  /** Shooting distance in yards. */
  distanceYd?: number
}

/**
 * Euclidean distance between two normalized points, with y scaled by the
 * image aspect ratio (height/width) so the result is a fraction of image width.
 */
function normalizedDistance(ax: number, ay: number, bx: number, by: number, aspect: number): number {
  return Math.hypot(bx - ax, (by - ay) * aspect)
}

/**
 * Compute group metrics for a set of holes in normalized image space.
 *
 * `imgWidth` / `imgHeight` describe the photo geometry; aspect = height/width
 * so distances are reported as a fraction of the image *width* (which is what
 * gets multiplied by the physical target width in inches).
 */
export function computeGroupMetrics(
  holes: readonly GroupHole[],
  imgWidth: number,
  imgHeight: number,
  opts: GroupMetricsOptions = {},
): GroupMetrics {
  const holeCount = holes.length
  const multiHitCount = holes.filter(h => h.multiHit).length
  const manualCount = holes.filter(h => h.manual).length

  let mpi: GroupMetrics['mpi'] = null
  let spreadWidthFraction = 0
  let meanRadiusFraction = 0

  if (holeCount > 0 && imgWidth > 0) {
    const aspect = imgHeight / imgWidth
    let sx = 0
    let sy = 0
    for (const h of holes) {
      sx += h.x
      sy += h.y
    }
    const mx = sx / holeCount
    const my = sy / holeCount
    mpi = { x: mx, y: my }

    if (holeCount >= 2) {
      let maxDist = 0
      let sumRadius = 0
      for (let i = 0; i < holeCount; i++) {
        for (let j = i + 1; j < holeCount; j++) {
          const d = normalizedDistance(holes[i].x, holes[i].y, holes[j].x, holes[j].y, aspect)
          if (d > maxDist) maxDist = d
        }
        sumRadius += normalizedDistance(holes[i].x, holes[i].y, mx, my, aspect)
      }
      spreadWidthFraction = maxDist
      meanRadiusFraction = sumRadius / holeCount
    }
  }

  const targetWidthIn = opts.targetWidthIn
  const distanceYd = opts.distanceYd
  const hasSize = (targetWidthIn ?? 0) > 0 && holeCount >= 2

  const spreadInches = hasSize ? spreadWidthFraction * (targetWidthIn as number) : null
  const meanRadiusInches = hasSize ? meanRadiusFraction * (targetWidthIn as number) : null

  const spreadMoa =
    spreadInches != null && (distanceYd ?? 0) > 0
      ? spreadInches / ((distanceYd as number) * 1.047 / 100)
      : null

  return {
    holeCount,
    multiHitCount,
    manualCount,
    mpi,
    spreadWidthFraction,
    meanRadiusFraction,
    spreadInches,
    meanRadiusInches,
    spreadMoa,
  }
}

// ---------------------------------------------------------------------------
// Photo → range-day string matching
// ---------------------------------------------------------------------------

/** Minimal shape of a range-day string (as stored in the session). */
export interface RangeDayStringSummary {
  id: number
  weaponId: number
  ammoTypeId: number
  rounds: number
  occurredAt: string
  note?: string | null
}

/** Minimal shape of a weapon for name/rounds matching. */
export interface WeaponSummary {
  id: number
  name: string
  caliber?: string | null
}

export interface PhotoMatchResult {
  stringId: number | null
  confidence: 'exact' | 'time' | 'none'
}

/** A minimal photo shape: needs an id, caption and a takenAt timestamp. */
interface PhotoLike {
  id: string
  caption?: string | null
  takenAt?: string | null
}

const TIME_FALLBACK_WINDOW_MS = 15 * 60 * 1000 // 15 minutes

/**
 * Match a photo to a range-day string.
 *
 * Strategy:
 * 1. Parse rounds from the caption (e.g. "35 rds").
 * 2. Case-insensitive weapon-name-in-caption check.
 * 3. Prefer strings not already in `usedStringIds`.
 * 4. Score candidates: weapon name match + rounds match + time proximity.
 *    - weapon+rounds both match (or a single candidate with rounds) → 'exact'
 *    - else closest string within 15 minutes → 'time'
 *    - else null / 'none'
 */
export function matchPhotoToRangeDayString(
  photo: PhotoLike,
  strings: readonly RangeDayStringSummary[],
  weapons: readonly WeaponSummary[],
  usedStringIds?: readonly number[],
): PhotoMatchResult {
  if (strings.length === 0) return { stringId: null, confidence: 'none' }

  const weaponById = new Map(weapons.map(w => [w.id, w]))
  const used = usedStringIds ? new Set(usedStringIds) : new Set<number>()
  const caption = (photo.caption ?? '').toLowerCase()
  const captionRounds = parseRoundsFromCaption(photo.caption ?? null)
  const photoTime = photo.takenAt ? Date.parse(photo.takenAt) : NaN

  interface Candidate {
    s: RangeDayStringSummary
    weaponMatch: boolean
    roundsMatch: boolean
    timeDeltaMs: number
    isUsed: boolean
  }

  const candidates: Candidate[] = strings.map(s => {
    const weapon = weaponById.get(s.weaponId)
    const weaponName = (weapon?.name ?? '').toLowerCase()
    const weaponMatch = weaponName.length > 0 && caption.includes(weaponName)
    const roundsMatch = captionRounds != null && captionRounds === s.rounds
    const sTime = Date.parse(s.occurredAt)
    const timeDeltaMs =
      Number.isFinite(photoTime) && Number.isFinite(sTime)
        ? Math.abs(photoTime - sTime)
        : Infinity
    return { s, weaponMatch, roundsMatch, timeDeltaMs, isUsed: used.has(s.id) }
  })

  // Prefer unused strings: unused first, then exactness of (weapon, rounds).
  const sorted = [...candidates].sort((a, b) => {
    if (a.isUsed !== b.isUsed) return a.isUsed ? 1 : -1
    if (a.weaponMatch !== b.weaponMatch) return a.weaponMatch ? -1 : 1
    if (a.roundsMatch !== b.roundsMatch) return a.roundsMatch ? -1 : 1
    return a.timeDeltaMs - b.timeDeltaMs
  })

  const best = sorted[0]

  // Exact: weapon name in caption AND rounds match; OR a single candidate
  // where the rounds match (no ambiguity to resolve).
  if (best) {
    const singleCandidateWithRounds = sorted.length === 1 && sorted[0].roundsMatch
    if ((best.weaponMatch && best.roundsMatch) || singleCandidateWithRounds) {
      return { stringId: best.s.id, confidence: 'exact' }
    }
  }

  // Time fallback: closest string within the 15-minute window (unused preferred).
  const timeSorted = [...candidates].sort((a, b) => {
    if (a.isUsed !== b.isUsed) return a.isUsed ? 1 : -1
    return a.timeDeltaMs - b.timeDeltaMs
  })
  const closest = timeSorted[0]
  if (closest && closest.timeDeltaMs <= TIME_FALLBACK_WINDOW_MS) {
    return { stringId: closest.s.id, confidence: 'time' }
  }

  return { stringId: null, confidence: 'none' }
}

// ---------------------------------------------------------------------------
// Saved-review markers (localStorage)
// ---------------------------------------------------------------------------

/**
 * localStorage key for a saved target-review, namespaced by range-day and
 * target key so each target in a session has its own marker.
 */
export function getTargetReviewStorageKey(rangeDayId: number | string, targetKey: string): string {
  return `ay-armory-target-review:${rangeDayId}:${targetKey}`
}

/**
 * Whether a target review has been saved for this range-day + target.
 * Returns `false` when localStorage is unavailable (SSR, tests, private mode).
 */
export function hasSavedTargetReview(rangeDayId: number | string, targetKey: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(getTargetReviewStorageKey(rangeDayId, targetKey)) !== null
  } catch {
    return false
  }
}
