import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BUILT_IN_DRILLS } from './lib/drillPresets'
import { getParTimeSec } from './lib/drillTypes'

const webRoot = resolve(__dirname, '..')
const srcRoot = resolve(__dirname)

function collectTsxFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      results.push(...collectTsxFiles(full))
    } else if (entry.endsWith('.tsx')) {
      results.push(full)
    }
  }
  return results
}

describe('Mobile viewport & modal top-cutoff guards', () => {
  it('enables viewport-fit=cover in index.html so safe-area insets work on mobile browsers', () => {
    const html = readFileSync(join(webRoot, 'index.html'), 'utf8')
    expect(html).toContain('viewport-fit=cover')
  })

  it('never uses raw max-h-[90vh] or max-h-[92vh] on modals/sheets (must use dvh to avoid mobile top cutoff)', () => {
    const offenders: string[] = []
    for (const file of collectTsxFiles(srcRoot)) {
      const content = readFileSync(file, 'utf8')
      const matches = content.match(/max-h-\[9\dvh\]/g)
      if (matches?.length) {
        offenders.push(`${file.replace(webRoot + '/', '')}: ${matches.join(', ')}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('protects RangeDayStartWizard, RecapSheet, and PackingChecklistModal with dvh and safe-area-inset-top', () => {
    const appTsx = readFileSync(join(srcRoot, 'App.tsx'), 'utf8')

    // RangeDayStartWizard sticky header has top safe-area padding and dvh root
    const wizardStart = appTsx.indexOf('function RangeDayStartWizard')
    const wizardSlice = appTsx.slice(wizardStart, wizardStart + 18000)
    expect(wizardSlice).toContain('min-h-[100dvh]')
    expect(wizardSlice).toContain('pt-[env(safe-area-inset-top)]')

    // RecapSheet uses dvh max-height + top safe-area padding
    const recapStart = appTsx.indexOf('function RecapSheet')
    const recapSlice = appTsx.slice(recapStart, recapStart + 1200)
    expect(recapSlice).toContain('max-h-[85dvh]')
    expect(recapSlice).toContain('env(safe-area-inset-top)')

    // PackingChecklistModal uses dvh max-height + top safe-area padding
    const checklistStart = appTsx.indexOf('function PackingChecklistModal')
    const checklistSlice = appTsx.slice(checklistStart, checklistStart + 4500)
    expect(checklistSlice).toContain('max-h-[85dvh]')
    expect(checklistSlice).toContain('env(safe-area-inset-top)')
  })

  it('does not retain transform fill-mode (both/forwards) on page-level animation wrappers that trap fixed modals', () => {
    const css = readFileSync(join(srcRoot, 'index.css'), 'utf8')
    for (const cls of ['.anim-push', '.anim-lift', '.anim-step', '.anim-step-back', '.anim-stagger-children']) {
      const idx = css.indexOf(cls)
      expect(idx).toBeGreaterThan(-1)
      const block = css.slice(idx, css.indexOf('}', idx) + 1)
      expect(block).not.toMatch(/\b(both|forwards)\b/)
    }
  })
})

describe('Built-in Drill Lab presets (including USCCA & speed/accuracy drills)', () => {
  it('preloads USCCA and classic speed/accuracy drills with valid par windows', () => {
    const ids = new Set(BUILT_IN_DRILLS.map((d) => d.id))
    expect(ids.has('builtin_bill_drill')).toBe(true)
    expect(ids.has('builtin_mozambique')).toBe(true)
    expect(ids.has('builtin_uscca_241')).toBe(true)
    expect(ids.has('builtin_uscca_5_in_2')).toBe(true)
    expect(ids.has('builtin_uscca_1_to_5')).toBe(true)
    expect(ids.has('builtin_5x5_drill')).toBe(true)
    expect(ids.has('builtin_fast_drill')).toBe(true)

    for (const drill of BUILT_IN_DRILLS) {
      expect(drill.steps.length).toBeGreaterThan(0)
      const par = getParTimeSec(drill)
      expect(par).not.toBeNull()
      expect(par!).toBeGreaterThan(0)
    }
  })
})
