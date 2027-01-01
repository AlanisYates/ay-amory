import { buildColorwayCss } from './tokens'

export type PreviewScenario =
  | 'populated'
  | 'empty'
  | 'live-range'
  | 'wizard-start'
  | 'wizard-stage'
  | 'auth'

export type PreviewPageOverride =
  | 'dashboard'
  | 'range-day'
  | 'range-day-start'
  | 'range-day-stage'

const DS_STYLE_ID = 'ds-colorway-override'

function isoDaysAgo(days: number, extraMinutes = 0): string {
  return new Date(Date.now() - days * 86_400_000 - extraMinutes * 60_000).toISOString()
}

function isoDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString()
}

function isoMinutesAgo(mins: number): string {
  return new Date(Date.now() - mins * 60_000).toISOString()
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makePlaceholderSvgBlob(label: string, accent = '#22C55E'): Blob {
  const safe = label.replace(/[<>&"]/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
    <rect width="640" height="420" fill="#0D0D0E"/>
    <rect x="20" y="20" width="600" height="380" rx="14" fill="#161618" stroke="#242428" stroke-width="2"/>
    <circle cx="320" cy="195" r="88" fill="none" stroke="#242428" stroke-width="2"/>
    <circle cx="320" cy="195" r="52" fill="none" stroke="${accent}" stroke-opacity="0.45" stroke-width="2"/>
    <circle cx="320" cy="195" r="16" fill="none" stroke="${accent}" stroke-width="2.5"/>
    <circle cx="312" cy="188" r="5" fill="${accent}"/>
    <circle cx="327" cy="197" r="5" fill="${accent}"/>
    <circle cx="318" cy="204" r="5" fill="${accent}"/>
    <line x1="210" y1="195" x2="430" y2="195" stroke="#242428" stroke-width="1.5"/>
    <line x1="320" y1="90" x2="320" y2="300" stroke="#242428" stroke-width="1.5"/>
    <text x="320" y="346" text-anchor="middle" font-family="ui-monospace, monospace" font-size="14" font-weight="600" letter-spacing="2" fill="#9E9EA6">${safe.toUpperCase()}</text>
  </svg>`
  return new Blob([svg], { type: 'image/svg+xml' })
}

interface MockAmmoType {
  id: number
  userId: number
  name: string
  caliber: string
  grain: number | null
  brand: string | null
  description: string | null
}

interface MockTxEntry {
  id: number
  ammoTypeId: number
  quantity: number
  location: string
  isBalancing: boolean
}

interface MockTransaction {
  id: number
  type: string
  note: string | null
  occurredAt: string
  price: number | null
  vendor: string | null
  rangeDaySessionId: number | null
  entries: MockTxEntry[]
}

interface MockWeapon {
  id: number
  userId: number
  name: string
  brand: string | null
  caliber: string
  type: string
  serialNumber: string | null
  notes: string | null
  cleaningIntervalRounds: number | null
  cleaningIntervalDays: number | null
  initialRounds: number
  purchasedAt?: string | null
  vendor?: string | null
  purchasePriceCents?: number | null
  fflName?: string | null
  fflTransferFeeCents?: number | null
  orderNumber?: string | null
  isNfa: boolean
  nfaStatus?: string | null
  nfaType?: string | null
  nfaFormType?: string | null
  nfaControlNumber?: string | null
  nfaSubmittedAt?: string | null
  nfaApprovedAt?: string | null
  nfaRegistrationType?: string | null
  nfaTrustDocumentId?: number | null
  createdAt: string
}

interface MockMaintSchedule {
  id: number
  weaponId: number
  name: string
  tier: string
  intervalRounds: number | null
  intervalDays: number | null
  supersedes: number[]
  notes: string | null
}

interface MockMaintLog {
  id: number
  weaponId: number
  scheduleId: number | null
  title: string
  performedAt: string
  roundCountAtMaintenance: number
  note: string | null
}

interface MockMagazine {
  id: number
  weaponId: number
  brand: string | null
  model: string | null
  caliber: string
  capacity: number
  quantity: number
  notes: string | null
}

interface MockAccessory {
  id: number
  weaponId: number | null
  name: string
  category: string
  brand?: string | null
  model?: string | null
  serialNumber?: string | null
  zeroDistanceYards?: number | null
  mounted?: boolean
  notes?: string | null
  isNfa?: boolean
  nfaStatus?: string | null
  nfaType?: string | null
  nfaFormType?: string | null
  nfaControlNumber?: string | null
  nfaSubmittedAt?: string | null
  nfaApprovedAt?: string | null
  nfaRegistrationType?: string | null
  nfaTrustDocumentId?: number | null
  purchasePriceCents?: number | null
}

interface MockBagItem {
  ammoTypeId: number
  taken: number
  acquired: number
  inBag: number
}

interface MockGunLoaded {
  weaponId: number
  ammoTypeId: number
  rounds: number
  loadedAt?: string | null
}

interface MockRangeString {
  id: number
  sessionId: number
  transactionId: number
  weaponId: number
  ammoTypeId: number
  rounds: number
  occurredAt: string
  note: string | null
}

interface MockRangeDay {
  id: number
  rangeId: number | null
  note: string | null
  startedAt: string | null
  endedAt: string | null
  status: 'staged' | 'active' | 'ended'
  weapons: MockWeapon[]
  bag: MockBagItem[]
  gunLoaded: MockGunLoaded[]
  strings: MockRangeString[]
  rangeGear: Record<string, unknown> | null
}

interface MockSavedRange {
  id: number
  userId: number
  name: string
  address?: string | null
  phone?: string | null
  environment: string
  isHome: boolean
  ruleTags: string[]
  caliberLimits?: string | null
  bookingUrl?: string | null
  hours?: string | null
  notes?: string | null
  hasMembership: boolean
  membershipTier?: string | null
  memberId?: string | null
  barcodeValue?: string | null
  barcodeFormat: string
  billingCycle?: string | null
  membershipCostCents?: number | null
  autoRenew: boolean
  renewalDate?: string | null
  waiverExpiresAt?: string | null
  perks?: string | null
  cardPhotoDocumentId?: number | null
  createdAt: string
  updatedAt: string
}

interface MockDocument {
  id: number
  userId: number
  entityType: string
  entityId: number
  category: string
  title: string
  originalFilename: string
  storageKey: string
  mimeType: string
  sizeBytes: number
  sha256: string
  documentDate: string | null
  expiresAt: string | null
  showInRangeWallet: boolean
  notes: string | null
  createdAt: string
  updatedAt: string
}

interface MockPhoto {
  id: number
  userId: number
  entityType: string
  entityId: number
  caption: string
  sortOrder: number
  isPrimary: boolean
  mimeType: string
  sizeBytes: number
  createdAt: string
}

interface MockStore {
  user: { id: number; email: string; firstName: string }
  ammoTypes: MockAmmoType[]
  balances: Record<number, number>
  transactions: MockTransaction[]
  weapons: MockWeapon[]
  firingTotals: Record<number, number>
  maintenance: Record<number, { schedules: MockMaintSchedule[]; logs: MockMaintLog[] }>
  magazinesByWeaponId: Record<number, MockMagazine[]>
  accessoriesByWeaponId: Record<number, MockAccessory[]>
  unassignedAccessories: MockAccessory[]
  rangeDays: MockRangeDay[]
  ranges: MockSavedRange[]
  documents: MockDocument[]
  photos: MockPhoto[]
  nextId: number
}

function buildMockStore(scenario: PreviewScenario): MockStore {
  const user = { id: 1, email: 'alanis@ay-armory.local', firstName: 'Alanis' }

  if (scenario === 'empty' || scenario === 'auth') {
    return {
      user,
      ammoTypes: [],
      balances: {},
      transactions: [],
      weapons: [],
      firingTotals: {},
      maintenance: {},
      magazinesByWeaponId: {},
      accessoriesByWeaponId: {},
      unassignedAccessories: [],
      rangeDays: [],
      ranges: [],
      documents: [],
      photos: [],
      nextId: 1000,
    }
  }

  const ammoTypes = [
    { id: 1, userId: 1, name: 'Blazer Brass 124gr FMJ', caliber: '9mm', grain: 124, brand: 'CCI', description: 'Range training brass case' },
    { id: 2, userId: 1, name: 'HST 124gr JHP', caliber: '9mm', grain: 124, brand: 'Federal', description: 'Carry defensive load' },
    { id: 3, userId: 1, name: 'XM193 55gr FMJ', caliber: '5.56 NATO', grain: 55, brand: 'PMC', description: 'Brass case 55gr range load' },
    { id: 4, userId: 1, name: 'M855 62gr Green Tip', caliber: '5.56 NATO', grain: 62, brand: 'Winchester', description: 'Steel penetrator green tip' },
    { id: 5, userId: 1, name: 'Subsonic 200gr OTM', caliber: '.300 BLK', grain: 200, brand: 'Hornady', description: 'Suppressed subsonic load' },
    { id: 6, userId: 1, name: 'Mini-Mag 40gr CPRN', caliber: '.22 LR', grain: 40, brand: 'CCI', description: 'Plinking copper-plated' },
  ]

  const balances: Record<number, number> = {
    1: 1150,
    2: 300,
    3: 640,
    4: 100,
    5: 120, // low stock (< 200)
    6: 0,   // empty stock
  }

  const weapons = [
    {
      id: 101,
      userId: 1,
      name: 'MK18 Mod 1',
      brand: 'Daniel Defense',
      caliber: '5.56 NATO',
      type: 'rifle',
      serialNumber: 'DD-048291',
      notes: '10.3" SBR · Aimpoint T2 · SureFire 3-prong',
      cleaningIntervalRounds: 1000,
      cleaningIntervalDays: 90,
      initialRounds: 200,
      purchasedAt: isoDaysAgo(410),
      vendor: 'Silencer Shop / Primary Arms',
      purchasePriceCents: 215000,
      fflName: 'Ironclad Tactical FFL',
      fflTransferFeeCents: 3500,
      orderNumber: 'PA-99412',
      isNfa: true,
      nfaStatus: 'approved',
      nfaType: 'sbr',
      nfaFormType: 'form_1',
      nfaControlNumber: '2025-184920',
      nfaSubmittedAt: isoDaysAgo(380),
      nfaApprovedAt: isoDaysAgo(342),
      nfaRegistrationType: 'trust',
      nfaTrustDocumentId: 303,
      createdAt: isoDaysAgo(410),
    },
    {
      id: 102,
      userId: 1,
      name: 'Staccato P DPO',
      brand: 'Staccato',
      caliber: '9mm',
      type: 'pistol',
      serialNumber: 'TX2011-7712',
      notes: '4.4" steel frame · Trijicon RMR HD · X300T',
      cleaningIntervalRounds: 1000,
      cleaningIntervalDays: 60,
      initialRounds: 0,
      purchasedAt: isoDaysAgo(290),
      vendor: 'Staccato Direct',
      purchasePriceCents: 259900,
      fflName: 'Ironclad Tactical FFL',
      fflTransferFeeCents: 3500,
      orderNumber: 'ST-44019',
      isNfa: false,
      nfaStatus: null,
      nfaType: null,
      nfaFormType: null,
      nfaControlNumber: null,
      nfaSubmittedAt: null,
      nfaApprovedAt: null,
      nfaRegistrationType: null,
      nfaTrustDocumentId: null,
      createdAt: isoDaysAgo(290),
    },
    {
      id: 103,
      userId: 1,
      name: 'MCX Rattler LT',
      brand: 'SIG Sauer',
      caliber: '.300 BLK',
      type: 'pistol',
      serialNumber: 'SIG-663109',
      notes: '6.75" suppressed home-defense setup',
      cleaningIntervalRounds: 750,
      cleaningIntervalDays: 120,
      initialRounds: 100,
      purchasedAt: isoDaysAgo(160),
      vendor: 'EuroOptic',
      purchasePriceCents: 269900,
      fflName: 'Ironclad Tactical FFL',
      fflTransferFeeCents: 3500,
      orderNumber: 'EO-11820',
      isNfa: false,
      nfaStatus: null,
      nfaType: null,
      nfaFormType: null,
      nfaControlNumber: null,
      nfaSubmittedAt: null,
      nfaApprovedAt: null,
      nfaRegistrationType: null,
      nfaTrustDocumentId: null,
      createdAt: isoDaysAgo(160),
    },
    {
      id: 104,
      userId: 1,
      name: 'Mark IV Tactical',
      brand: 'Ruger',
      caliber: '.22 LR',
      type: 'pistol',
      serialNumber: 'RUG-401822',
      notes: 'Threaded .22 trainer',
      cleaningIntervalRounds: 500,
      cleaningIntervalDays: 90,
      initialRounds: 0,
      purchasedAt: isoDaysAgo(210),
      vendor: 'Local FFL',
      purchasePriceCents: 54900,
      fflName: 'Ironclad Tactical FFL',
      fflTransferFeeCents: 2500,
      orderNumber: null,
      isNfa: false,
      nfaStatus: null,
      nfaType: null,
      nfaFormType: null,
      nfaControlNumber: null,
      nfaSubmittedAt: null,
      nfaApprovedAt: null,
      nfaRegistrationType: null,
      nfaTrustDocumentId: null,
      createdAt: isoDaysAgo(210),
    },
  ]

  const firingTotals: Record<number, number> = {
    101: 1420,
    102: 2640,
    103: 480,
    104: 850,
  }

  const maintenance: Record<number, { schedules: MockMaintSchedule[]; logs: MockMaintLog[] }> = {
    101: {
      schedules: [
        { id: 1, weaponId: 101, name: 'Field Strip & Lube', tier: 'field_strip', intervalRounds: 500, intervalDays: 60, supersedes: [], notes: 'BCG & gas rings' },
        { id: 2, weaponId: 101, name: 'Deep Clean & Torque Check', tier: 'deep_clean', intervalRounds: 2000, intervalDays: 180, supersedes: [1], notes: 'Inspect extractor spring' },
      ],
      logs: [
        { id: 11, weaponId: 101, scheduleId: 1, title: 'Field Strip & Lube', performedAt: isoDaysAgo(18), roundCountAtMaintenance: 1180, note: 'Replaced lube, checked suppressor mount' },
      ],
    },
    102: {
      schedules: [
        { id: 3, weaponId: 102, name: '2011 Field Strip & Rails', tier: 'field_strip', intervalRounds: 500, intervalDays: 45, supersedes: [], notes: 'Clean rails & extractor tunnel' },
      ],
      logs: [
        // 2640 - 1920 = 720 rounds since clean (> 500 interval) => OVERDUE
        { id: 12, weaponId: 102, scheduleId: 3, title: '2011 Field Strip & Rails', performedAt: isoDaysAgo(52), roundCountAtMaintenance: 1920, note: 'Swapped recoil spring' },
      ],
    },
    103: {
      schedules: [
        { id: 4, weaponId: 103, name: 'Piston & Suppressor Clean', tier: 'field_strip', intervalRounds: 750, intervalDays: 120, supersedes: [], notes: null },
      ],
      logs: [
        { id: 13, weaponId: 103, scheduleId: 4, title: 'Piston & Suppressor Clean', performedAt: isoDaysAgo(24), roundCountAtMaintenance: 320, note: 'Clean gas plug' },
      ],
    },
    104: { schedules: [], logs: [] },
  }

  const magazinesByWeaponId: Record<number, MockMagazine[]> = {
    101: [
      { id: 201, weaponId: 101, brand: 'Magpul', model: 'PMAG Gen M3', caliber: '5.56 NATO', capacity: 30, quantity: 8, notes: 'Windowed black' },
      { id: 202, weaponId: 101, brand: 'SureFeed', model: 'E2', caliber: '5.56 NATO', capacity: 30, quantity: 4, notes: null },
    ],
    102: [
      { id: 203, weaponId: 102, brand: 'Staccato', model: '2011 G3', caliber: '9mm', capacity: 17, quantity: 5, notes: 'Flush fit' },
      { id: 204, weaponId: 102, brand: 'Staccato', model: '2011 G3', caliber: '9mm', capacity: 20, quantity: 3, notes: 'Extended' },
    ],
    103: [
      { id: 205, weaponId: 103, brand: 'Lancer', model: 'L5AWM 300BLK', caliber: '.300 BLK', capacity: 30, quantity: 4, notes: 'Marked subsonic' },
    ],
    104: [
      { id: 206, weaponId: 104, brand: 'Ruger', model: 'Factory', caliber: '.22 LR', capacity: 10, quantity: 4, notes: null },
    ],
  }

  const accessoriesByWeaponId: Record<number, MockAccessory[]> = {
    101: [
      {
        id: 301,
        weaponId: 101,
        name: 'SOCOM556-RC2',
        category: 'suppressor',
        brand: 'SureFire',
        model: 'RC2',
        serialNumber: 'SF-RC2-9014',
        zeroDistanceYards: null,
        mounted: true,
        notes: 'Dedicated 5.56 QD suppressor',
        isNfa: true,
        nfaStatus: 'approved',
        nfaType: 'suppressor',
        nfaFormType: 'form_4',
        nfaControlNumber: '2025-512008',
        nfaSubmittedAt: isoDaysAgo(460),
        nfaApprovedAt: isoDaysAgo(375),
        nfaRegistrationType: 'trust',
        nfaTrustDocumentId: 303,
        purchasePriceCents: 109900,
      },
      {
        id: 302,
        weaponId: 101,
        name: 'Aimpoint Micro T-2',
        category: 'optic',
        brand: 'Aimpoint',
        model: 'Micro T-2',
        serialNumber: null,
        zeroDistanceYards: 50,
        mounted: true,
        notes: 'Unity FAST 2.26" mount',
        isNfa: false,
        purchasePriceCents: 84900,
      },
    ],
    102: [
      {
        id: 303,
        weaponId: 102,
        name: 'Trijicon RMR HD 3.25 MOA',
        category: 'optic',
        brand: 'Trijicon',
        model: 'RMR HD',
        serialNumber: null,
        zeroDistanceYards: 15,
        mounted: true,
        notes: 'Dawson precision plate',
        isNfa: false,
        purchasePriceCents: 68900,
      },
    ],
    103: [
      {
        id: 304,
        weaponId: 103,
        name: 'Nomad-30 Ti',
        category: 'suppressor',
        brand: 'Dead Air',
        model: 'Nomad Ti',
        serialNumber: 'DA-N30-4410',
        zeroDistanceYards: null,
        mounted: true,
        notes: 'eForm 4 waiting on approval',
        isNfa: true,
        nfaStatus: 'pending',
        nfaType: 'suppressor',
        nfaFormType: 'form_4',
        nfaControlNumber: '2026-881204',
        nfaSubmittedAt: isoDaysAgo(64),
        nfaApprovedAt: null,
        nfaRegistrationType: 'trust',
        nfaTrustDocumentId: 303,
        purchasePriceCents: 99500,
      },
    ],
    104: [],
  }

  const unassignedAccessories = [
    {
      id: 305,
      weaponId: null,
      name: 'Peltor ComTac V',
      category: 'other',
      brand: '3M',
      model: 'ComTac V',
      serialNumber: null,
      zeroDistanceYards: null,
      mounted: false,
      notes: 'Gel cups installed',
      isNfa: false,
      purchasePriceCents: 54900,
    },
    {
      id: 306,
      weaponId: null,
      name: 'Garmin Xero C1 Pro',
      category: 'other',
      brand: 'Garmin',
      model: 'Xero C1 Pro',
      serialNumber: null,
      zeroDistanceYards: null,
      mounted: false,
      notes: 'Chronograph',
      isNfa: false,
      purchasePriceCents: 59900,
    },
  ]

  const ranges = [
    {
      id: 1,
      userId: 1,
      name: 'Ironclad Tactical Indoor',
      address: '440 Industrial Pkwy, Suite B',
      phone: '(512) 555-0194',
      environment: 'indoor',
      isHome: true,
      ruleTags: ['no_steel_case', 'no_green_tip', 'nfa_allowed', 'holster_draw_ok'],
      caliberLimits: 'Up to .308 Win (brass only)',
      bookingUrl: 'https://example.com/book/ironclad',
      hours: 'Daily 09:00–21:00',
      notes: '25-yard climate controlled bays; ask for bay 4 for holster work.',
      hasMembership: true,
      membershipTier: 'Executive Unlimited',
      memberId: 'IC-884210',
      barcodeValue: 'IC-884210',
      barcodeFormat: 'code128',
      billingCycle: 'annual',
      membershipCostCents: 49900,
      autoRenew: true,
      renewalDate: isoDaysFromNow(75),
      waiverExpiresAt: isoDaysFromNow(9),
      perks: 'Priority lane booking, free guest pass/mo, 10% ammo discount',
      cardPhotoDocumentId: null,
      createdAt: isoDaysAgo(200),
      updatedAt: isoDaysAgo(5),
    },
    {
      id: 2,
      userId: 1,
      name: 'Timberline Outdoor 300yd',
      address: '8920 County Rd 14',
      phone: '(512) 555-0148',
      environment: 'outdoor',
      isHome: false,
      ruleTags: ['nfa_allowed', 'holster_draw_ok'],
      caliberLimits: 'Up to .338 Lapua on rifle line',
      bookingUrl: null,
      hours: 'Wed–Sun 08:00–18:00',
      notes: 'Steel bays at 100/200/300yd + tactical pistol pits.',
      hasMembership: true,
      membershipTier: 'Annual Range Pass',
      memberId: 'TL-30914',
      barcodeValue: 'TL-30914',
      barcodeFormat: 'code128',
      billingCycle: 'annual',
      membershipCostCents: 28000,
      autoRenew: false,
      renewalDate: isoDaysFromNow(19),
      waiverExpiresAt: isoDaysFromNow(180),
      perks: 'Private tactical bays, steel targets included',
      cardPhotoDocumentId: null,
      createdAt: isoDaysAgo(140),
      updatedAt: isoDaysAgo(12),
    },
    {
      id: 3,
      userId: 1,
      name: 'Civic Conservation Range',
      address: '1200 River Bend Rd',
      phone: '(512) 555-0112',
      environment: 'outdoor',
      isHome: false,
      ruleTags: ['no_rapid_fire', 'no_shotgun'],
      caliberLimits: 'Bench rest only',
      bookingUrl: null,
      hours: 'Sat–Sun 09:00–17:00',
      notes: 'Public county benches — bring stapler.',
      hasMembership: false,
      membershipTier: null,
      memberId: null,
      barcodeValue: null,
      barcodeFormat: 'code128',
      billingCycle: null,
      membershipCostCents: null,
      autoRenew: false,
      renewalDate: null,
      waiverExpiresAt: null,
      perks: null,
      cardPhotoDocumentId: null,
      createdAt: isoDaysAgo(90),
      updatedAt: isoDaysAgo(90),
    },
  ]

  const documents = [
    {
      id: 301,
      userId: 1,
      entityType: 'weapon',
      entityId: 101,
      category: 'tax_stamp',
      title: 'MK18 Mod 1 — Approved Form 1 SBR',
      originalFilename: 'mk18-form1-stamp.pdf',
      storageKey: 'mock/mk18-form1-stamp.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 248_120,
      sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      documentDate: isoDaysAgo(342),
      expiresAt: null,
      showInRangeWallet: true,
      notes: 'Keep digital copy on phone for SBR transport',
      createdAt: isoDaysAgo(340),
      updatedAt: isoDaysAgo(340),
    },
    {
      id: 302,
      userId: 1,
      entityType: 'accessory',
      entityId: 301,
      category: 'tax_stamp',
      title: 'SOCOM556-RC2 — Approved Form 4',
      originalFilename: 'socom556-rc2-form4.pdf',
      storageKey: 'mock/socom556-rc2-form4.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 312_400,
      sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      documentDate: isoDaysAgo(375),
      expiresAt: null,
      showInRangeWallet: true,
      notes: 'Mounted on MK18 Mod 1',
      createdAt: isoDaysAgo(374),
      updatedAt: isoDaysAgo(374),
    },
    {
      id: 303,
      userId: 1,
      entityType: 'user',
      entityId: 1,
      category: 'trust',
      title: 'Yates NFA Gun Trust (Executed)',
      originalFilename: 'yates-nfa-trust.pdf',
      storageKey: 'mock/yates-nfa-trust.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1_120_500,
      sha256: '6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b',
      documentDate: isoDaysAgo(600),
      expiresAt: null,
      showInRangeWallet: true,
      notes: 'Notarized schedule A included',
      createdAt: isoDaysAgo(599),
      updatedAt: isoDaysAgo(100),
    },
    {
      id: 304,
      userId: 1,
      entityType: 'user',
      entityId: 1,
      category: 'permit',
      title: 'State Concealed Carry Permit (LTC)',
      originalFilename: 'ltc-permit.jpg',
      storageKey: 'mock/ltc-permit.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 184_200,
      sha256: 'd4735e3a265e16eee03f59718b9b5d03019c07d8b6c51f90da3a666eec13ab35',
      documentDate: isoDaysAgo(1400),
      expiresAt: isoDaysFromNow(24),
      showInRangeWallet: true,
      notes: 'Renewal reminder set 30d prior',
      createdAt: isoDaysAgo(400),
      updatedAt: isoDaysAgo(400),
    },
    {
      id: 305,
      userId: 1,
      entityType: 'user',
      entityId: 1,
      category: 'eft_fingerprints',
      title: 'Electronic Fingerprints (.EFT)',
      originalFilename: 'alanis-fingerprints.eft',
      storageKey: 'mock/alanis-fingerprints.eft',
      mimeType: 'application/octet-stream',
      sizeBytes: 94_800,
      sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
      documentDate: isoDaysAgo(420),
      expiresAt: null,
      showInRangeWallet: false,
      notes: 'PrintScan EFT for ATF eForms',
      createdAt: isoDaysAgo(420),
      updatedAt: isoDaysAgo(420),
    },
  ]

  const pastSessions: MockRangeDay[] = [
    {
      id: 401,
      rangeId: 1,
      note: 'Bill Drills & Doubles — 9mm',
      startedAt: isoDaysAgo(4, 95),
      endedAt: isoDaysAgo(4, 15),
      status: 'ended',
      weapons: [weapons[1], weapons[0]],
      bag: [
        { ammoTypeId: 1, taken: 250, acquired: 0, inBag: 50 },
        { ammoTypeId: 3, taken: 120, acquired: 0, inBag: 20 },
      ],
      gunLoaded: [],
      strings: [
        { id: 701, sessionId: 401, transactionId: 601, weaponId: 102, ammoTypeId: 1, rounds: 100, occurredAt: isoDaysAgo(4, 70), note: 'Warmup 10yd' },
        { id: 702, sessionId: 401, transactionId: 601, weaponId: 102, ammoTypeId: 1, rounds: 100, occurredAt: isoDaysAgo(4, 45), note: 'Bill drills 1.85s avg' },
        { id: 703, sessionId: 401, transactionId: 602, weaponId: 101, ammoTypeId: 3, rounds: 100, occurredAt: isoDaysAgo(4, 25), note: '50yd confirmation' },
      ],
      rangeGear: {
        magazines: [
          { weaponId: 102, magazineId: 203, label: 'Staccato 17rd', quantity: 4, packed: true },
          { weaponId: 101, magazineId: 201, label: 'Magpul PMAG 30rd', quantity: 3, packed: true },
        ],
        accessories: [
          { weaponId: 101, accessoryId: 301, name: 'SOCOM556-RC2', category: 'suppressor', mounted: true, packed: true },
        ],
        essentials: [
          { id: 'eyes', label: 'Eye protection', packed: true },
          { id: 'ears', label: 'Ear protection', packed: true },
          { id: 'targets', label: 'Targets', packed: true },
        ],
        packedWeaponIds: [101, 102],
        packedAmmoIds: [1, 3],
      },
    },
    {
      id: 402,
      rangeId: 2,
      note: 'Outdoor 100yd Zero & Subsonic Chrono',
      startedAt: isoDaysAgo(12, 120),
      endedAt: isoDaysAgo(12, 20),
      status: 'ended',
      weapons: [weapons[0], weapons[2]],
      bag: [
        { ammoTypeId: 3, taken: 180, acquired: 0, inBag: 0 },
        { ammoTypeId: 5, taken: 80, acquired: 0, inBag: 20 },
      ],
      gunLoaded: [],
      strings: [
        { id: 704, sessionId: 402, transactionId: 603, weaponId: 101, ammoTypeId: 3, rounds: 180, occurredAt: isoDaysAgo(12, 85), note: '100yd steel' },
        { id: 705, sessionId: 402, transactionId: 603, weaponId: 103, ammoTypeId: 5, rounds: 60, occurredAt: isoDaysAgo(12, 40), note: '1045 fps avg on Xero' },
      ],
      rangeGear: null,
    },
    {
      id: 403,
      rangeId: 1,
      note: 'Weekday Pistol Dot Tracking',
      startedAt: isoDaysAgo(21, 70),
      endedAt: isoDaysAgo(21, 10),
      status: 'ended',
      weapons: [weapons[1]],
      bag: [{ ammoTypeId: 1, taken: 200, acquired: 0, inBag: 0 }],
      gunLoaded: [],
      strings: [
        { id: 706, sessionId: 403, transactionId: 604, weaponId: 102, ammoTypeId: 1, rounds: 200, occurredAt: isoDaysAgo(21, 30), note: '15yd transitions' },
      ],
      rangeGear: null,
    },
    {
      id: 404,
      rangeId: 2,
      note: 'Monthly Rifle Standards',
      startedAt: isoDaysAgo(34, 110),
      endedAt: isoDaysAgo(34, 15),
      status: 'ended',
      weapons: [weapons[0], weapons[1]],
      bag: [
        { ammoTypeId: 3, taken: 150, acquired: 0, inBag: 0 },
        { ammoTypeId: 1, taken: 150, acquired: 0, inBag: 0 },
      ],
      gunLoaded: [],
      strings: [
        { id: 707, sessionId: 404, transactionId: 605, weaponId: 101, ammoTypeId: 3, rounds: 150, occurredAt: isoDaysAgo(34, 65), note: 'Ready-ups' },
        { id: 708, sessionId: 404, transactionId: 605, weaponId: 102, ammoTypeId: 1, rounds: 150, occurredAt: isoDaysAgo(34, 35), note: 'Strong/weak hand' },
      ],
      rangeGear: null,
    },
    {
      id: 405,
      rangeId: 1,
      note: 'Rimfire & Trigger Control',
      startedAt: isoDaysAgo(48, 60),
      endedAt: isoDaysAgo(48, 10),
      status: 'ended',
      weapons: [weapons[3]],
      bag: [{ ammoTypeId: 6, taken: 200, acquired: 0, inBag: 0 }],
      gunLoaded: [],
      strings: [
        { id: 709, sessionId: 405, transactionId: 606, weaponId: 104, ammoTypeId: 6, rounds: 200, occurredAt: isoDaysAgo(48, 25), note: '25yd bullseye' },
      ],
      rangeGear: null,
    },
  ]

  const stagedPack: MockRangeDay = {
    id: 499,
    rangeId: 1,
    note: 'Saturday Morning Bays — 9mm + MK18',
    startedAt: null,
    endedAt: null,
    status: 'staged',
    weapons: [weapons[1], weapons[0]],
    bag: [
      { ammoTypeId: 1, taken: 250, acquired: 0, inBag: 250 },
      { ammoTypeId: 3, taken: 150, acquired: 0, inBag: 150 },
    ],
    gunLoaded: [],
    strings: [],
    rangeGear: {
      magazines: [
        { weaponId: 102, magazineId: 203, label: 'Staccato 17rd', quantity: 4, packed: true },
        { weaponId: 101, magazineId: 201, label: 'Magpul PMAG 30rd', quantity: 3, packed: false },
      ],
      accessories: [
        { weaponId: 101, accessoryId: 301, name: 'SOCOM556-RC2', category: 'suppressor', mounted: true, packed: true },
        { weaponId: null, accessoryId: 305, name: 'Peltor ComTac V', category: 'other', mounted: false, packed: true },
      ],
      essentials: [
        { id: 'eyes', label: 'Eye protection', packed: true },
        { id: 'ears', label: 'Ear protection', packed: true },
        { id: 'targets', label: 'Targets', packed: false },
        { id: 'tape', label: 'Staple gun / tape', packed: false },
      ],
      packedWeaponIds: [102],
      packedAmmoIds: [1],
    },
  }

  const liveSession: MockRangeDay = {
    id: 500,
    rangeId: 1,
    note: 'Friday Night Bays — Live Session',
    startedAt: isoMinutesAgo(38),
    endedAt: null,
    status: 'active',
    weapons: [weapons[1], weapons[0], weapons[3]],
    bag: [
      { ammoTypeId: 1, taken: 250, acquired: 0, inBag: 175 },
      { ammoTypeId: 3, taken: 120, acquired: 0, inBag: 60 },
    ],
    gunLoaded: [
      { weaponId: 102, ammoTypeId: 1, rounds: 15, loadedAt: isoMinutesAgo(3) },
      { weaponId: 101, ammoTypeId: 3, rounds: 20, loadedAt: isoMinutesAgo(11) },
    ],
    strings: [
      { id: 801, sessionId: 500, transactionId: 610, weaponId: 102, ammoTypeId: 1, rounds: 17, occurredAt: isoMinutesAgo(29), note: 'Warmup dot acquisition' },
      { id: 802, sessionId: 500, transactionId: 611, weaponId: 102, ammoTypeId: 1, rounds: 17, occurredAt: isoMinutesAgo(22), note: 'Doubles @ 10yd' },
      { id: 803, sessionId: 500, transactionId: 612, weaponId: 102, ammoTypeId: 1, rounds: 26, occurredAt: isoMinutesAgo(14), note: 'Bill drills — 1.79s best' },
      { id: 804, sessionId: 500, transactionId: 613, weaponId: 101, ammoTypeId: 3, rounds: 20, occurredAt: isoMinutesAgo(16), note: 'Zero check 25yd' },
      { id: 805, sessionId: 500, transactionId: 614, weaponId: 101, ammoTypeId: 3, rounds: 20, occurredAt: isoMinutesAgo(8), note: 'Suppressed cadence' },
    ],
    rangeGear: {
      magazines: [
        { weaponId: 102, magazineId: 203, label: 'Staccato 17rd', quantity: 4, packed: true },
        { weaponId: 101, magazineId: 201, label: 'Magpul PMAG 30rd', quantity: 3, packed: true },
      ],
      accessories: [
        { weaponId: 101, accessoryId: 301, name: 'SOCOM556-RC2', category: 'suppressor', mounted: true, packed: true },
        { weaponId: null, accessoryId: 305, name: 'Peltor ComTac V', category: 'other', mounted: false, packed: true },
      ],
      essentials: [
        { id: 'eyes', label: 'Eye protection', packed: true },
        { id: 'ears', label: 'Ear protection', packed: true },
        { id: 'targets', label: 'Targets', packed: true },
        { id: 'chamber-flags', label: 'Chamber flags', packed: true },
      ],
      packedWeaponIds: [101, 102, 104],
      packedAmmoIds: [1, 3],
    },
  }

  const rangeDays =
    scenario === 'live-range'
      ? [liveSession, ...pastSessions]
      : [stagedPack, ...pastSessions]

  const transactions = [
    {
      id: 600,
      type: 'acquisition',
      note: 'Case order — SGAmmo',
      occurredAt: isoDaysAgo(42),
      price: 24500,
      vendor: 'SGAmmo',
      rangeDaySessionId: null,
      entries: [{ id: 1, ammoTypeId: 1, quantity: 1000, location: 'home', isBalancing: false }],
    },
    {
      id: 601,
      type: 'range_day_shoot',
      note: 'Bill Drills & Doubles — 9mm',
      occurredAt: isoDaysAgo(4, 45),
      price: null,
      vendor: null,
      rangeDaySessionId: 401,
      entries: [{ id: 2, ammoTypeId: 1, quantity: -200, location: 'range', isBalancing: false }],
    },
    {
      id: 602,
      type: 'range_day_shoot',
      note: '50yd confirmation',
      occurredAt: isoDaysAgo(4, 25),
      price: null,
      vendor: null,
      rangeDaySessionId: 401,
      entries: [{ id: 3, ammoTypeId: 3, quantity: -100, location: 'range', isBalancing: false }],
    },
    {
      id: 603,
      type: 'acquisition',
      note: '5.56 case restock',
      occurredAt: isoDaysAgo(28),
      price: 43000,
      vendor: 'TargetSportsUSA',
      rangeDaySessionId: null,
      entries: [{ id: 4, ammoTypeId: 3, quantity: 1000, location: 'home', isBalancing: false }],
    },
    {
      id: 604,
      type: 'acquisition',
      note: 'Federal HST defensive',
      occurredAt: isoDaysAgo(55),
      price: 19500,
      vendor: 'Recoil Gunworks',
      rangeDaySessionId: null,
      entries: [{ id: 5, ammoTypeId: 2, quantity: 300, location: 'home', isBalancing: false }],
    },
    {
      id: 605,
      type: 'acquisition',
      note: 'Blazer 124gr top-off',
      occurredAt: isoDaysAgo(16),
      price: 13200,
      vendor: 'AEAmmo',
      rangeDaySessionId: null,
      entries: [{ id: 6, ammoTypeId: 1, quantity: 550, location: 'home', isBalancing: false }],
    },
    {
      id: 606,
      type: 'acquisition',
      note: 'Subsonic 200gr boxes',
      occurredAt: isoDaysAgo(35),
      price: 18400,
      vendor: 'Primary Arms',
      rangeDaySessionId: null,
      entries: [{ id: 7, ammoTypeId: 5, quantity: 200, location: 'home', isBalancing: false }],
    },
    {
      id: 607,
      type: 'range_day_shoot',
      note: 'Outdoor 100yd Zero',
      occurredAt: isoDaysAgo(12, 85),
      price: null,
      vendor: null,
      rangeDaySessionId: 402,
      entries: [
        { id: 8, ammoTypeId: 3, quantity: -180, location: 'range', isBalancing: false },
        { id: 9, ammoTypeId: 5, quantity: -60, location: 'range', isBalancing: false },
      ],
    },
    {
      id: 608,
      type: 'range_day_shoot',
      note: 'Weekday Pistol Dot Tracking',
      occurredAt: isoDaysAgo(21, 30),
      price: null,
      vendor: null,
      rangeDaySessionId: 403,
      entries: [{ id: 10, ammoTypeId: 1, quantity: -200, location: 'range', isBalancing: false }],
    },
  ]

  const photos = [
    {
      id: 901,
      userId: 1,
      entityType: 'weapon',
      entityId: 101,
      caption: 'MK18 Mod 1 · SureFire RC2',
      sortOrder: 0,
      isPrimary: true,
      mimeType: 'image/svg+xml',
      sizeBytes: 1200,
      createdAt: isoDaysAgo(60),
    },
    {
      id: 902,
      userId: 1,
      entityType: 'weapon',
      entityId: 102,
      caption: 'Staccato P DPO · RMR HD',
      sortOrder: 0,
      isPrimary: true,
      mimeType: 'image/svg+xml',
      sizeBytes: 1200,
      createdAt: isoDaysAgo(45),
    },
    {
      id: 903,
      userId: 1,
      entityType: 'range_day',
      entityId: 401,
      caption: 'Target 1 · Baseline',
      sortOrder: 0,
      isPrimary: true,
      mimeType: 'image/svg+xml',
      sizeBytes: 1200,
      createdAt: isoDaysAgo(4, 72),
    },
    {
      id: 904,
      userId: 1,
      entityType: 'range_day',
      entityId: 401,
      caption: 'Target 1 · String 1 · 10rds (10yd)',
      sortOrder: 1,
      isPrimary: false,
      mimeType: 'image/svg+xml',
      sizeBytes: 1200,
      createdAt: isoDaysAgo(4, 50),
    },
  ]

  return {
    user,
    ammoTypes,
    balances,
    transactions,
    weapons,
    firingTotals,
    maintenance,
    magazinesByWeaponId,
    accessoriesByWeaponId,
    unassignedAccessories,
    rangeDays,
    ranges,
    documents,
    photos,
    nextId: 2000,
  }
}

export function createMockApiHandler(scenario: PreviewScenario) {
  const store = buildMockStore(scenario)

  const parseBody = (init?: RequestInit): Record<string, unknown> => {
    if (!init?.body || typeof init.body !== 'string') return {}
    try {
      const parsed: unknown = JSON.parse(init.body)
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  const handleFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(rawUrl, 'http://localhost')
    const path = url.pathname
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()

    // Let Vite assets / HMR / module imports pass through untouched
    const isApi =
      path.startsWith('/auth') ||
      path.startsWith('/ammo') ||
      path.startsWith('/weapons') ||
      path.startsWith('/ranges') ||
      path.startsWith('/documents') ||
      path.startsWith('/photos') ||
      path.startsWith('/export') ||
      path.startsWith('/import')

    if (!isApi) return null

    // ── Auth ──────────────────────────────────────────────────
    if (path === '/auth/me') {
      if (scenario === 'auth') return jsonResponse({ error: 'Unauthorized' }, 401)
      return jsonResponse({ user: store.user })
    }
    if (path === '/auth/login' || path === '/auth/signup') {
      const body = parseBody(init)
      return jsonResponse({
        user: { ...store.user, email: typeof body.email === 'string' && body.email ? body.email : store.user.email },
        token: 'ds-mock-token',
      })
    }

    // ── Ammo Inventory & Types ────────────────────────────────
    if (path === '/ammo/inventory' && method === 'GET') {
      const items = store.ammoTypes.map((t) => ({ ...t, balance: store.balances[t.id] ?? 0 }))
      return jsonResponse(items)
    }
    if (path === '/ammo/types' && method === 'GET') {
      return jsonResponse(store.ammoTypes)
    }
    if (path === '/ammo/types' && method === 'POST') {
      const body = parseBody(init)
      const created: MockAmmoType = {
        id: ++store.nextId,
        userId: 1,
        name: typeof body.name === 'string' ? body.name : 'Custom Load',
        caliber: typeof body.caliber === 'string' ? body.caliber : '9mm',
        grain: typeof body.grain === 'number' ? body.grain : null,
        brand: typeof body.brand === 'string' ? body.brand : null,
        description: typeof body.description === 'string' ? body.description : null,
      }
      store.ammoTypes.push(created)
      store.balances[created.id] = 0
      return jsonResponse(created, 201)
    }
    const ammoTypeTxMatch = path.match(/^\/ammo\/types\/(\d+)\/transactions$/)
    if (ammoTypeTxMatch && method === 'GET') {
      const typeId = Number(ammoTypeTxMatch[1])
      const list = store.transactions.filter((tx) =>
        tx.entries.some((e) => e.ammoTypeId === typeId),
      )
      return jsonResponse(list)
    }
    const ammoTypeIdMatch = path.match(/^\/ammo\/types\/(\d+)$/)
    if (ammoTypeIdMatch) {
      const id = Number(ammoTypeIdMatch[1])
      if (method === 'PATCH') {
        const body = parseBody(init) as Partial<MockAmmoType>
        const idx = store.ammoTypes.findIndex((t) => t.id === id)
        if (idx >= 0) store.ammoTypes[idx] = { ...store.ammoTypes[idx], ...body }
        return jsonResponse(store.ammoTypes[idx] ?? { id })
      }
      if (method === 'DELETE') {
        store.ammoTypes = store.ammoTypes.filter((t) => t.id !== id)
        return jsonResponse({ ok: true })
      }
    }

    // ── Transactions ──────────────────────────────────────────
    if (path === '/ammo/transactions' && method === 'GET') {
      const typeFilter = url.searchParams.get('type')
      const ammoTypeIdFilter = url.searchParams.get('ammoTypeId')
      let list = [...store.transactions]
      if (typeFilter) list = list.filter((tx) => tx.type === typeFilter)
      if (ammoTypeIdFilter) {
        const tid = Number(ammoTypeIdFilter)
        list = list.filter((tx) => tx.entries.some((e) => e.ammoTypeId === tid))
      }
      return jsonResponse(list)
    }
    if (path === '/ammo/transactions' && method === 'POST') {
      const body = parseBody(init)
      const rawEntries = Array.isArray(body.entries) ? (body.entries as Record<string, unknown>[]) : []
      const entries: MockTxEntry[] = rawEntries.map((e) => ({
        id: ++store.nextId,
        ammoTypeId: Number(e.ammoTypeId),
        quantity: Number(e.quantity),
        location: typeof e.location === 'string' ? e.location : 'home',
        isBalancing: Boolean(e.isBalancing),
      }))
      for (const e of entries) {
        if (!e.isBalancing) {
          store.balances[e.ammoTypeId] = Math.max(0, (store.balances[e.ammoTypeId] ?? 0) + e.quantity)
        }
      }
      const tx: MockTransaction = {
        id: ++store.nextId,
        type: typeof body.type === 'string' ? body.type : 'adjustment',
        note: typeof body.note === 'string' ? body.note : null,
        occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : new Date().toISOString(),
        price: typeof body.price === 'number' ? body.price : null,
        vendor: typeof body.vendor === 'string' ? body.vendor : null,
        rangeDaySessionId: null,
        entries,
      }
      store.transactions.unshift(tx)
      return jsonResponse(tx, 201)
    }
    const txIdMatch = path.match(/^\/ammo\/transactions\/(\d+)$/)
    if (txIdMatch) {
      const id = Number(txIdMatch[1])
      if (method === 'GET') {
        const found = store.transactions.find((t) => t.id === id)
        return found ? jsonResponse(found) : jsonResponse({ error: 'Not found' }, 404)
      }
      if (method === 'DELETE') {
        store.transactions = store.transactions.filter((t) => t.id !== id)
        return jsonResponse({ ok: true })
      }
    }

    // ── Range Days ────────────────────────────────────────────
    if (path === '/ammo/range-days' && method === 'GET') {
      return jsonResponse(store.rangeDays)
    }
    if (path === '/ammo/range-days' && method === 'POST') {
      const body = parseBody(init)
      const isStaged = Boolean(body.staged)
      const weaponIds = Array.isArray(body.weaponIds) ? (body.weaponIds as number[]) : []
      const selectedWeapons = store.weapons.filter((w) => weaponIds.includes(w.id))
      const rawAmmo = Array.isArray(body.ammo) ? (body.ammo as Record<string, unknown>[]) : []
      const bag: MockBagItem[] = rawAmmo.map((a) => {
        const qty = Number(a.quantity ?? a.taken ?? 0)
        return {
          ammoTypeId: Number(a.ammoTypeId),
          taken: qty,
          acquired: 0,
          inBag: qty,
        }
      })
      const created: MockRangeDay = {
        id: ++store.nextId,
        rangeId: typeof body.rangeId === 'number' ? body.rangeId : null,
        note: typeof body.note === 'string' ? body.note : 'Range Session',
        startedAt: isStaged ? null : new Date().toISOString(),
        endedAt: null,
        status: isStaged ? 'staged' : 'active',
        weapons: selectedWeapons,
        bag,
        gunLoaded: [],
        strings: [],
        rangeGear:
          body.rangeGear && typeof body.rangeGear === 'object'
            ? (body.rangeGear as Record<string, unknown>)
            : null,
      }
      store.rangeDays.unshift(created)
      return jsonResponse(created, 201)
    }

    const rdActionMatch = path.match(/^\/ammo\/range-days\/(\d+)\/(start|load|shoot|return|acquire|end|gear|range|transactions)$/)
    if (rdActionMatch) {
      const id = Number(rdActionMatch[1])
      const action = rdActionMatch[2]
      const sess = store.rangeDays.find((s) => s.id === id)
      if (!sess) return jsonResponse({ error: 'Session not found' }, 404)

      if (action === 'transactions' && method === 'GET') {
        return jsonResponse(store.transactions.filter((tx) => tx.rangeDaySessionId === id))
      }
      if (action === 'start' && method === 'POST') {
        sess.startedAt = new Date().toISOString()
        sess.status = 'active'
        return jsonResponse(sess)
      }
      if (action === 'gear' && method === 'PATCH') {
        const body = parseBody(init)
        sess.rangeGear =
          body.rangeGear && typeof body.rangeGear === 'object'
            ? (body.rangeGear as Record<string, unknown>)
            : body
        return jsonResponse(sess)
      }
      if (action === 'range' && method === 'PATCH') {
        const body = parseBody(init)
        sess.rangeId = typeof body.rangeId === 'number' ? body.rangeId : null
        return jsonResponse({ id: sess.id, rangeId: sess.rangeId })
      }
      if (action === 'load' && method === 'POST') {
        const body = parseBody(init)
        const weaponId = Number(body.weaponId)
        const ammoTypeId = Number(body.ammoTypeId)
        const rounds = Number(body.rounds ?? 0)
        const bagItem = sess.bag.find((b) => b.ammoTypeId === ammoTypeId)
        const qty = Math.min(rounds, bagItem?.inBag ?? rounds)
        if (bagItem) bagItem.inBag = Math.max(0, bagItem.inBag - qty)
        const existing = sess.gunLoaded.find((g) => g.weaponId === weaponId && g.ammoTypeId === ammoTypeId)
        if (existing) {
          existing.rounds += qty
          existing.loadedAt = new Date().toISOString()
        } else {
          sess.gunLoaded = [...sess.gunLoaded, { weaponId, ammoTypeId, rounds: qty, loadedAt: new Date().toISOString() }]
        }
        return jsonResponse({ bag: sess.bag, gunLoaded: sess.gunLoaded })
      }
      if (action === 'shoot' && method === 'POST') {
        const body = parseBody(init)
        const weaponId = Number(body.weaponId)
        const ammoTypeId = Number(body.ammoTypeId)
        const qty = Number(body.rounds ?? 0)
        const note = typeof body.note === 'string' ? body.note : null
        const existing = sess.gunLoaded.find((g) => g.weaponId === weaponId && g.ammoTypeId === ammoTypeId)
        if (existing) {
          existing.rounds = Math.max(0, existing.rounds - qty)
          sess.gunLoaded = sess.gunLoaded.filter((g) => g.rounds > 0)
        }
        const str: MockRangeString = {
          id: ++store.nextId,
          sessionId: sess.id,
          transactionId: ++store.nextId,
          weaponId,
          ammoTypeId,
          rounds: qty,
          occurredAt: new Date().toISOString(),
          note,
        }
        sess.strings = [...sess.strings, str]
        store.firingTotals[weaponId] = (store.firingTotals[weaponId] ?? 0) + qty
        return jsonResponse({ bag: sess.bag, gunLoaded: sess.gunLoaded, string: str })
      }
      if (action === 'return' && method === 'POST') {
        const body = parseBody(init)
        const weaponId = Number(body.weaponId)
        const ammoTypeId = Number(body.ammoTypeId)
        const qty = Number(body.rounds ?? 0)
        const existing = sess.gunLoaded.find((g) => g.weaponId === weaponId && g.ammoTypeId === ammoTypeId)
        if (existing) {
          existing.rounds = Math.max(0, existing.rounds - qty)
          sess.gunLoaded = sess.gunLoaded.filter((g) => g.rounds > 0)
        }
        const bagItem = sess.bag.find((b) => b.ammoTypeId === ammoTypeId)
        if (bagItem) bagItem.inBag += qty
        return jsonResponse({ bag: sess.bag, gunLoaded: sess.gunLoaded, strings: [] })
      }
      if (action === 'acquire' && method === 'POST') {
        const body = parseBody(init)
        const ammoTypeId = Number(body.ammoTypeId)
        const qty = Number(body.quantity ?? 0)
        const bagItem = sess.bag.find((b) => b.ammoTypeId === ammoTypeId)
        if (bagItem) {
          bagItem.acquired += qty
          bagItem.inBag += qty
        } else {
          sess.bag = [...sess.bag, { ammoTypeId, taken: 0, acquired: qty, inBag: qty }]
        }
        return jsonResponse({ bag: sess.bag })
      }
      if (action === 'end' && method === 'POST') {
        sess.endedAt = new Date().toISOString()
        sess.status = 'ended'
        const fired = sess.strings.reduce((s, st) => s + st.rounds, 0)
        return jsonResponse({
          session: sess,
          estimatedAmmoCostCents: fired * 31,
          pricedRounds: fired,
        })
      }
    }

    const rdStringMatch = path.match(/^\/ammo\/range-days\/(\d+)\/strings\/(\d+)$/)
    if (rdStringMatch && method === 'DELETE') {
      const sessId = Number(rdStringMatch[1])
      const strId = Number(rdStringMatch[2])
      const sess = store.rangeDays.find((s) => s.id === sessId)
      if (!sess) return jsonResponse({ error: 'Not found' }, 404)
      const removed = sess.strings.find((st) => st.id === strId)
      sess.strings = sess.strings.filter((st) => st.id !== strId)
      if (removed) {
        const existing = sess.gunLoaded.find((g) => g.weaponId === removed.weaponId && g.ammoTypeId === removed.ammoTypeId)
        if (existing) existing.rounds += removed.rounds
        else sess.gunLoaded = [...sess.gunLoaded, { weaponId: removed.weaponId, ammoTypeId: removed.ammoTypeId, rounds: removed.rounds }]
      }
      return jsonResponse({ bag: sess.bag, gunLoaded: sess.gunLoaded, strings: sess.strings })
    }

    const rdIdMatch = path.match(/^\/ammo\/range-days\/(\d+)$/)
    if (rdIdMatch) {
      const id = Number(rdIdMatch[1])
      const sess = store.rangeDays.find((s) => s.id === id)
      if (method === 'GET') {
        return sess ? jsonResponse(sess) : jsonResponse({ error: 'Not found' }, 404)
      }
      if (method === 'PATCH') {
        const body = parseBody(init) as Partial<MockRangeDay>
        if (sess) Object.assign(sess, body)
        return jsonResponse(sess ?? { id })
      }
      if (method === 'DELETE') {
        store.rangeDays = store.rangeDays.filter((s) => s.id !== id)
        return jsonResponse({ ok: true })
      }
    }

    // ── Weapons, Gear & Maintenance ───────────────────────────
    if (path === '/weapons' && method === 'GET') {
      return jsonResponse(store.weapons)
    }
    if (path === '/weapons' && method === 'POST') {
      const body = parseBody(init) as Partial<MockWeapon>
      const created: MockWeapon = {
        id: ++store.nextId,
        userId: 1,
        name: body.name ?? 'Custom Firearm',
        brand: body.brand ?? null,
        caliber: body.caliber ?? '9mm',
        type: body.type ?? 'pistol',
        serialNumber: body.serialNumber ?? null,
        notes: body.notes ?? null,
        cleaningIntervalRounds: body.cleaningIntervalRounds ?? null,
        cleaningIntervalDays: body.cleaningIntervalDays ?? null,
        initialRounds: body.initialRounds ?? 0,
        isNfa: Boolean(body.isNfa),
        createdAt: new Date().toISOString(),
        ...body,
      }
      store.weapons.push(created)
      return jsonResponse(created, 201)
    }
    if (path === '/weapons/firing-summary' && method === 'GET') {
      return jsonResponse(
        Object.entries(store.firingTotals).map(([weaponId, totalRounds]) => ({
          weaponId: Number(weaponId),
          totalRounds,
        })),
      )
    }
    if (path === '/weapons/maintenance-summary' && method === 'GET') {
      return jsonResponse(store.maintenance)
    }
    if ((path === '/weapons/gear-summary' || path === '/weapons/gear') && method === 'GET') {
      return jsonResponse({
        magazinesByWeaponId: store.magazinesByWeaponId,
        accessoriesByWeaponId: store.accessoriesByWeaponId,
        unassignedAccessories: store.unassignedAccessories,
      })
    }
    if (path === '/weapons/accessories' && method === 'POST') {
      const body = parseBody(init) as Partial<MockAccessory>
      const acc: MockAccessory = {
        id: ++store.nextId,
        weaponId: body.weaponId ?? null,
        name: body.name ?? 'Accessory',
        category: body.category ?? 'other',
        ...body,
      }
      if (acc.weaponId != null) {
        store.accessoriesByWeaponId[acc.weaponId] = [...(store.accessoriesByWeaponId[acc.weaponId] ?? []), acc]
      } else {
        store.unassignedAccessories.push(acc)
      }
      return jsonResponse(acc, 201)
    }
    const weaponHistMatch = path.match(/^\/weapons\/(\d+)\/history$/)
    if (weaponHistMatch && method === 'GET') {
      const wid = Number(weaponHistMatch[1])
      const ammoName = (aid: number) => store.ammoTypes.find((t) => t.id === aid)?.name ?? 'Ammo'
      const sessions = store.rangeDays
        .filter((s) => s.strings.some((st) => st.weaponId === wid))
        .map((s) => ({
          id: s.id,
          note: s.note,
          startedAt: s.startedAt,
          strings: s.strings
            .filter((st) => st.weaponId === wid)
            .map((st) => ({ ...st, ammoName: ammoName(st.ammoTypeId) })),
        }))
      const byAmmoMap = new Map<number, { ammoTypeId: number; name: string; rounds: number }>()
      for (const s of sessions) {
        for (const st of s.strings) {
          const cur = byAmmoMap.get(st.ammoTypeId) ?? { ammoTypeId: st.ammoTypeId, name: st.ammoName, rounds: 0 }
          cur.rounds += st.rounds
          byAmmoMap.set(st.ammoTypeId, cur)
        }
      }
      return jsonResponse({
        weaponId: wid,
        totalRounds: store.firingTotals[wid] ?? 0,
        sessions,
        byAmmo: [...byAmmoMap.values()],
      })
    }
    const weaponMaintMatch = path.match(/^\/weapons\/(\d+)\/maintenance$/)
    if (weaponMaintMatch && method === 'GET') {
      const wid = Number(weaponMaintMatch[1])
      return jsonResponse(store.maintenance[wid] ?? { schedules: [], logs: [] })
    }
    const weaponMaintLogMatch = path.match(/^\/weapons\/(\d+)\/maintenance\/logs$/)
    if (weaponMaintLogMatch && method === 'POST') {
      const wid = Number(weaponMaintLogMatch[1])
      const body = parseBody(init)
      const entry: MockMaintLog = {
        id: ++store.nextId,
        weaponId: wid,
        scheduleId: typeof body.scheduleId === 'number' ? body.scheduleId : null,
        title: typeof body.title === 'string' ? body.title : 'Cleaning',
        performedAt: typeof body.performedAt === 'string' ? body.performedAt : new Date().toISOString(),
        roundCountAtMaintenance:
          typeof body.roundCountAtMaintenance === 'number'
            ? body.roundCountAtMaintenance
            : (store.firingTotals[wid] ?? 0),
        note: typeof body.note === 'string' ? body.note : null,
      }
      store.maintenance[wid] = store.maintenance[wid] ?? { schedules: [], logs: [] }
      store.maintenance[wid].logs.unshift(entry)
      return jsonResponse(entry, 201)
    }
    const weaponIdMatch = path.match(/^\/weapons\/(\d+)$/)
    if (weaponIdMatch) {
      const id = Number(weaponIdMatch[1])
      const found = store.weapons.find((w) => w.id === id)
      if (method === 'GET') return found ? jsonResponse(found) : jsonResponse({ error: 'Not found' }, 404)
      if (method === 'PATCH') {
        const body = parseBody(init) as Partial<MockWeapon>
        if (found) Object.assign(found, body)
        return jsonResponse(found ?? { id })
      }
      if (method === 'DELETE') {
        store.weapons = store.weapons.filter((w) => w.id !== id)
        return jsonResponse({ ok: true })
      }
    }

    // ── Saved Ranges ──────────────────────────────────────────
    if (path === '/ranges' && method === 'GET') {
      return jsonResponse(store.ranges)
    }
    if (path === '/ranges' && method === 'POST') {
      const body = parseBody(init) as Partial<MockSavedRange>
      const created: MockSavedRange = {
        id: ++store.nextId,
        userId: 1,
        name: body.name ?? 'New Range',
        ruleTags: [],
        barcodeFormat: 'code128',
        autoRenew: false,
        hasMembership: false,
        isHome: false,
        environment: 'indoor',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...body,
      }
      store.ranges.push(created)
      return jsonResponse(created, 201)
    }
    const rangeIdMatch = path.match(/^\/ranges\/(\d+)$/)
    if (rangeIdMatch) {
      const id = Number(rangeIdMatch[1])
      if (method === 'PATCH') {
        const body = parseBody(init) as Partial<MockSavedRange>
        const idx = store.ranges.findIndex((r) => r.id === id)
        if (idx >= 0) store.ranges[idx] = { ...store.ranges[idx], ...body }
        return jsonResponse(store.ranges[idx] ?? { id })
      }
      if (method === 'DELETE') {
        store.ranges = store.ranges.filter((r) => r.id !== id)
        return jsonResponse({ ok: true })
      }
    }

    // ── Documents & Vault ─────────────────────────────────────
    if (path === '/documents/all' && method === 'GET') {
      return jsonResponse(store.documents)
    }
    if (path === '/documents' && method === 'GET') {
      const entityType = url.searchParams.get('entityType')
      const entityId = url.searchParams.get('entityId')
      let list = [...store.documents]
      if (entityType) list = list.filter((d) => d.entityType === entityType)
      if (entityId) list = list.filter((d) => String(d.entityId) === entityId)
      return jsonResponse(list)
    }
    const docIdMatch = path.match(/^\/documents\/(\d+)$/)
    if (docIdMatch && method === 'GET') {
      const id = Number(docIdMatch[1])
      const doc = store.documents.find((d) => d.id === id)
      return new Response(makePlaceholderSvgBlob(doc?.title ?? `Document #${id}`), {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' },
      })
    }

    // ── Photos ────────────────────────────────────────────────
    if (path === '/photos/primaries' && method === 'GET') {
      const entityType = url.searchParams.get('entityType')
      const out: Record<number, MockPhoto> = {}
      for (const p of store.photos) {
        if ((!entityType || p.entityType === entityType) && p.isPrimary) {
          out[p.entityId] = p
        }
      }
      return jsonResponse(out)
    }
    if (path === '/photos' && method === 'GET') {
      const entityType = url.searchParams.get('entityType')
      const entityId = url.searchParams.get('entityId')
      let list = [...store.photos]
      if (entityType) list = list.filter((p) => p.entityType === entityType)
      if (entityId) list = list.filter((p) => String(p.entityId) === entityId)
      return jsonResponse(list)
    }
    const photoIdMatch = path.match(/^\/photos\/(\d+)$/)
    if (photoIdMatch && method === 'GET') {
      const id = Number(photoIdMatch[1])
      const photo = store.photos.find((p) => p.id === id)
      return new Response(makePlaceholderSvgBlob(photo?.caption ?? `Photo #${id}`), {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' },
      })
    }

    // ── Export / Import ───────────────────────────────────────
    if (path === '/export' || path === '/export/full' || path === '/export/insurance') {
      return jsonResponse({ exportedAt: new Date().toISOString(), weapons: store.weapons.length, ammoTypes: store.ammoTypes.length })
    }
    if (path === '/import' || path === '/import/full') {
      return jsonResponse({ ok: true, imported: true })
    }

    // Default safe fallback for any secondary write/read endpoint in preview mode
    return jsonResponse({ ok: true })
  }

  return { store, handleFetch }
}

function createMemoryStorage(initial: Record<string, string>): Storage {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null
    },
    key(index: number) {
      return [...map.keys()][index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, String(value))
    },
  }
}

function applyColorwayStyle(presetId: string, customAccentHex?: string | null) {
  let el = document.getElementById(DS_STYLE_ID) as HTMLStyleElement | null
  const css = buildColorwayCss(presetId, customAccentHex)
  if (!css) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('style')
    el.id = DS_STYLE_ID
    document.head.appendChild(el)
  }
  el.textContent = css
}

export function isDesignSystemPreview(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('ds-preview') === '1'
}

export function getPreviewPageOverride(): PreviewPageOverride | null {
  if (!isDesignSystemPreview()) return null
  const raw = new URLSearchParams(window.location.search).get('ds-page')
  if (raw === 'dashboard' || raw === 'range-day' || raw === 'range-day-start' || raw === 'range-day-stage') {
    return raw
  }
  return null
}

export function installDesignSystemPreview(): void {
  if (!isDesignSystemPreview()) return

  const params = new URLSearchParams(window.location.search)
  const rawScenario = params.get('scenario') ?? 'populated'
  const scenario: PreviewScenario =
    rawScenario === 'empty' ||
    rawScenario === 'live-range' ||
    rawScenario === 'wizard-start' ||
    rawScenario === 'wizard-stage' ||
    rawScenario === 'auth'
      ? rawScenario
      : 'populated'

  const theme = params.get('theme') === 'light' ? 'light' : 'dark'
  const view = params.get('view') === 'list' ? 'list' : 'cards'
  const colorway = params.get('colorway') ?? 'recon-green'
  const customAccent = params.get('accent')

  const initialStorage: Record<string, string> = {
    'ay-armory-theme': theme,
    'ay-armory-ammo-view': view,
    'ay-armory-weapons-view': view,
  }

  if (scenario !== 'auth') {
    initialStorage['ay-armory-token'] = 'ds-mock-token'
  }
  if (scenario !== 'empty') {
    initialStorage['ay-armory-onboarding-dismissed'] = '1'
    initialStorage['ay-armory-last-backup'] = JSON.stringify({
      at: isoDaysAgo(2),
      kind: 'export',
      summary: '4 guns · 6 ammo types · 5 range days',
    })
    initialStorage['ay_amory_drill_sessions_v1'] = JSON.stringify([
      {
        id: 'ds-log-1',
        drillId: 'draw-dry',
        drillName: 'Dry-Fire Draw to First Shot',
        mode: 'dry-fire',
        startedAt: isoDaysAgo(1),
        completedAt: isoDaysAgo(1),
        repsCompleted: 10,
        repsPlanned: 10,
        parTimeSec: 1.5,
        repLogs: [],
      },
    ])
  }

  // Isolate localStorage per iframe so Dark/Light & Populated/Empty cards never collide
  const memStorage = createMemoryStorage(initialStorage)
  try {
    Object.defineProperty(window, 'localStorage', {
      value: memStorage,
      configurable: true,
    })
  } catch {
    // Fallback if browser disallows redefining localStorage
  }

  document.documentElement.classList.toggle('dark', theme === 'dark')
  applyColorwayStyle(colorway, customAccent)

  const { handleFetch } = createMockApiHandler(scenario)
  const nativeFetch = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const mocked = await handleFetch(input, init)
    if (mocked) return mocked
    return nativeFetch(input, init)
  }

  // Listen for live theme & colorway broadcasts from the parent /design-system toolbar
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return
    const data = event.data as
      | { type: 'ds:theme'; theme: 'dark' | 'light' }
      | { type: 'ds:colorway'; presetId: string; customAccent?: string | null }
      | undefined
    if (!data || typeof data !== 'object') return

    if (data.type === 'ds:theme') {
      const next = data.theme === 'light' ? 'light' : 'dark'
      document.documentElement.classList.toggle('dark', next === 'dark')
      try {
        window.localStorage.setItem('ay-armory-theme', next)
      } catch {
        // ignore
      }
      window.dispatchEvent(new CustomEvent('ds:set-theme', { detail: next }))
    } else if (data.type === 'ds:colorway') {
      applyColorwayStyle(data.presetId, data.customAccent)
    }
  })
}
