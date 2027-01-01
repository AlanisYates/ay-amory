import rawTokensJson from './tokens.json'

export type TokenCategory = 'surface' | 'text' | 'semantic' | 'chart'

export interface DesignTokenSpec {
  cssVar: string
  name: string
  category: TokenCategory
  dark: string
  light: string
  usage: string
}

export const RECON_TOKENS: DesignTokenSpec[] = [
  { cssVar: '--bg', name: 'Canvas', category: 'surface', dark: '#000000', light: '#F4F4F5', usage: 'Page background canvas' },
  { cssVar: '--card', name: 'Card', category: 'surface', dark: '#0D0D0E', light: '#FFFFFF', usage: 'Primary flat bento card' },
  { cssVar: '--well', name: 'Well', category: 'surface', dark: '#161618', light: '#ECECEE', usage: 'Inset inputs, progress tracks, chips' },
  { cssVar: '--border', name: 'Border', category: 'surface', dark: '#242428', light: '#D9D9DE', usage: '1px crisp hairline dividers' },
  { cssVar: '--glass', name: 'Glass', category: 'surface', dark: 'rgba(13, 13, 14, 0.92)', light: 'rgba(255, 255, 255, 0.92)', usage: 'Glass Split bottom nav surface' },

  { cssVar: '--fg', name: 'Foreground', category: 'text', dark: '#FFFFFF', light: '#09090B', usage: 'Primary titles, KPI figures, ink' },
  { cssVar: '--muted', name: 'Muted', category: 'text', dark: '#9E9EA6', light: '#52525B', usage: 'Body copy, secondary metadata' },
  { cssVar: '--subtle', name: 'Subtle', category: 'text', dark: '#64646C', light: '#868690', usage: '.recon-micro uppercase mono labels' },

  { cssVar: '--accent', name: 'Accent', category: 'semantic', dark: '#22C55E', light: '#15803D', usage: 'Primary CTA, active nav, healthy bar' },
  { cssVar: '--accent-fg', name: 'Accent Ink', category: 'semantic', dark: '#041309', light: '#FFFFFF', usage: 'Text/icon ink on accent background' },
  { cssVar: '--accent-soft', name: 'Accent Soft', category: 'semantic', dark: 'rgba(34, 197, 94, 0.16)', light: 'rgba(21, 128, 61, 0.11)', usage: 'Active pills, healthy status chips' },
  { cssVar: '--warn', name: 'Warning', category: 'semantic', dark: '#FFB800', light: '#D97706', usage: 'Low stock, expiring waiver/permit' },
  { cssVar: '--warn-soft', name: 'Warning Soft', category: 'semantic', dark: 'rgba(255, 184, 0, 0.15)', light: 'rgba(217, 119, 6, 0.11)', usage: 'Soft warning banners & badges' },
  { cssVar: '--danger', name: 'Danger / Live', category: 'semantic', dark: '#FF3B4E', light: '#DC2626', usage: 'Overdue maint, live session dot, delete' },
  { cssVar: '--danger-soft', name: 'Danger Soft', category: 'semantic', dark: 'rgba(255, 59, 78, 0.16)', light: 'rgba(220, 38, 38, 0.10)', usage: 'Soft alert/error surfaces' },

  { cssVar: '--chart-1', name: 'Chart 1', category: 'chart', dark: '#22C55E', light: '#15803D', usage: 'Primary series (accent)' },
  { cssVar: '--chart-2', name: 'Chart 2', category: 'chart', dark: '#FFFFFF', light: '#09090B', usage: 'Secondary series (contrast ink)' },
  { cssVar: '--chart-3', name: 'Chart 3', category: 'chart', dark: '#FFB800', light: '#D97706', usage: 'Tertiary series (amber)' },
  { cssVar: '--chart-4', name: 'Chart 4', category: 'chart', dark: '#9E9EA6', light: '#52525B', usage: 'Neutral series (muted)' },
  { cssVar: '--chart-5', name: 'Chart 5', category: 'chart', dark: '#FF3B4E', light: '#DC2626', usage: 'Alert series (crimson)' },
  { cssVar: '--chart-grid', name: 'Chart Grid', category: 'chart', dark: '#242428', light: '#D9D9DE', usage: 'Recharts hairline gridlines' },
  { cssVar: '--chart-tick', name: 'Chart Tick', category: 'chart', dark: '#64646C', light: '#868690', usage: 'Recharts axis labels' },
]

export interface ColorwayPreset {
  id: string
  name: string
  description: string
  swatchDark: string
  swatchLight: string
  darkVars: Record<string, string>
  lightVars: Record<string, string>
}

export const COLORWAY_PRESETS: ColorwayPreset[] = [
  {
    id: 'recon-green',
    name: 'Recon Black/Green',
    description: 'Production default — pure #000000 / #0D0D0E surfaces with tactical green accent',
    swatchDark: '#22C55E',
    swatchLight: '#15803D',
    darkVars: {},
    lightVars: {},
  },
  {
    id: 'anduril-blue',
    name: 'Anduril Black/Blue',
    description: 'Pure neutral obsidian surfaces with electric cobalt accent',
    swatchDark: '#2F7BFF',
    swatchLight: '#1D5BFF',
    darkVars: {
      '--bg': '#040405',
      '--card': '#0D0E11',
      '--well': '#15171C',
      '--border': '#23262E',
      '--accent': '#2F7BFF',
      '--accent-fg': '#FFFFFF',
      '--accent-soft': 'rgba(47, 123, 255, 0.17)',
      '--chart-1': '#2F7BFF',
    },
    lightVars: {
      '--bg': '#F4F6F9',
      '--card': '#FFFFFF',
      '--well': '#EAEFF5',
      '--border': '#D8E0EA',
      '--accent': '#1D5BFF',
      '--accent-fg': '#FFFFFF',
      '--accent-soft': 'rgba(29, 91, 255, 0.11)',
      '--chart-1': '#1D5BFF',
    },
  },
  {
    id: 'stealth-mono',
    name: 'Stealth B&W',
    description: 'Pure black & white monochrome with high-contrast inverted CTAs',
    swatchDark: '#FFFFFF',
    swatchLight: '#09090B',
    darkVars: {
      '--accent': '#FFFFFF',
      '--accent-fg': '#000000',
      '--accent-soft': 'rgba(255, 255, 255, 0.14)',
      '--chart-1': '#FFFFFF',
    },
    lightVars: {
      '--accent': '#09090B',
      '--accent-fg': '#FFFFFF',
      '--accent-soft': 'rgba(9, 9, 11, 0.09)',
      '--chart-1': '#09090B',
    },
  },
  {
    id: 'range-amber',
    name: 'Range Amber',
    description: 'Pure black canvas with high-visibility range-flag amber accent',
    swatchDark: '#F59E0B',
    swatchLight: '#B45309',
    darkVars: {
      '--accent': '#F59E0B',
      '--accent-fg': '#140B00',
      '--accent-soft': 'rgba(245, 158, 11, 0.17)',
      '--chart-1': '#F59E0B',
    },
    lightVars: {
      '--accent': '#B45309',
      '--accent-fg': '#FFFFFF',
      '--accent-soft': 'rgba(180, 83, 9, 0.11)',
      '--chart-1': '#B45309',
    },
  },
  {
    id: 'crimson-ops',
    name: 'Crimson Ops',
    description: 'Night-vision red accent against pure black bento surfaces',
    swatchDark: '#EF4444',
    swatchLight: '#B91C1C',
    darkVars: {
      '--accent': '#EF4444',
      '--accent-fg': '#FFFFFF',
      '--accent-soft': 'rgba(239, 68, 68, 0.17)',
      '--chart-1': '#EF4444',
    },
    lightVars: {
      '--accent': '#B91C1C',
      '--accent-fg': '#FFFFFF',
      '--accent-soft': 'rgba(185, 28, 28, 0.11)',
      '--chart-1': '#B91C1C',
    },
  },
]

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  }
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b)
}

export function buildColorwayCss(presetId: string, customAccentHex?: string | null): string {
  const preset = COLORWAY_PRESETS.find((p) => p.id === presetId) ?? COLORWAY_PRESETS[0]
  const lightVars: Record<string, string> = { ...preset.lightVars }
  const darkVars: Record<string, string> = { ...preset.darkVars }

  if (customAccentHex) {
    const rgb = hexToRgb(customAccentHex)
    if (rgb) {
      const normalized = `#${customAccentHex.trim().replace(/^#/, '').toUpperCase()}`
      const lum = relativeLuminance(rgb.r, rgb.g, rgb.b)
      const ink = lum > 0.42 ? '#040405' : '#FFFFFF'
      darkVars['--accent'] = normalized
      darkVars['--accent-fg'] = ink
      darkVars['--accent-soft'] = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.17)`
      darkVars['--chart-1'] = normalized

      lightVars['--accent'] = normalized
      lightVars['--accent-fg'] = ink
      lightVars['--accent-soft'] = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.12)`
      lightVars['--chart-1'] = normalized
    }
  }

  const fmt = (vars: Record<string, string>) =>
    Object.entries(vars)
      .map(([k, v]) => `  ${k}: ${v};`)
      .join('\n')

  const blocks: string[] = []
  if (Object.keys(lightVars).length > 0) {
    blocks.push(`:root {\n${fmt(lightVars)}\n}`)
  }
  if (Object.keys(darkVars).length > 0) {
    blocks.push(`.dark {\n${fmt(darkVars)}\n}`)
  }
  return blocks.join('\n')
}

export const DESIGN_TOKENS_JSON = rawTokensJson
