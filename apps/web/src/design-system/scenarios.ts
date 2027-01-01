import type { PreviewPageOverride, PreviewScenario } from './mockApi'

export type ScreenCategory =
  | 'core'
  | 'range-live'
  | 'details'
  | 'tools'
  | 'labs'
  | 'empty-auth'

export interface ScreenSpec {
  id: string
  title: string
  subtitle: string
  category: ScreenCategory
  scenario: PreviewScenario
  pathname?: string
  hash?: string
  view?: 'cards' | 'list'
  dsPage?: PreviewPageOverride
  badges: string[]
}

export const SCREEN_CATEGORIES: { id: 'all' | ScreenCategory; label: string }[] = [
  { id: 'all', label: 'All Screens' },
  { id: 'range-live', label: 'Range Day & Live Firing' },
  { id: 'core', label: 'Core Tabs' },
  { id: 'details', label: 'Detail Views' },
  { id: 'tools', label: 'Tools & Vault' },
  { id: 'labs', label: 'Training Labs' },
  { id: 'empty-auth', label: 'Empty & Auth' },
]

export const SCREEN_CATALOG: ScreenSpec[] = [
  // ── Range Day & Live Firing (Front and center for visual QA) ──
  {
    id: 'live-range-deck',
    title: 'Live Range Firing',
    subtitle: 'Active swipeable weapon deck, shot counter, bag, paperwork & range pass',
    category: 'range-live',
    scenario: 'live-range',
    dsPage: 'range-day',
    badges: ['LIVE SESSION', 'SWIPE DECK', 'NFA'],
  },
  {
    id: 'home-live-banner',
    title: 'Home — Live Session Active',
    subtitle: 'Dashboard with active firing banner + red Resume bottom nav orb',
    category: 'range-live',
    scenario: 'live-range',
    hash: '#/home',
    dsPage: 'dashboard',
    badges: ['LIVE BANNER', 'NAV REC'],
  },
  {
    id: 'wizard-start',
    title: 'Range Day Wizard — Start Now',
    subtitle: 'Range picker w/ ammo-rule alerts, weapon/ammo/gear packing',
    category: 'range-live',
    scenario: 'wizard-start',
    dsPage: 'range-day-start',
    badges: ['WIZARD', 'RULE ALERTS'],
  },
  {
    id: 'wizard-stage',
    title: 'Range Day Wizard — Stage Pack',
    subtitle: 'Pre-pack loadout & essentials checklist ahead of range trip',
    category: 'range-live',
    scenario: 'wizard-stage',
    dsPage: 'range-day-stage',
    badges: ['STAGED PACK'],
  },

  // ── Core Bottom-Nav Tabs ──
  {
    id: 'home-populated',
    title: 'Home — Populated & Staged',
    subtitle: 'KPI bento grid, staged pack loadout card, range activity & backup widget',
    category: 'core',
    scenario: 'populated',
    hash: '#/home',
    badges: ['BENTO', 'STAGED NAV'],
  },
  {
    id: 'ammo-cards',
    title: 'Ammo — Cards View',
    subtitle: 'Caliber cards with In/Low/Empty stock highlights & filters',
    category: 'core',
    scenario: 'populated',
    hash: '#/ammo',
    view: 'cards',
    badges: ['CARDS', 'STOCK STATES'],
  },
  {
    id: 'ammo-list',
    title: 'Ammo — List View',
    subtitle: 'Compact tabular rows for scanning calibers, brands & grains',
    category: 'core',
    scenario: 'populated',
    hash: '#/ammo',
    view: 'list',
    badges: ['LIST'],
  },
  {
    id: 'guns-cards',
    title: 'Guns — Cards View',
    subtitle: 'Firearm bento cards with maintenance-due alert, NFA badges & safe gear',
    category: 'core',
    scenario: 'populated',
    hash: '#/guns',
    view: 'cards',
    badges: ['CARDS', 'MAINT DUE', 'NFA'],
  },
  {
    id: 'guns-list',
    title: 'Guns — List View',
    subtitle: 'Compact firearm list with round counts & due-for-cleaning indicators',
    category: 'core',
    scenario: 'populated',
    hash: '#/guns',
    view: 'list',
    badges: ['LIST', 'MAINT DUE'],
  },
  {
    id: 'range-hub',
    title: 'Range Hub & Ledger',
    subtitle: 'Staged pack checklist card, past range sessions & transaction history',
    category: 'core',
    scenario: 'populated',
    hash: '#/range',
    badges: ['STAGED', 'LEDGER'],
  },

  // ── Detail Drill-Downs ──
  {
    id: 'caliber-detail',
    title: 'Caliber Detail — 9mm',
    subtitle: 'Weighted avg PPR, multi-load burndown chart & grouped range sessions',
    category: 'details',
    scenario: 'populated',
    hash: '#/ammo/9mm',
    badges: ['CHARTS', 'PPR'],
  },
  {
    id: 'weapon-detail-nfa',
    title: 'Weapon Detail — MK18 SBR',
    subtitle: '12-week firing bar chart, maintenance progress, mounted suppressor & NFA stamps',
    category: 'details',
    scenario: 'populated',
    hash: '#/guns/101',
    badges: ['NFA SBR', 'CHARTS', 'DOCS'],
  },
  {
    id: 'weapon-detail-maint',
    title: 'Weapon Detail — Staccato (Maint Due)',
    subtitle: 'Overdue cleaning schedule alert state, magazines, optic & shot timeline',
    category: 'details',
    scenario: 'populated',
    hash: '#/guns/102',
    badges: ['OVERDUE', 'PISTOL'],
  },

  // ── Tools & Sub-Pages ──
  {
    id: 'tools-hub',
    title: 'Tools Hub',
    subtitle: '6-card launcher grid for Labs, PPR Calculator, Ranges, Vault & Backup',
    category: 'tools',
    scenario: 'populated',
    hash: '#/tools',
    badges: ['HUB'],
  },
  {
    id: 'documents-vault',
    title: 'Documents & Vault',
    subtitle: 'NFA stamps & pending Form 4, expiring CCW permit alert, .EFT & insurance export',
    category: 'tools',
    scenario: 'populated',
    hash: '#/vault',
    badges: ['NFA', 'EXPIRING ALERT'],
  },
  {
    id: 'ranges-hub',
    title: 'Saved Ranges & Passes',
    subtitle: 'Renewal/waiver alert banner, digital Scan Boost barcode & ammo rule chips',
    category: 'tools',
    scenario: 'populated',
    hash: '#/ranges',
    badges: ['BARCODE', 'RENEWAL ALERT'],
  },
  {
    id: 'backup-restore',
    title: 'Backup & Restore',
    subtitle: 'Full ZIP & JSON export/import with sensitive vault toggle',
    category: 'tools',
    scenario: 'populated',
    hash: '#/backup',
    badges: ['EXPORT / IMPORT'],
  },

  // ── Standalone Training Labs ──
  {
    id: 'drill-lab',
    title: 'Drill & Cue Lab',
    subtitle: 'Dry-fire / live-fire audio timer, preset drills, par controls & logs',
    category: 'labs',
    scenario: 'populated',
    pathname: '/drill-lab',
    badges: ['STANDALONE', 'AUDIO TIMER'],
  },
  {
    id: 'target-lab',
    title: 'Target Photo Lab',
    subtitle: 'OpenCV 4-corner alignment, hole diffing, MPI & Ghost Camera controls',
    category: 'labs',
    scenario: 'populated',
    pathname: '/target-lab',
    badges: ['STANDALONE', 'OPENCV'],
  },

  // ── Empty States & Auth ──
  {
    id: 'home-empty',
    title: 'Home — First Run & Onboarding',
    subtitle: 'Empty armory state with OnboardingHomeCard progress checklist',
    category: 'empty-auth',
    scenario: 'empty',
    hash: '#/home',
    badges: ['EMPTY', 'ONBOARDING'],
  },
  {
    id: 'ammo-empty',
    title: 'Ammo — Empty State',
    subtitle: 'First-run dashed callout for creating initial ammo types',
    category: 'empty-auth',
    scenario: 'empty',
    hash: '#/ammo',
    badges: ['EMPTY'],
  },
  {
    id: 'guns-empty',
    title: 'Guns — Empty State',
    subtitle: 'First-run callout when no firearms are registered yet',
    category: 'empty-auth',
    scenario: 'empty',
    hash: '#/guns',
    badges: ['EMPTY'],
  },
  {
    id: 'auth-signin',
    title: 'Auth — Sign In / Sign Up',
    subtitle: 'Standalone authentication card with show/hide password & mode toggle',
    category: 'empty-auth',
    scenario: 'auth',
    hash: '#/home',
    badges: ['AUTH'],
  },
]

export function buildPreviewUrl(
  spec: ScreenSpec,
  opts: {
    theme: 'dark' | 'light'
    colorwayId: string
    customAccent?: string | null
  },
): string {
  const basePath = spec.pathname ?? '/'
  const params = new URLSearchParams()
  params.set('ds-preview', '1')
  params.set('scenario', spec.scenario)
  params.set('theme', opts.theme)
  if (spec.view) params.set('view', spec.view)
  if (spec.dsPage) params.set('ds-page', spec.dsPage)
  if (opts.colorwayId && opts.colorwayId !== 'recon-green') {
    params.set('colorway', opts.colorwayId)
  }
  if (opts.customAccent) {
    params.set('accent', opts.customAccent)
  }
  const hash = spec.hash ?? ''
  return `${basePath}?${params.toString()}${hash}`
}
