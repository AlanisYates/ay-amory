import { describe, expect, it } from 'vitest'
import type { PhotoItem } from '../components/PhotoGallery'
import { groupTargetPhotos, parseRoundsFromCaption } from './targetGrouping'

describe('parseRoundsFromCaption', () => {
  it('parses round counts separated by spaces, hyphens, underscores, or nothing', () => {
    expect(parseRoundsFromCaption('10 rds')).toBe(10)
    expect(parseRoundsFromCaption('10-rds')).toBe(10)
    expect(parseRoundsFromCaption('10_rds')).toBe(10)
    expect(parseRoundsFromCaption('10rd')).toBe(10)
    expect(parseRoundsFromCaption('(15 rds)')).toBe(15)
    expect(parseRoundsFromCaption('Sig P365 (10 rds)')).toBe(10)
  })

  it('parses round counts from filename-style captions', () => {
    expect(parseRoundsFromCaption('02_target-1-sig-saur-p385-carry-10-rds.webp')).toBe(10)
    expect(parseRoundsFromCaption('01_target-1-baseline.webp')).toBeNull()
  })

  it('ignores partial numbers inside words', () => {
    expect(parseRoundsFromCaption('p385-rds')).toBeNull()
    expect(parseRoundsFromCaption('target10rd')).toBeNull()
  })

  it('is case-insensitive', () => {
    expect(parseRoundsFromCaption('SIG SAUR (10 RDS)')).toBe(10)
  })

  it('returns null for missing or empty captions', () => {
    expect(parseRoundsFromCaption(null)).toBeNull()
    expect(parseRoundsFromCaption(undefined)).toBeNull()
    expect(parseRoundsFromCaption('')).toBeNull()
  })
})

let nextId = 1
function photo(caption: string | null): PhotoItem {
  const id = nextId++
  return {
    id,
    userId: 1,
    entityType: 'range_day',
    entityId: 1,
    storageKey: `storage-${id}`,
    thumbKey: `thumb-${id}`,
    isPrimary: false,
    sortOrder: id,
    caption,
    mimeType: 'image/webp',
    sizeBytes: 1024,
    width: 100,
    height: 100,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

describe('groupTargetPhotos', () => {
  it('groups numbered targets in ascending order and preserves photo order', () => {
    const groups = groupTargetPhotos([
      photo('Target 2 · Baseline'),
      photo('Target 1 · Baseline'),
      photo('Target 1 · Sig P365 (10 rds)'),
    ])

    expect(groups).toHaveLength(2)
    expect(groups[0].targetNum).toBe(1)
    expect(groups[0].label).toBe('Target 1')
    expect(groups[0].slug).toBe('target-1')
    expect(groups[0].photos.map((p) => p.caption)).toEqual([
      'Target 1 · Baseline',
      'Target 1 · Sig P365 (10 rds)',
    ])
    expect(groups[1].targetNum).toBe(2)
    expect(groups[1].photos).toHaveLength(1)
  })

  it('places untagged photos in an Other Photos group when numbered targets exist', () => {
    const groups = groupTargetPhotos([
      photo('Target 1 · Baseline'),
      photo(null),
      photo('some legacy caption'),
    ])

    expect(groups).toHaveLength(2)
    expect(groups[1].key).toBe('other')
    expect(groups[1].label).toBe('Other Photos')
    expect(groups[1].targetNum).toBeNull()
    expect(groups[1].photos).toHaveLength(2)
  })

  it('falls back to a Target 1 group when only untagged photos exist', () => {
    const groups = groupTargetPhotos([photo(null), photo('just a photo')])

    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('target-1')
    expect(groups[0].targetNum).toBe(1)
    expect(groups[0].label).toBe('Target 1')
    expect(groups[0].photos).toHaveLength(2)
  })

  it('returns no groups for an empty photo list', () => {
    expect(groupTargetPhotos([])).toEqual([])
  })
})
