import type { PhotoItem } from '../components/PhotoGallery'

export type ParsedTargetCaption = {
  targetNum: number | null
  isBaseline: boolean
  rest: string
}

export type TargetPhotoGroup = {
  key: string
  targetNum: number | null
  label: string
  slug: string
  photos: PhotoItem[]
}

const TARGET_PREFIX_RE = /^Target\s+(\d+)(?:\s*[·•:\-]\s*(.*))?$/i

export function parseTargetCaption(caption: string | null | undefined): ParsedTargetCaption {
  const trimmed = (caption ?? '').trim()
  if (!trimmed) return { targetNum: null, isBaseline: false, rest: '' }

  const match = trimmed.match(TARGET_PREFIX_RE)
  if (!match) {
    return {
      targetNum: null,
      isBaseline: /^baseline\b/i.test(trimmed),
      rest: trimmed,
    }
  }

  const targetNum = Number.parseInt(match[1], 10)
  const rest = (match[2] ?? '').trim()
  const isBaseline = /^baseline\b/i.test(rest)

  return {
    targetNum: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null,
    isBaseline,
    rest,
  }
}

export function formatBaselineCaption(targetNum: number): string {
  return `Target ${targetNum} · Baseline`
}

export function formatTargetStringCaption(targetNum: number, weaponName: string, rounds: number): string {
  return `Target ${targetNum} · ${weaponName} (${rounds} rds)`
}

export function formatTargetDefaultCaption(targetNum: number): string {
  return `Target ${targetNum}`
}

/**
 * Returns the target number to assign when the user taps "+ New Target (Baseline)".
 * - If no photos exist yet, starts at Target 1.
 * - If numbered targets exist, returns max(targetNum) + 1.
 * - If only legacy unnumbered photos exist, returns 2 so the fresh target is distinct.
 */
export function getNextBaselineTargetNumber(photos: PhotoItem[]): number {
  if (photos.length === 0) return 1
  let maxNum = 0
  for (const p of photos) {
    const { targetNum } = parseTargetCaption(p.caption)
    if (targetNum !== null && targetNum > maxNum) maxNum = targetNum
  }
  return maxNum > 0 ? maxNum + 1 : 2
}

/**
 * Returns all distinct target numbers present in photos (sorted ascending),
 * always including activeTarget if provided.
 */
export function getTargetNumbers(photos: PhotoItem[], activeTarget?: number): number[] {
  const set = new Set<number>()
  for (const p of photos) {
    const { targetNum } = parseTargetCaption(p.caption)
    if (targetNum !== null) set.add(targetNum)
  }
  if (activeTarget != null && activeTarget > 0) set.add(activeTarget)
  if (set.size === 0) set.add(1)
  return [...set].sort((a, b) => a - b)
}

/**
 * Groups range day photos by Target N.
 * - Numbered targets are ordered ascending (Target 1, Target 2, ...).
 * - Within each target, photo order is preserved (Baseline first, then strings).
 * - Untagged legacy photos are placed in an "Other Photos" group (or "Target 1"
 *   if no numbered targets exist at all).
 */
export function groupTargetPhotos(photos: PhotoItem[]): TargetPhotoGroup[] {
  const byTarget = new Map<number, PhotoItem[]>()
  const untagged: PhotoItem[] = []

  for (const p of photos) {
    const { targetNum } = parseTargetCaption(p.caption)
    if (targetNum !== null) {
      const list = byTarget.get(targetNum) ?? []
      list.push(p)
      byTarget.set(targetNum, list)
    } else {
      untagged.push(p)
    }
  }

  const groups: TargetPhotoGroup[] = []
  const sortedNums = [...byTarget.keys()].sort((a, b) => a - b)

  for (const num of sortedNums) {
    groups.push({
      key: `target-${num}`,
      targetNum: num,
      label: `Target ${num}`,
      slug: `target-${num}`,
      photos: byTarget.get(num) ?? [],
    })
  }

  if (untagged.length > 0) {
    groups.push({
      key: sortedNums.length === 0 ? 'target-1' : 'other',
      targetNum: sortedNums.length === 0 ? 1 : null,
      label: sortedNums.length === 0 ? 'Target 1' : 'Other Photos',
      slug: sortedNums.length === 0 ? 'target-1' : 'other',
      photos: untagged,
    })
  }

  return groups
}

/**
 * Extracts an expected round count from a photo caption like "Target 2 · Sig P365 (10 rds)"
 * or "Sig P365 · 10 rds" for Target Lab pre-fill.
 */
export function parseRoundsFromCaption(caption: string | null | undefined): number | null {
  if (!caption) return null
  const m = caption.match(/(?:^|[\s(_-])(\d+)[\s_-]*rds?\b/i)
  if (!m) return null
  const n = Number.parseInt(m[1], 10)
  return Number.isFinite(n) && n > 0 ? n : null
}
