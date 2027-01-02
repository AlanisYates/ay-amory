import { describe, expect, it } from 'vitest'
import {
  computeGroupMetrics,
  matchPhotoToRangeDayString,
  getTargetReviewStorageKey,
  hasSavedTargetReview,
  type GroupHole,
  type RangeDayStringSummary,
  type WeaponSummary,
} from './targetMetrics'

// ---------------------------------------------------------------------------
// computeGroupMetrics
// ---------------------------------------------------------------------------

describe('computeGroupMetrics', () => {
  it('returns zeros/nulls with no holes', () => {
    const m = computeGroupMetrics([], 1000, 800, { targetWidthIn: 12, distanceYd: 50 })
    expect(m.holeCount).toBe(0)
    expect(m.multiHitCount).toBe(0)
    expect(m.manualCount).toBe(0)
    expect(m.mpi).toBeNull()
    expect(m.spreadWidthFraction).toBe(0)
    expect(m.meanRadiusFraction).toBe(0)
    expect(m.spreadInches).toBeNull()
    expect(m.meanRadiusInches).toBeNull()
    expect(m.spreadMoa).toBeNull()
  })

  it('counts a single hole but reports zero spread and null inches', () => {
    const holes: GroupHole[] = [{ x: 0.5, y: 0.5 }]
    const m = computeGroupMetrics(holes, 1000, 800, { targetWidthIn: 12, distanceYd: 50 })
    expect(m.holeCount).toBe(1)
    expect(m.mpi).toEqual({ x: 0.5, y: 0.5 })
    expect(m.spreadWidthFraction).toBe(0)
    expect(m.meanRadiusFraction).toBe(0)
    expect(m.spreadInches).toBeNull()
    expect(m.meanRadiusInches).toBeNull()
    expect(m.spreadMoa).toBeNull()
  })

  it('computes MPI and spread for two holes on a square image', () => {
    const holes: GroupHole[] = [
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.5 },
    ]
    const m = computeGroupMetrics(holes, 1000, 1000)
    expect(m.mpi).toEqual({ x: 0.5, y: 0.5 })
    // distance = 0.2 in x, aspect = 1 → spreadWidthFraction 0.2
    expect(m.spreadWidthFraction).toBeCloseTo(0.2)
    // each hole is 0.1 from the mpi → meanRadius 0.1
    expect(m.meanRadiusFraction).toBeCloseTo(0.1)
  })

  it('scales y by aspect ratio for non-square images', () => {
    // 1000x500 image, aspect = 0.5. Two holes vertically 0.5 apart in
    // normalized space → scaled distance = 0.5 * 0.5 = 0.25 of image width.
    const holes: GroupHole[] = [
      { x: 0.5, y: 0.25 },
      { x: 0.5, y: 0.75 },
    ]
    const m = computeGroupMetrics(holes, 1000, 500)
    expect(m.spreadWidthFraction).toBeCloseTo(0.25)
    expect(m.meanRadiusFraction).toBeCloseTo(0.125)
  })

  it('computes spread in inches from the target width', () => {
    const holes: GroupHole[] = [
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.5 },
    ]
    const m = computeGroupMetrics(holes, 1000, 1000, { targetWidthIn: 12 })
    expect(m.spreadInches).toBeCloseTo(0.2 * 12) // 2.4 in
    expect(m.meanRadiusInches).toBeCloseTo(0.1 * 12) // 1.2 in
    expect(m.spreadMoa).toBeNull() // no distance
  })

  it('computes spread in MOA when distance is known', () => {
    const holes: GroupHole[] = [
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.5 },
    ]
    const m = computeGroupMetrics(holes, 1000, 1000, { targetWidthIn: 12, distanceYd: 50 })
    const spreadInches = 2.4
    const expectedMoa = spreadInches / (50 * 1.047 / 100)
    expect(m.spreadMoa).toBeCloseTo(expectedMoa)
  })

  it('counts multi-hit and manual holes', () => {
    const holes: GroupHole[] = [
      { x: 0.4, y: 0.5, multiHit: true },
      { x: 0.6, y: 0.5, manual: true },
      { x: 0.5, y: 0.6, multiHit: true, manual: true },
    ]
    const m = computeGroupMetrics(holes, 1000, 1000)
    expect(m.holeCount).toBe(3)
    expect(m.multiHitCount).toBe(2)
    expect(m.manualCount).toBe(2)
  })

  it('computes max pairwise spread across three holes', () => {
    const holes: GroupHole[] = [
      { x: 0.3, y: 0.5 },
      { x: 0.5, y: 0.6 },
      { x: 0.7, y: 0.5 },
    ]
    const m = computeGroupMetrics(holes, 1000, 1000)
    // farthest pair is 0.3 → 0.7: distance = 0.4 (y offset 0 scaled by 1)
    expect(m.spreadWidthFraction).toBeCloseTo(0.4)
    expect(m.mpi).toEqual({ x: 0.5, y: 0.5333333333333333 })
  })
})

// ---------------------------------------------------------------------------
// matchPhotoToRangeDayString
// ---------------------------------------------------------------------------

const weapons: WeaponSummary[] = [
  { id: 1, name: 'AR-15', caliber: '5.56' },
  { id: 2, name: '1911', caliber: '9mm' },
]

function str(
  id: number,
  weaponId: number,
  rounds: number,
  occurredAt: string,
): RangeDayStringSummary {
  return { id, weaponId, ammoTypeId: 1, rounds, occurredAt }
}

const photo = {
  id: 'p1',
  caption: 'Target 2 · AR-15 (35 rds)',
  takenAt: '2027-01-02T14:00:00.000Z',
}

describe('matchPhotoToRangeDayString', () => {
  it('matches an exact weapon+rounds candidate', () => {
    const strings = [
      str(10, 1, 35, '2027-01-02T14:02:00.000Z'),
      str(20, 2, 35, '2027-01-02T14:03:00.000Z'),
    ]
    const res = matchPhotoToRangeDayString(photo, strings, weapons)
    expect(res).toEqual({ stringId: 10, confidence: 'exact' })
  })

  it('prefers the exact weapon match when rounds are shared', () => {
    // Both strings have 35 rounds, but only one is the AR-15 in the caption.
    const strings = [
      str(30, 2, 35, '2027-01-02T14:02:00.000Z'),
      str(40, 1, 35, '2027-01-02T14:03:00.000Z'),
    ]
    const res = matchPhotoToRangeDayString(photo, strings, weapons)
    expect(res).toEqual({ stringId: 40, confidence: 'exact' })
  })

  it('treats a single candidate with matching rounds as exact', () => {
    const strings = [str(50, 2, 35, '2027-01-02T14:02:00.000Z')]
    const res = matchPhotoToRangeDayString(photo, strings, weapons)
    expect(res).toEqual({ stringId: 50, confidence: 'exact' })
  })

  it('skips already-used strings in favor of an unused one', () => {
    const strings = [
      str(60, 1, 35, '2027-01-02T14:02:00.000Z'),
      str(70, 1, 35, '2027-01-02T14:04:00.000Z'),
    ]
    const res = matchPhotoToRangeDayString(photo, strings, weapons, [60])
    expect(res).toEqual({ stringId: 70, confidence: 'exact' })
  })

  it('falls back to the closest string within 15 minutes as a time match', () => {
    // Caption has no weapon name and rounds don't match anything, but a string
    // fired 5 minutes after the photo exists → time-confidence match.
    const strings = [
      str(80, 1, 20, '2027-01-02T14:05:00.000Z'),
      str(90, 2, 10, '2027-01-02T14:30:00.000Z'),
    ]
    const res = matchPhotoToRangeDayString(
      { id: 'p2', caption: 'a photo', takenAt: '2027-01-02T14:00:00.000Z' },
      strings,
      weapons,
    )
    expect(res).toEqual({ stringId: 80, confidence: 'time' })
  })

  it('returns none when nothing is close enough in time', () => {
    const strings = [str(100, 1, 20, '2027-01-02T18:00:00.000Z')]
    const res = matchPhotoToRangeDayString(
      { id: 'p3', caption: 'a photo', takenAt: '2027-01-02T14:00:00.000Z' },
      strings,
      weapons,
    )
    expect(res).toEqual({ stringId: null, confidence: 'none' })
  })

  it('returns none for an empty strings list', () => {
    const res = matchPhotoToRangeDayString(photo, [], weapons)
    expect(res).toEqual({ stringId: null, confidence: 'none' })
  })
})

// ---------------------------------------------------------------------------
// storage keys + saved-review markers
// ---------------------------------------------------------------------------

describe('getTargetReviewStorageKey', () => {
  it('namespaces by range-day and target key', () => {
    expect(getTargetReviewStorageKey(42, 'target-3')).toBe(
      'ay-armory-target-review:42:target-3',
    )
    expect(getTargetReviewStorageKey('rd-9', 'g1')).toBe(
      'ay-armory-target-review:rd-9:g1',
    )
  })
})

describe('hasSavedTargetReview', () => {
  // Install a minimal localStorage so the guard sees a real global.
  function installLocalStorage(initial: Record<string, string> = {}) {
    const store = { ...initial }
    const ls = {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = String(v)
      },
      removeItem: (k: string) => {
        delete store[k]
      },
      clear: () => {
        for (const k of Object.keys(store)) delete store[k]
      },
    }
    Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true })
    return ls
  }

  it('returns true when the key is present', () => {
    installLocalStorage({ 'ay-armory-target-review:7:t1': 'saved' })
    expect(hasSavedTargetReview(7, 't1')).toBe(true)
  })

  it('returns false when the key is absent', () => {
    installLocalStorage({})
    expect(hasSavedTargetReview(7, 't1')).toBe(false)
  })

  it('returns false (not throw) when localStorage is unavailable', () => {
    // Simulate an environment without localStorage.
    delete (globalThis as Record<string, unknown>).localStorage
    expect(() => hasSavedTargetReview(7, 't1')).not.toThrow()
    expect(hasSavedTargetReview(7, 't1')).toBe(false)
  })
})
