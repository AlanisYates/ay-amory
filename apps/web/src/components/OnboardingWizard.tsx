import React, { useMemo, useState } from 'react'

export type OnboardingWeapon = {
  id: number
  name: string
  brand: string | null
  caliber: string
  type: string
  initialRounds: number
}

export type OnboardingAmmo = {
  id: number
  name: string
  caliber: string
  balance: number
}

export type OnboardingStep = 1 | 2 | 3 | 4 | 5

const COMMON_BRANDS = [
  'Glock', 'Sig Sauer', 'Smith & Wesson', 'Ruger', 'Springfield Armory',
  'CZ', 'Beretta', 'Heckler & Koch', 'Walther', 'Colt', 'FN',
  'Daniel Defense', 'Aero Precision', 'Mossberg', 'Benelli', 'Canik',
]

const COMMON_CALIBERS = [
  '9mm', '5.56 NATO', '.223 Rem', '.22 LR', '.45 ACP', '.380 ACP',
  '.40 S&W', '10mm', '12 Gauge', '.308 Win', '6.5 Creedmoor', '300 BLK', '7.62x39',
]

type GearKind = 'magazine' | 'optic' | 'holster' | 'light' | 'sling' | 'suppressor' | 'part'

const GEAR_CATEGORIES: {
  id: GearKind
  label: string
  badge: string
  hint: string
  chipClass: string
  defaultMounted: boolean
  hasBattery?: boolean
}[] = [
  { id: 'magazine', label: 'Magazines', badge: 'MAG', hint: 'OEM or aftermarket mags', chipClass: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300', defaultMounted: true },
  { id: 'optic', label: 'Optic / Sight', badge: 'OPTIC', hint: 'Red dots, LPVOs, irons', chipClass: 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300', defaultMounted: true, hasBattery: true },
  { id: 'holster', label: 'Holster', badge: 'HOLSTER', hint: 'IWB, OWB, duty rigs', chipClass: 'bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300', defaultMounted: false },
  { id: 'light', label: 'Weapon Light', badge: 'LIGHT', hint: 'WMLs & laser modules', chipClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300', defaultMounted: true, hasBattery: true },
  { id: 'sling', label: 'Sling', badge: 'SLING', hint: '2-point / 1-point slings', chipClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300', defaultMounted: true },
  { id: 'suppressor', label: 'Suppressor', badge: 'CAN', hint: 'NFA cans & muzzle devices', chipClass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300', defaultMounted: true },
  { id: 'part', label: 'Part / Other', badge: 'GEAR', hint: 'Triggers, cases, tools', chipClass: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300', defaultMounted: false },
]

const MAINT_PRESETS = [
  { id: 'field', name: 'Field Clean', desc: 'After range trips', afterFiring: true, intervalRounds: null as number | null, intervalDays: null as number | null, instructions: 'Field strip, wipe bore & feed ramp, relube rails.' },
  { id: 'deep', name: 'Deep Clean', desc: 'Every 1,000 rds', afterFiring: false, intervalRounds: 1000, intervalDays: null as number | null, instructions: 'Full detail strip, firing pin channel, extractor, inspect springs.' },
  { id: 'mags', name: 'Mag Maintenance', desc: 'Every 1,000 rds', afterFiring: false, intervalRounds: 1000, intervalDays: null as number | null, instructions: 'Wipe magazine bodies & followers, inspect feed lips.' },
  { id: 'battery', name: 'Optic / Light Battery', desc: 'Every 365 days', afterFiring: false, intervalRounds: null as number | null, intervalDays: 365, instructions: 'Swap optic/WML battery and check mounting screws & zero.' },
]

const DISMISS_KEY = 'ay-armory-onboarding-dismissed'

export function isOnboardingDismissed(): boolean {
  try { return localStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
}

export function dismissOnboarding() {
  try { localStorage.setItem(DISMISS_KEY, '1') } catch { /* ignore */ }
}

export function OnboardingHomeCard({
  weaponsCount,
  gearCount,
  ammoCount,
  hasSchedule,
  onStartWizard,
  onRestoreBackup,
  onDismiss,
}: {
  weaponsCount: number
  gearCount: number
  ammoCount: number
  hasSchedule: boolean
  onStartWizard: (step: OnboardingStep) => void
  onRestoreBackup: () => void
  onDismiss: () => void
}) {
  const isFresh = weaponsCount === 0 && ammoCount === 0
  const items = [
    { step: 1 as OnboardingStep, label: 'Add your firearms', done: weaponsCount > 0, detail: weaponsCount > 0 ? `${weaponsCount} added` : 'Handguns, rifles, shotguns' },
    { step: 2 as OnboardingStep, label: 'Categorize mags & gear', done: gearCount > 0, detail: gearCount > 0 ? `${gearCount} items` : 'Mags, optics, holsters, lights' },
    { step: 3 as OnboardingStep, label: 'Log starting ammo', done: ammoCount > 0, detail: ammoCount > 0 ? `${ammoCount} types` : 'Balances & cost per round' },
    { step: 4 as OnboardingStep, label: 'Set cleaning baseline', done: hasSchedule, detail: hasSchedule ? 'Schedules active' : 'Field clean, deep clean, batteries' },
  ]
  const doneCount = items.filter(i => i.done).length
  const nextStep = items.find(i => !i.done)?.step ?? 1

  if (doneCount === items.length) return null

  if (isFresh) {
    return (
      <div className="mb-5 rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 sm:p-6 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800/80">
              First-time setup
            </span>
            <h2 className="text-xl font-bold text-neutral-900 dark:text-neutral-100 mt-2">
              Welcome to your armory
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 max-w-xl">
              Catalog your firearms, organize magazines and accessories (mounted or in the safe), log starting ammo, and set up your cleaning baseline in about 2 minutes.
            </p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="text-xs text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 cursor-pointer shrink-0"
          >
            Skip
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
          {items.map((it, idx) => (
            <button
              key={it.step}
              type="button"
              onClick={() => onStartWizard(it.step)}
              className="text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/50 p-3 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Step {idx + 1}</span>
              <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">{it.label}</p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 leading-snug">{it.detail}</p>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 mt-5">
          <button
            type="button"
            onClick={() => onStartWizard(1)}
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-85 cursor-pointer transition-opacity"
          >
            Start Guided Setup →
          </button>
          <button
            type="button"
            onClick={onRestoreBackup}
            className="px-3.5 py-2 rounded-lg text-sm font-medium border border-neutral-300 dark:border-neutral-600 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer transition-colors"
          >
            Restore from Backup JSON
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mb-5 rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 sm:p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">Getting Started</p>
          <span className="text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
            {doneCount}/{items.length}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onStartWizard(nextStep)}
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Continue setup →
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="text-xs text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
        <div className="h-full bg-blue-600 dark:bg-blue-500 transition-all" style={{ width: `${(doneCount / items.length) * 100}%` }} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
        {items.map(it => (
          <button
            key={it.step}
            type="button"
            onClick={() => onStartWizard(it.step)}
            className={`flex items-center gap-2.5 text-left rounded-lg border px-3 py-2 text-xs transition-colors cursor-pointer ${
              it.done
                ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 text-neutral-500 dark:text-neutral-400'
                : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 text-neutral-800 dark:text-neutral-200'
            }`}
          >
            <span className={`w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] font-bold shrink-0 ${
              it.done ? 'bg-emerald-600 text-white' : 'border border-neutral-300 dark:border-neutral-600 text-neutral-400'
            }`}>
              {it.done ? '✓' : it.step}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block font-medium truncate ${it.done ? 'line-through' : ''}`}>{it.label}</span>
              <span className="block text-[11px] text-neutral-400 dark:text-neutral-500 truncate">{it.detail}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function OnboardingWizard({
  initialStep = 1,
  existingWeapons,
  apiFetch,
  onClose,
  onCompleted,
}: {
  initialStep?: OnboardingStep
  existingWeapons: OnboardingWeapon[]
  apiFetch: (path: string, options?: RequestInit) => Promise<Response>
  onClose: () => void
  onCompleted: () => void
}) {
  const [step, setStep] = useState<OnboardingStep>(initialStep)
  const [stepDir, setStepDir] = useState<'fwd' | 'back'>('fwd')
  const goStep = (next: OnboardingStep) => {
    setStepDir(next < step ? 'back' : 'fwd')
    setStep(next)
  }
  const [weapons, setWeapons] = useState<OnboardingWeapon[]>(existingWeapons)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Step 1: Firearm state
  const [wName, setWName] = useState('')
  const [wBrand, setWBrand] = useState('')
  const [wType, setWType] = useState<'handgun' | 'rifle' | 'shotgun'>('handgun')
  const [wCaliber, setWCaliber] = useState('9mm')
  const [wPrior, setWPrior] = useState('')

  // Step 2: Gear & Mags state
  const [gearKind, setGearKind] = useState<GearKind>('magazine')
  const [gearWeaponId, setGearWeaponId] = useState<number | 'safe'>(() => existingWeapons[0]?.id ?? 'safe')
  const [lastGearWeaponId, setLastGearWeaponId] = useState<number | null>(() => existingWeapons[0]?.id ?? null)
  const [gearMounted, setGearMounted] = useState(true)
  const [magQty, setMagQty] = useState('3')
  const [magCap, setMagCap] = useState('15')
  const [magBrand, setMagBrand] = useState('OEM')
  const [accName, setAccName] = useState('')
  const [accBrand, setAccBrand] = useState('')
  const [accBattery, setAccBattery] = useState('')
  const [addedGear, setAddedGear] = useState<{ label: string; category: string; chipClass: string; target: string; hasBattery?: boolean }[]>([])

  // Step 3: Starting Ammo state
  const suggestedCalibers = useMemo(() => {
    const set = new Set(weapons.map(w => w.caliber).filter(Boolean))
    return set.size > 0 ? [...set] : ['9mm', '5.56 NATO', '.22 LR']
  }, [weapons])
  const [aCaliber, setACaliber] = useState(() => suggestedCalibers[0] ?? '9mm')
  const [aName, setAName] = useState('')
  const [aBrand, setABrand] = useState('')
  const [aGrain, setAGrain] = useState('')
  const [aQty, setAQty] = useState('200')
  const [aPrice, setAPrice] = useState('')
  const [addedAmmo, setAddedAmmo] = useState<{ name: string; caliber: string; qty: number; cpr: string | null }[]>([])

  // Step 4: Maintenance baseline state
  const hasBatteryGear = addedGear.some(g => g.hasBattery)
  const [selectedPresets, setSelectedPresets] = useState<Record<number, string[]>>({})
  const [markCleanToday, setMarkCleanToday] = useState(true)
  const [schedulesCreated, setSchedulesCreated] = useState(0)

  const getPresetsFor = (weaponId: number): string[] => {
    if (selectedPresets[weaponId]) return selectedPresets[weaponId]
    return hasBatteryGear ? ['field', 'deep', 'battery'] : ['field', 'deep']
  }
  const togglePreset = (weaponId: number, presetId: string) => {
    const cur = getPresetsFor(weaponId)
    setSelectedPresets(prev => ({
      ...prev,
      [weaponId]: cur.includes(presetId) ? cur.filter(x => x !== presetId) : [...cur, presetId],
    }))
  }

  const handleAddWeapon = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!wName.trim() || !wCaliber.trim()) { setError('Enter a firearm name and caliber.'); return }
    setBusy(true)
    try {
      const res = await apiFetch('/weapons', {
        method: 'POST',
        body: JSON.stringify({
          name: wName.trim(),
          brand: wBrand.trim() || null,
          caliber: wCaliber.trim(),
          type: wType,
          initialRounds: wPrior ? Math.max(0, Math.floor(Number(wPrior))) : 0,
        }),
      })
      if (!res.ok) { const d = await res.json().catch(() => ({})); setError(d.error || 'Could not add firearm'); return }
      const created: OnboardingWeapon = await res.json()
      setWeapons(prev => [...prev, created])
      if (gearWeaponId === 'safe') setGearWeaponId(created.id)
      setLastGearWeaponId(prev => prev ?? created.id)
      setACaliber(created.caliber)
      setWName('')
      setWPrior('')
    } finally {
      setBusy(false)
    }
  }

  const handleAddGear = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const catMeta = GEAR_CATEGORIES.find(c => c.id === gearKind)!
    setBusy(true)
    try {
      if (gearKind === 'magazine') {
        if (gearWeaponId === 'safe') { setError('Pick a firearm for these magazines.'); return }
        const qty = Math.max(1, Math.floor(Number(magQty) || 1))
        const cap = magCap ? Math.max(1, Math.floor(Number(magCap))) : null
        const res = await apiFetch(`/weapons/${gearWeaponId}/magazines`, {
          method: 'POST',
          body: JSON.stringify({ quantity: qty, capacity: cap, brand: magBrand.trim() || null }),
        })
        if (!res.ok) { setError('Could not save magazines'); return }
        const w = weapons.find(x => x.id === gearWeaponId)
        setAddedGear(prev => [...prev, {
          label: `${qty}× ${cap ? `${cap}rd ` : ''}${magBrand.trim() || 'Mag'}`,
          category: 'MAG',
          chipClass: catMeta.chipClass,
          target: w?.name ?? 'Firearm',
        }])
      } else {
        if (!accName.trim()) { setError('Enter an item name (e.g. Holosun 507C).'); return }
        const targetWeaponId = gearWeaponId === 'safe' ? null : gearWeaponId
        const res = await apiFetch('/weapons/accessories', {
          method: 'POST',
          body: JSON.stringify({
            weaponId: targetWeaponId,
            mounted: targetWeaponId != null ? gearMounted : false,
            category: gearKind,
            name: accName.trim(),
            brand: accBrand.trim() || null,
            batteryType: accBattery.trim() || null,
          }),
        })
        if (!res.ok) { setError('Could not save gear item'); return }
        const w = targetWeaponId != null ? weapons.find(x => x.id === targetWeaponId) : null
        setAddedGear(prev => [...prev, {
          label: accName.trim(),
          category: catMeta.badge,
          chipClass: catMeta.chipClass,
          target: w ? `${w.name} (${gearMounted ? 'Mounted' : 'Rotation'})` : 'In Safe',
          hasBattery: !!accBattery.trim() || catMeta.hasBattery,
        }])
        setAccName('')
        setAccBrand('')
        setAccBattery('')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleAddAmmo = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const qty = Math.max(0, Math.floor(Number(aQty) || 0))
    if (!aName.trim() || !aCaliber.trim()) { setError('Enter an ammo name and caliber.'); return }
    setBusy(true)
    try {
      const tRes = await apiFetch('/ammo/types', {
        method: 'POST',
        body: JSON.stringify({
          name: aName.trim(),
          caliber: aCaliber.trim(),
          brand: aBrand.trim() || null,
          grain: aGrain ? Math.floor(Number(aGrain)) : null,
        }),
      })
      if (!tRes.ok) { setError('Could not create ammo type'); return }
      const created = await tRes.json()
      const priceCents = aPrice && Number(aPrice) > 0 ? Math.round(Number(aPrice) * 100) : null
      if (qty > 0) {
        await apiFetch('/ammo/transactions', {
          method: 'POST',
          body: JSON.stringify({
            type: 'acquisition',
            occurredAt: new Date().toISOString(),
            note: 'Initial armory stock',
            ...(priceCents != null ? { price: priceCents } : {}),
            entries: [{ ammoTypeId: created.id, quantity: qty }],
          }),
        })
      }
      const cpr = priceCents != null && qty > 0 ? `$${(priceCents / qty / 100).toFixed(2)}/rd` : null
      setAddedAmmo(prev => [...prev, { name: aName.trim(), caliber: aCaliber.trim(), qty, cpr }])
      setAName('')
      setABrand('')
      setAGrain('')
      setAPrice('')
    } finally {
      setBusy(false)
    }
  }

  const handleFinishMaintenance = async () => {
    setBusy(true)
    setError('')
    let count = 0
    try {
      for (const w of weapons) {
        const ids = getPresetsFor(w.id)
        const createdIds: number[] = []
        for (const pid of ids) {
          const p = MAINT_PRESETS.find(x => x.id === pid)
          if (!p) continue
          const res = await apiFetch(`/weapons/${w.id}/maintenance/schedules`, {
            method: 'POST',
            body: JSON.stringify({
              name: p.name,
              afterFiring: p.afterFiring,
              intervalRounds: p.intervalRounds,
              intervalDays: p.intervalDays,
              instructions: p.instructions,
              baselineRounds: markCleanToday ? (w.initialRounds ?? 0) : null,
              baselineAt: markCleanToday ? new Date().toISOString() : null,
            }),
          })
          if (res.ok) {
            const s = await res.json()
            createdIds.push(s.id)
            count++
          }
        }
        if (markCleanToday && createdIds.length > 0) {
          await apiFetch(`/weapons/${w.id}/maintenance/logs`, {
            method: 'POST',
            body: JSON.stringify({
              title: 'Initial Clean Baseline',
              satisfiedScheduleIds: createdIds,
              performedAt: new Date().toISOString(),
              roundCountAtMaintenance: w.initialRounds ?? 0,
              note: 'Baseline set during armory onboarding',
            }),
          })
        }
      }
      setSchedulesCreated(count)
      goStep(5)
    } finally {
      setBusy(false)
    }
  }

  const liveCpr = aPrice && Number(aPrice) > 0 && Number(aQty) > 0
    ? `$${(Number(aPrice) / Number(aQty)).toFixed(2)}/rd`
    : null

  const stepMeta = [
    { n: 1 as OnboardingStep, label: 'Firearms' },
    { n: 2 as OnboardingStep, label: 'Mags & Gear' },
    { n: 3 as OnboardingStep, label: 'Ammo' },
    { n: 4 as OnboardingStep, label: 'Cleaning' },
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4 overflow-y-auto anim-backdrop" onClick={onClose}>
      <div
        className="bg-white dark:bg-neutral-900 border-t sm:border border-neutral-200 dark:border-neutral-700 rounded-t-2xl sm:rounded-2xl shadow-2xl max-w-2xl w-full sm:my-auto overflow-hidden flex flex-col max-h-[88dvh] pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet"
        onClick={e => e.stopPropagation()}
      >
        {/* Top bar + stepper */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col gap-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                {step === 5 ? 'Your Armory is Ready' : 'Set Up Your Armory'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {step === 1 && 'Start by adding the firearms in your safe.'}
                {step === 2 && 'Categorize magazines, optics, holsters, lights, and spare gear.'}
                {step === 3 && 'Log your starting ammo stock to track balances and cost per round.'}
                {step === 4 && 'Pick simple cleaning reminders so nothing sneaks up on you.'}
                {step === 5 && 'Everything is categorized and ready for your next range day.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-xs text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer shrink-0"
            >
              {step === 5 ? 'Close' : 'Finish later'}
            </button>
          </div>

          {step < 5 && (
            <div className="grid grid-cols-4 gap-1.5">
              {stepMeta.map(s => {
                const active = step === s.n
                const done = step > s.n
                return (
                  <button
                    key={s.n}
                    type="button"
                    onClick={() => goStep(s.n)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors active:scale-[0.98] cursor-pointer ${
                      active
                        ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                        : done
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-900/60'
                          : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    <span className="tabular-nums font-bold">{done ? '✓' : s.n}</span>
                    <span className="truncate">{s.label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 anim-lift">
              {error}
            </div>
          )}

          <div key={step} className={`space-y-4 ${stepDir === 'back' ? 'anim-step-back' : 'anim-step'}`}>
          {/* STEP 1: FIREARMS */}
          {step === 1 && (
            <>
              <form onSubmit={handleAddWeapon} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Firearm Name *</label>
                    <input
                      type="text"
                      value={wName}
                      onChange={e => setWName(e.target.value)}
                      placeholder="e.g. Glock 19 Gen 5"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Brand</label>
                    <select
                      value={wBrand}
                      onChange={e => setWBrand(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                    >
                      <option value="">None / Unspecified</option>
                      {COMMON_BRANDS.map(b => <option key={b} value={b}>{b}</option>)}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Category *</label>
                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900">
                      {(['handgun', 'rifle', 'shotgun'] as const).map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setWType(t)}
                          className={`py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer transition-colors ${
                            wType === t ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900' : 'text-neutral-500 dark:text-neutral-400'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Caliber *</label>
                    <select
                      value={wCaliber}
                      onChange={e => setWCaliber(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                    >
                      {COMMON_CALIBERS.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Prior Rounds (est.)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={wPrior}
                      onChange={e => setWPrior(e.target.value.replace(/\D/g, ''))}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-85 cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Adding…' : '+ Add Firearm'}
                  </button>
                </div>
              </form>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 mb-2">
                  Added to your armory ({weapons.length})
                </p>
                {weapons.length === 0 ? (
                  <p className="text-xs text-neutral-400 dark:text-neutral-500 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 p-4 text-center">
                    Add 1 or more firearms above—you can always add more later.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {weapons.map(w => (
                      <div key={w.id} className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 px-3 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{w.name}</p>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                            {w.brand ? `${w.brand} · ` : ''}<span className="capitalize">{w.type}</span> · {w.caliber}
                          </p>
                        </div>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 tabular-nums shrink-0">
                          {(w.initialRounds ?? 0).toLocaleString()} rds
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* STEP 2: MAGAZINES & GEAR */}
          {step === 2 && (
            <>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 mb-2">
                  1. Pick a gear category
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {GEAR_CATEGORIES.map(c => {
                    const active = gearKind === c.id
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setGearKind(c.id)
                          setGearMounted(c.defaultMounted)
                          if (c.id === 'magazine' && gearWeaponId === 'safe') {
                            const fallback = lastGearWeaponId ?? weapons[0]?.id
                            if (fallback != null) setGearWeaponId(fallback)
                          }
                        }}
                        className={`text-left rounded-xl border p-2.5 transition-colors cursor-pointer ${
                          active
                            ? 'border-neutral-900 dark:border-white bg-neutral-100/80 dark:bg-neutral-800'
                            : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                        }`}
                      >
                        <span className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-full ${c.chipClass}`}>{c.badge}</span>
                        <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 mt-1">{c.label}</p>
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 leading-tight mt-0.5">{c.hint}</p>
                      </button>
                    )
                  })}
                </div>
              </div>

              <form onSubmit={handleAddGear} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 p-4 space-y-3">
                <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  {gearKind === 'magazine' ? '2. Assign to firearm' : '2. Assign to firearm or safe'}
                </p>

                {(() => {
                  const isSafe = gearWeaponId === 'safe'
                  const selectedWeaponId = isSafe ? (lastGearWeaponId ?? weapons[0]?.id ?? '') : gearWeaponId
                  const activeWeapon = !isSafe ? weapons.find(w => w.id === gearWeaponId) : null
                  const activeCat = GEAR_CATEGORIES.find(c => c.id === gearKind)
                  const destinationLabel = isSafe
                    ? 'Safe (Unassigned)'
                    : activeWeapon
                      ? gearKind === 'magazine'
                        ? activeWeapon.name
                        : `${gearMounted ? 'Mounted' : 'Rotation'} · ${activeWeapon.name}`
                      : 'No firearm selected'

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-[235px_1fr] gap-4 items-stretch">
                      {/* Left: Firearm Dropdown + Add to Safe */}
                      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3 flex flex-col justify-between gap-3">
                        <div className="space-y-2">
                          <label
                            htmlFor="onboarding-gear-weapon"
                            className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
                          >
                            Assign to firearm
                          </label>
                          <select
                            id="onboarding-gear-weapon"
                            value={selectedWeaponId}
                            disabled={weapons.length === 0}
                            onFocus={() => {
                              if (isSafe && selectedWeaponId !== '') {
                                setGearWeaponId(Number(selectedWeaponId))
                              }
                            }}
                            onChange={e => {
                              const id = Number(e.target.value)
                              setGearWeaponId(id)
                              setLastGearWeaponId(id)
                            }}
                            className={`w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 dark:focus:ring-white/20 transition-opacity ${
                              isSafe ? 'opacity-50' : ''
                            } ${weapons.length === 0 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            {weapons.length === 0 ? (
                              <option value="">No firearms added yet</option>
                            ) : (
                              weapons.map(w => (
                                <option key={w.id} value={w.id}>{w.name}</option>
                              ))
                            )}
                          </select>

                          {gearKind !== 'magazine' && weapons.length > 0 && (
                            <label
                              className={`inline-flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 select-none ${
                                isSafe ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={gearMounted}
                                disabled={isSafe}
                                onChange={e => setGearMounted(e.target.checked)}
                                className="rounded"
                              />
                              Currently mounted
                            </label>
                          )}
                        </div>

                        {gearKind !== 'magazine' && (
                          <>
                            <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                              <span className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
                              <span>or</span>
                              <span className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                if (isSafe) {
                                  const fallback = lastGearWeaponId ?? weapons[0]?.id
                                  if (fallback != null) setGearWeaponId(fallback)
                                } else {
                                  if (typeof gearWeaponId === 'number') setLastGearWeaponId(gearWeaponId)
                                  setGearWeaponId('safe')
                                }
                              }}
                              className={`w-full text-left rounded-lg px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                isSafe
                                  ? 'border border-neutral-900 dark:border-white bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                                  : 'border border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950/60 text-neutral-800 dark:text-neutral-200 hover:border-neutral-400 dark:hover:border-neutral-500'
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                                <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="3" y="4" width="18" height="16" rx="2" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                                Add to Safe
                              </span>
                              <span className={`text-[10px] ${isSafe ? 'opacity-80' : 'text-neutral-500 dark:text-neutral-400'}`}>
                                Unassigned
                              </span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Right: Destination Summary + Equipment Details */}
                      <div className="flex flex-col justify-between gap-3">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs">
                            <span className="text-neutral-500 dark:text-neutral-400">Destination</span>
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full truncate ${
                                isSafe
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200'
                              }`}
                            >
                              {destinationLabel}
                            </span>
                          </div>

                          {gearKind === 'magazine' ? (
                            <div className="grid grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Quantity *</label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={magQty}
                                  onChange={e => setMagQty(e.target.value.replace(/\D/g, ''))}
                                  className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Capacity (rds)</label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={magCap}
                                  onChange={e => setMagCap(e.target.value.replace(/\D/g, ''))}
                                  className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Brand</label>
                                <input
                                  type="text"
                                  value={magBrand}
                                  onChange={e => setMagBrand(e.target.value)}
                                  placeholder="OEM / Magpul"
                                  className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              <div>
                                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Item Name *</label>
                                <input
                                  type="text"
                                  value={accName}
                                  onChange={e => setAccName(e.target.value)}
                                  placeholder={gearKind === 'optic' ? 'e.g. Holosun 507C X2' : gearKind === 'holster' ? 'e.g. Tenicor Velo4 AIWB' : gearKind === 'light' ? 'e.g. Streamlight TLR-7A' : 'Item name'}
                                  className="w-full px-3 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                                />
                              </div>
                              <div className={`grid gap-2.5 ${activeCat?.hasBattery ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                                <div>
                                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Brand</label>
                                  <input
                                    type="text"
                                    value={accBrand}
                                    onChange={e => setAccBrand(e.target.value)}
                                    placeholder="Optional"
                                    className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                                  />
                                </div>
                                {activeCat?.hasBattery && (
                                  <div>
                                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Battery</label>
                                    <input
                                      type="text"
                                      value={accBattery}
                                      onChange={e => setAccBattery(e.target.value)}
                                      placeholder="CR2032 / CR123A"
                                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })()}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-85 cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Saving…' : `+ Add ${GEAR_CATEGORIES.find(c => c.id === gearKind)?.label}`}
                  </button>
                </div>
              </form>

              {addedGear.length > 0 && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 mb-2">
                    Categorized ({addedGear.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {addedGear.map((g, i) => (
                      <span key={i} className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900">
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${g.chipClass}`}>{g.category}</span>
                        <span className="font-medium text-neutral-900 dark:text-neutral-100">{g.label}</span>
                        <span className="text-neutral-400">· {g.target}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* STEP 3: STARTING AMMO */}
          {step === 3 && (
            <>
              <form onSubmit={handleAddAmmo} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 p-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">Caliber (suggested from your firearms)</label>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedCalibers.map(c => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setACaliber(c)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                          aCaliber === c
                            ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white'
                            : 'bg-white dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Ammo Name *</label>
                    <input
                      type="text"
                      value={aName}
                      onChange={e => setAName(e.target.value)}
                      placeholder="e.g. Blazer Brass 115gr FMJ"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Grain</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={aGrain}
                      onChange={e => setAGrain(e.target.value.replace(/\D/g, ''))}
                      placeholder="115"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Starting Rounds</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={aQty}
                      onChange={e => setAQty(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm tabular-nums"
                    />
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {[50, 100, 250, 500, 1000].map(n => (
                        <button key={n} type="button" onClick={() => setAQty(String(n))}
                          className="text-[11px] px-2 py-0.5 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer tabular-nums">
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                      Total Paid $ (optional) {liveCpr && <span className="text-emerald-600 dark:text-emerald-400 font-semibold ml-1">· {liveCpr}</span>}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={aPrice}
                      onChange={e => setAPrice(e.target.value.replace(/[^0-9.]/g, ''))}
                      placeholder="e.g. 240.00"
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-85 cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Adding…' : '+ Add Ammo Stock'}
                  </button>
                </div>
              </form>

              {addedAmmo.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                    Stocked ({addedAmmo.reduce((s, a) => s + a.qty, 0).toLocaleString()} rds)
                  </p>
                  {addedAmmo.map((a, i) => (
                    <div key={i} className="rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-2 flex items-center justify-between text-xs">
                      <span className="font-medium text-neutral-900 dark:text-neutral-100">{a.name} <span className="text-neutral-400">· {a.caliber}</span></span>
                      <span className="tabular-nums font-semibold">{a.qty.toLocaleString()} rds {a.cpr && <span className="text-neutral-400 font-normal">({a.cpr})</span>}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* STEP 4: CLEANING & MAINTENANCE BASELINE */}
          {step === 4 && (
            <>
              <label className="flex items-start gap-2.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={markCleanToday}
                  onChange={e => setMarkCleanToday(e.target.checked)}
                  className="mt-0.5 rounded"
                />
                <span className="text-xs">
                  <span className="block font-semibold text-neutral-900 dark:text-neutral-100">Mark firearms as clean today (recommended)</span>
                  <span className="block text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Sets today &amp; your prior round count as the clean baseline so you don’t start with false overdue alerts.
                  </span>
                </span>
              </label>

              {weapons.length === 0 ? (
                <p className="text-xs text-neutral-400 dark:text-neutral-500 text-center py-6">
                  Add a firearm in Step 1 to configure cleaning schedules.
                </p>
              ) : (
                <div className="space-y-3">
                  {weapons.map(w => {
                    const chosen = getPresetsFor(w.id)
                    return (
                      <div key={w.id} className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3.5">
                        <div className="flex items-baseline justify-between gap-2 mb-2.5">
                          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{w.name}</p>
                          <span className="text-[11px] text-neutral-400">{w.caliber}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {MAINT_PRESETS.map(p => {
                            const on = chosen.includes(p.id)
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => togglePreset(w.id, p.id)}
                                className={`text-left rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                                  on
                                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-neutral-400'
                                }`}
                              >
                                <span className="flex items-center justify-between gap-1 font-semibold">
                                  <span>{p.name}</span>
                                  <span>{on ? '✓' : '+'}</span>
                                </span>
                                <span className="block text-[10px] opacity-75 mt-0.5">{p.desc}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}

          {/* STEP 5: COMPLETION SUMMARY */}
          {step === 5 && (
            <div className="py-4 text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-2xl font-bold anim-pop">
                ✓
              </div>
              <div>
                <h4 className="text-lg font-bold text-neutral-900 dark:text-neutral-100">All set — your armory is organized</h4>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  You’re ready to track range days, ammo burn-down, and maintenance automatically.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-left anim-stagger-children">
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-neutral-400">Firearms</p>
                  <p className="text-xl font-bold tabular-nums mt-0.5">{weapons.length}</p>
                </div>
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-neutral-400">Gear &amp; Mags</p>
                  <p className="text-xl font-bold tabular-nums mt-0.5">{addedGear.length}</p>
                </div>
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-neutral-400">Ammo Stocked</p>
                  <p className="text-xl font-bold tabular-nums mt-0.5">{addedAmmo.reduce((s, a) => s + a.qty, 0).toLocaleString()}</p>
                </div>
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-neutral-400">Schedules</p>
                  <p className="text-xl font-bold tabular-nums mt-0.5">{schedulesCreated}</p>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>

        {/* Footer nav */}
        <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0 bg-neutral-50/60 dark:bg-neutral-950/40">
          {step === 5 ? (
            <button
              type="button"
              onClick={() => { dismissOnboarding(); onCompleted() }}
              className="w-full py-2.5 rounded-lg text-sm font-semibold bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-85 active:scale-[0.98] transition-[opacity,transform] cursor-pointer"
            >
              Go to My Armory →
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={step === 1}
                onClick={() => goStep((step - 1) as OnboardingStep)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 disabled:opacity-40 active:scale-[0.98] transition-transform cursor-pointer"
              >
                ← Back
              </button>
              <div className="flex items-center gap-2">
                {step < 4 ? (
                  <button
                    type="button"
                    onClick={() => goStep((step + 1) as OnboardingStep)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.98] transition-[background-color,transform] cursor-pointer"
                  >
                    {step === 1 ? 'Next: Mags & Gear →' : step === 2 ? 'Next: Starting Ammo →' : 'Next: Cleaning Baseline →'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleFinishMaintenance}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 active:scale-[0.98] transition-[background-color,transform] cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Saving…' : 'Apply & Finish Setup ✓'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
