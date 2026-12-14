import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  detectScannerEngine,
  listVideoDevices,
  startBarcodeScanner,
  playScanBeep,
  type ActiveScannerHandle,
  type CameraDeviceInfo,
  type ScannerEngine,
} from '../lib/barcodeScanner'

const TOKEN_KEY = 'ay-armory-token'

interface AmmoTypeItem {
  id: number
  name: string
  caliber: string
  grain: number | null
  brand: string | null
  description: string | null
  upc: string | null
  boxSize: number | null
  balance?: number
}

interface UpcSuggestion {
  rawTitle: string | null
  name: string | null
  brand: string | null
  caliber: string | null
  grain: number | null
  bulletType: string | null
  boxSize: number | null
}

interface UpcLookupResponse {
  tier: 1 | 2 | 3
  code: string
  matched: boolean
  ammoType: (AmmoTypeItem & { balance: number }) | null
  suggestion: UpcSuggestion | null
  externalStatus: 'hit' | 'miss' | 'rate_limited' | 'error' | 'skipped'
  externalMessage: string | null
}

interface ScanHistoryEntry {
  id: string
  code: string
  tier: 1 | 2 | 3
  label: string
  at: string
}

const SAMPLE_UPCS: Array<{ code: string; label: string; hint: string }> = [
  { code: '076683520004', label: 'Blazer Brass 9mm 115gr', hint: '50rd · Tier 2/1' },
  { code: '029465089146', label: 'Federal AE 9mm 124gr', hint: '50rd · Tier 2/1' },
  { code: '020892224056', label: 'Winchester 5.56 M193', hint: '20rd · Tier 2/1' },
  { code: '076683000309', label: 'CCI Mini-Mag .22 LR', hint: '100rd · Tier 2/1' },
  { code: '999000111222', label: 'Unknown Custom UPC', hint: 'Tier 3 fallback' },
]

function tierBadgeClass(tier: 1 | 2 | 3): string {
  if (tier === 1) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  }
  if (tier === 2) {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
  }
  return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
}

export default function BarcodeLab() {
  const [dark, setDark] = useState(true)
  const [muted, setMuted] = useState(false)
  const [token] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_KEY)
    } catch {
      return null
    }
  })

  // Scanner state
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const scannerHandleRef = useRef<ActiveScannerHandle | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraStarting, setCameraStarting] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [detectedEngine, setDetectedEngine] = useState<ScannerEngine | null>(null)
  const [cameras, setCameras] = useState<CameraDeviceInfo[]>([])
  const [selectedCameraId, setSelectedCameraId] = useState<string>('')
  const [scanFlash, setScanFlash] = useState<'match' | 'unknown' | null>(null)
  const [autoIncrementOnScan, setAutoIncrementOnScan] = useState(true)

  // Manual input
  const [manualCode, setManualCode] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)

  // Data
  const [ammoTypes, setAmmoTypes] = useState<AmmoTypeItem[]>([])
  const [authExpired, setAuthExpired] = useState(false)
  const [result, setResult] = useState<UpcLookupResponse | null>(null)
  const [history, setHistory] = useState<ScanHistoryEntry[]>([])

  // Tier 1 bulk restock state
  const [boxesQueued, setBoxesQueued] = useState(1)
  const [overrideBoxSize, setOverrideBoxSize] = useState<string>('50')
  const [totalCostDollars, setTotalCostDollars] = useState('')
  const [vendor, setVendor] = useState('')
  const [restockNote, setRestockNote] = useState('')
  const [restockBusy, setRestockBusy] = useState(false)
  const [restockToast, setRestockToast] = useState<string | null>(null)
  const [savingBoxSize, setSavingBoxSize] = useState(false)

  // Tier 2 / Tier 3 link-or-create state
  const [resolveTab, setResolveTab] = useState<'create' | 'link'>('create')
  const [newName, setNewName] = useState('')
  const [newBrand, setNewBrand] = useState('')
  const [newCaliber, setNewCaliber] = useState('')
  const [newGrain, setNewGrain] = useState('')
  const [newBoxSize, setNewBoxSize] = useState('50')
  const [newDescription, setNewDescription] = useState('')
  const [linkAmmoId, setLinkAmmoId] = useState<string>('')
  const [linkBoxSize, setLinkBoxSize] = useState<string>('50')
  const [linkSearch, setLinkSearch] = useState('')
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Refs for latest state inside scanner callback
  const resultRef = useRef<UpcLookupResponse | null>(null)
  const autoIncrementRef = useRef(autoIncrementOnScan)
  const mutedRef = useRef(muted)
  useEffect(() => {
    resultRef.current = result
  }, [result])
  useEffect(() => {
    autoIncrementRef.current = autoIncrementOnScan
  }, [autoIncrementOnScan])
  useEffect(() => {
    mutedRef.current = muted
  }, [muted])

  // Sync dark mode on <html>
  useEffect(() => {
    const root = document.documentElement
    if (dark) root.classList.add('dark')
    else root.classList.remove('dark')
  }, [dark])

  // Detect browser BarcodeDetector vs ZXing on mount
  useEffect(() => {
    detectScannerEngine().then(({ engine }) => setDetectedEngine(engine))
    listVideoDevices().then((list) => {
      setCameras(list)
    })
  }, [])

  // Cleanup camera on unmount
  useEffect(() => {
    return () => {
      scannerHandleRef.current?.stop()
      scannerHandleRef.current = null
    }
  }, [])

  const apiFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const headers: Record<string, string> = {
        ...(init?.headers as Record<string, string> | undefined),
      }
      if (token) headers.Authorization = `Bearer ${token}`
      if (init?.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json'
      }
      const res = await fetch(path, { ...init, headers })
      if (res.status === 401) {
        setAuthExpired(true)
      }
      return res
    },
    [token],
  )

  const loadAmmoInventory = useCallback(async () => {
    if (!token) return
    try {
      const res = await apiFetch('/ammo/inventory')
      if (res.ok) {
        const data = (await res.json()) as AmmoTypeItem[]
        setAmmoTypes(data)
      }
    } catch {
      // Ignore transient load error
    }
  }, [apiFetch, token])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    fetch('/ammo/inventory', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        if (res.status === 401) {
          if (!cancelled) setAuthExpired(true)
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((data: AmmoTypeItem[] | null) => {
        if (!cancelled && Array.isArray(data)) {
          setAmmoTypes(data)
        }
      })
      .catch(() => {
        // Ignore transient load error
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const triggerFlash = useCallback((kind: 'match' | 'unknown') => {
    setScanFlash(kind)
    window.setTimeout(() => setScanFlash(null), 550)
  }, [])

  const populateCreateForm = useCallback((suggestion: UpcSuggestion | null) => {
    setNewName(suggestion?.name ?? '')
    setNewBrand(suggestion?.brand ?? '')
    setNewCaliber(suggestion?.caliber ?? '')
    setNewGrain(suggestion?.grain != null ? String(suggestion.grain) : '')
    setNewBoxSize(suggestion?.boxSize != null ? String(suggestion.boxSize) : '50')
    const descParts: string[] = []
    if (suggestion?.bulletType) descParts.push(suggestion.bulletType)
    if (suggestion?.rawTitle && suggestion.rawTitle !== suggestion.name) {
      descParts.push(suggestion.rawTitle)
    }
    setNewDescription(descParts.join(' — '))
    setLinkBoxSize(suggestion?.boxSize != null ? String(suggestion.boxSize) : '50')
    setSaveError(null)
  }, [])

  const lookupUpc = useCallback(
    async (rawCode: string, fromCamera = false) => {
      const cleaned = rawCode.trim().replace(/[\s-]+/g, '')
      if (!cleaned) return

      // Fast path: if camera scans the exact same Tier 1 UPC already active and auto-increment is on,
      // immediately bump +1 Box without an extra network round-trip!
      const current = resultRef.current
      if (
        fromCamera &&
        autoIncrementRef.current &&
        current?.tier === 1 &&
        current.ammoType &&
        (current.code === cleaned ||
          current.ammoType.upc === cleaned ||
          `0${current.ammoType.upc}` === cleaned ||
          current.ammoType.upc === `0${cleaned}`)
      ) {
        setBoxesQueued((b) => b + 1)
        if (!mutedRef.current) playScanBeep('match')
        triggerFlash('match')
        setRestockToast(null)
        return
      }

      if (!token) {
        setLookupError('Sign in to your Armory account first to look up and restock UPCs.')
        if (!mutedRef.current) playScanBeep('error')
        return
      }

      setLookingUp(true)
      setLookupError(null)
      setRestockToast(null)
      setSaveError(null)

      try {
        const res = await apiFetch(`/ammo/upc/${encodeURIComponent(cleaned)}`)
        const data = await res.json()
        if (!res.ok) {
          setLookupError(data?.error || 'Failed to look up UPC')
          if (!mutedRef.current) playScanBeep('error')
          return
        }

        const lookup = data as UpcLookupResponse
        setResult(lookup)
        setManualCode(lookup.code)

        if (lookup.tier === 1 && lookup.ammoType) {
          setBoxesQueued(1)
          setOverrideBoxSize(String(lookup.ammoType.boxSize ?? 50))
          setTotalCostDollars('')
          setVendor('')
          setRestockNote('')
          if (!mutedRef.current) playScanBeep('match')
          triggerFlash('match')
        } else {
          populateCreateForm(lookup.suggestion)
          setResolveTab(lookup.tier === 2 ? 'create' : ammoTypes.length > 0 ? 'link' : 'create')
          setLinkAmmoId('')
          setLinkSearch('')
          if (!mutedRef.current) playScanBeep('unknown')
          triggerFlash('unknown')
        }

        const label =
          lookup.tier === 1 && lookup.ammoType
            ? lookup.ammoType.name
            : lookup.suggestion?.name || lookup.suggestion?.rawTitle || 'Unknown UPC'

        setHistory((prev) => [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            code: lookup.code,
            tier: lookup.tier,
            label,
            at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          },
          ...prev.slice(0, 14),
        ])
      } catch {
        setLookupError('Network error while looking up UPC.')
        if (!mutedRef.current) playScanBeep('error')
      } finally {
        setLookingUp(false)
      }
    },
    [ammoTypes.length, apiFetch, populateCreateForm, token, triggerFlash],
  )

  const lookupUpcRef = useRef(lookupUpc)
  useEffect(() => {
    lookupUpcRef.current = lookupUpc
  }, [lookupUpc])

  const stopCamera = useCallback(() => {
    scannerHandleRef.current?.stop()
    scannerHandleRef.current = null
    setCameraActive(false)
    setCameraStarting(false)
  }, [])

  const startCamera = useCallback(
    async (overrideDeviceId?: string) => {
      if (!videoRef.current) return
      stopCamera()
      setCameraError(null)
      setCameraStarting(true)
      try {
        const handle = await startBarcodeScanner({
          videoEl: videoRef.current,
          deviceId: overrideDeviceId ?? (selectedCameraId || undefined),
          onDetect: (evt) => {
            lookupUpcRef.current(evt.code, true)
          },
          onError: (msg) => {
            setCameraError(msg)
          },
        })
        scannerHandleRef.current = handle
        setDetectedEngine(handle.engine)
        setCameraActive(true)
        const updatedDevices = await listVideoDevices()
        setCameras(updatedDevices)
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to access camera. Check browser permissions or use manual UPC input.'
        setCameraError(msg)
        setCameraActive(false)
      } finally {
        setCameraStarting(false)
      }
    },
    [selectedCameraId, stopCamera],
  )

  // Tier 1: Save updated default boxSize on matched ammo_type
  const handleSaveBoxSize = async () => {
    if (!result?.ammoType) return
    const parsed = Math.floor(Number(overrideBoxSize))
    if (!Number.isInteger(parsed) || parsed < 1) return
    setSavingBoxSize(true)
    try {
      const res = await apiFetch(`/ammo/types/${result.ammoType.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ boxSize: parsed }),
      })
      if (res.ok) {
        const updated = (await res.json()) as AmmoTypeItem
        setResult((prev) =>
          prev && prev.ammoType
            ? { ...prev, ammoType: { ...prev.ammoType, boxSize: updated.boxSize } }
            : prev,
        )
        loadAmmoInventory()
      }
    } finally {
      setSavingBoxSize(false)
    }
  }

  // Tier 1: Commit bulk restock transaction
  const effectiveBoxSize = Math.max(1, Math.floor(Number(overrideBoxSize) || 0))
  const totalRoundsQueued = boxesQueued * effectiveBoxSize
  const parsedCostCents = useMemo(() => {
    const cleaned = totalCostDollars.trim()
    if (!cleaned) return null
    const dollars = Number(cleaned)
    if (!Number.isFinite(dollars) || dollars < 0) return null
    return Math.round(dollars * 100)
  }, [totalCostDollars])

  const cprDisplay = useMemo(() => {
    if (parsedCostCents == null || totalRoundsQueued <= 0) return null
    return (parsedCostCents / totalRoundsQueued).toFixed(1)
  }, [parsedCostCents, totalRoundsQueued])

  const handleLogRestock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!result?.ammoType || totalRoundsQueued <= 0) return

    setRestockBusy(true)
    setLookupError(null)
    try {
      // If ammo type didn't have a boxSize yet, save it automatically for future scans
      if (result.ammoType.boxSize == null && effectiveBoxSize >= 1) {
        await apiFetch(`/ammo/types/${result.ammoType.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ boxSize: effectiveBoxSize }),
        })
      }

      const defaultNote = `Barcode restock (${boxesQueued} ${boxesQueued === 1 ? 'box' : 'boxes'} × ${effectiveBoxSize}rd)`
      const res = await apiFetch('/ammo/transactions', {
        method: 'POST',
        body: JSON.stringify({
          type: 'acquisition',
          occurredAt: new Date().toISOString(),
          price: parsedCostCents,
          vendor: vendor.trim() || null,
          note: restockNote.trim() || defaultNote,
          entries: [{ ammoTypeId: result.ammoType.id, quantity: totalRoundsQueued }],
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setLookupError(err.error || 'Failed to log restock transaction')
        return
      }

      const newBalance = (result.ammoType.balance ?? 0) + totalRoundsQueued
      setResult((prev) =>
        prev && prev.ammoType
          ? {
              ...prev,
              ammoType: {
                ...prev.ammoType,
                balance: newBalance,
                boxSize: prev.ammoType.boxSize ?? effectiveBoxSize,
              },
            }
          : prev,
      )
      setRestockToast(
        `Added +${totalRoundsQueued.toLocaleString()} rds (${boxesQueued} ${boxesQueued === 1 ? 'box' : 'boxes'}) to ${result.ammoType.name}. New balance: ${newBalance.toLocaleString()} rds.`,
      )
      setBoxesQueued(1)
      setTotalCostDollars('')
      setRestockNote('')
      if (!muted) playScanBeep('match')
      loadAmmoInventory()
    } finally {
      setRestockBusy(false)
    }
  }

  // Tier 2/3: Create new ammo type with UPC + boxSize, then promote straight to Tier 1
  const handleCreateAmmoType = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!result) return
    if (!newName.trim() || !newCaliber.trim()) {
      setSaveError('Name and Caliber are required.')
      return
    }
    setSaveBusy(true)
    setSaveError(null)
    try {
      const boxVal = newBoxSize.trim() ? Math.floor(Number(newBoxSize)) : null
      const grainVal = newGrain.trim() ? Math.floor(Number(newGrain)) : null
      const res = await apiFetch('/ammo/types', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          caliber: newCaliber.trim(),
          brand: newBrand.trim() || null,
          grain: grainVal && Number.isFinite(grainVal) ? grainVal : null,
          description: newDescription.trim() || null,
          upc: result.code,
          boxSize: boxVal && Number.isFinite(boxVal) && boxVal >= 1 ? boxVal : null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setSaveError(data?.error || 'Failed to create ammo type')
        return
      }
      const created = data as AmmoTypeItem
      setResult({
        tier: 1,
        code: result.code,
        matched: true,
        ammoType: { ...created, balance: 0 },
        suggestion: null,
        externalStatus: 'skipped',
        externalMessage: null,
      })
      setBoxesQueued(1)
      setOverrideBoxSize(String(created.boxSize ?? 50))
      setRestockToast(`Saved "${created.name}" with UPC ${result.code}. Ready to restock!`)
      if (!muted) playScanBeep('match')
      loadAmmoInventory()
    } finally {
      setSaveBusy(false)
    }
  }

  // Tier 2/3: Link UPC + boxSize to an existing ammo_type, then promote straight to Tier 1
  const handleLinkExisting = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!result) return
    const id = Number(linkAmmoId)
    if (!id) {
      setSaveError('Select an existing ammo type to link.')
      return
    }
    setSaveBusy(true)
    setSaveError(null)
    try {
      const boxVal = linkBoxSize.trim() ? Math.floor(Number(linkBoxSize)) : null
      const res = await apiFetch(`/ammo/types/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          upc: result.code,
          boxSize: boxVal && Number.isFinite(boxVal) && boxVal >= 1 ? boxVal : null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setSaveError(data?.error || 'Failed to link UPC')
        return
      }
      const updated = data as AmmoTypeItem
      const existingBalance = ammoTypes.find((a) => a.id === updated.id)?.balance ?? 0
      setResult({
        tier: 1,
        code: result.code,
        matched: true,
        ammoType: { ...updated, balance: existingBalance },
        suggestion: null,
        externalStatus: 'skipped',
        externalMessage: null,
      })
      setBoxesQueued(1)
      setOverrideBoxSize(String(updated.boxSize ?? 50))
      setRestockToast(`Linked UPC ${result.code} to "${updated.name}". Ready to restock!`)
      if (!muted) playScanBeep('match')
      loadAmmoInventory()
    } finally {
      setSaveBusy(false)
    }
  }

  const filteredAmmoForLink = useMemo(() => {
    const q = linkSearch.trim().toLowerCase()
    if (!q) return ammoTypes
    return ammoTypes.filter((a) =>
      `${a.name} ${a.caliber} ${a.brand ?? ''} ${a.grain ?? ''}`.toLowerCase().includes(q),
    )
  }, [ammoTypes, linkSearch])

  const linkedUpcAmmo = useMemo(
    () => ammoTypes.filter((a) => Boolean(a.upc)),
    [ammoTypes],
  )

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 transition-colors">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-stone-200 dark:border-stone-800 bg-white/90 dark:bg-stone-950/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <a
              href="/#/tools"
              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-900"
            >
              ← Tools
            </a>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500 text-stone-950">
                <svg
                  className="w-4 h-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 7V5a2 2 0 0 1 2-2h2" />
                  <path d="M17 3h2a2 2 0 0 1 2 2v2" />
                  <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
                  <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
                  <path d="M8 7v10" />
                  <path d="M12 7v10" />
                  <path d="M16 7v10" />
                </svg>
              </span>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold tracking-tight">
                  Barcode / UPC Lab
                </h1>
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  Phase 1 MVP
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                muted
                  ? 'border-stone-200 dark:border-stone-800 text-stone-400 bg-stone-100/70 dark:bg-stone-900'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
              title={muted ? 'Unmute scan beep' : 'Mute scan beep'}
            >
              <svg
                className="w-3.5 h-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                {muted ? (
                  <>
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </>
                ) : (
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                )}
              </svg>
              <span>{muted ? 'Muted' : 'Beep On'}</span>
            </button>

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900 hover:bg-stone-200 dark:hover:bg-stone-800 cursor-pointer"
            >
              {dark ? '☀ Light' : '☾ Dark'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {/* Auth banner if not signed in */}
        {(!token || authExpired) && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-amber-800 dark:text-amber-200">
              <strong>Sign in required:</strong> Barcode lookup and restock connect to your Armory
              inventory. Sign in on the main app, then return to <code className="font-mono">/barcode-lab</code>.
            </div>
            <a
              href="/"
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-stone-950 hover:bg-amber-400 transition"
            >
              Go to Sign In →
            </a>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Camera Scanner + Manual Input + Quick Tests */}
          <div className="lg:col-span-5 space-y-5">
            {/* Camera Scanner Card */}
            <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 p-4 space-y-3.5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Camera Scanner</h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    UPC-A, UPC-E, EAN-13, EAN-8, Code-128
                  </p>
                </div>
                {detectedEngine && (
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300">
                    {detectedEngine === 'native' ? 'Native Detector' : 'ZXing Fallback'}
                  </span>
                )}
              </div>

              {/* Video Viewfinder */}
              <div
                className={`relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-stone-950 border transition-all ${
                  scanFlash === 'match'
                    ? 'border-emerald-400 ring-4 ring-emerald-500/30'
                    : scanFlash === 'unknown'
                      ? 'border-amber-400 ring-4 ring-amber-500/30'
                      : 'border-stone-800'
                }`}
              >
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-20'}`}
                />

                {/* Targeting Reticle */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-4/5 max-w-[260px] h-28 rounded-xl border-2 border-dashed border-white/40 flex items-center justify-center">
                    {cameraActive ? (
                      <div className="w-full h-0.5 bg-emerald-400/70 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                    ) : (
                      <span className="text-xs text-stone-400 px-3 text-center">
                        Point camera at an ammo box barcode
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {cameraError && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {cameraError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {!cameraActive ? (
                  <button
                    type="button"
                    disabled={cameraStarting}
                    onClick={() => startCamera()}
                    className="flex-1 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-500 text-stone-950 hover:bg-emerald-400 disabled:opacity-50 transition cursor-pointer"
                  >
                    {cameraStarting ? 'Starting Camera…' : 'Start Camera Scanner'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="flex-1 px-4 py-2.5 rounded-xl text-xs font-semibold bg-red-600 text-white hover:bg-red-500 transition cursor-pointer"
                  >
                    Stop Camera
                  </button>
                )}

                {cameras.length > 1 && (
                  <select
                    aria-label="Select camera"
                    value={selectedCameraId}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setSelectedCameraId(nextId)
                      if (cameraActive) startCamera(nextId)
                    }}
                    className="px-2.5 py-2 rounded-xl text-xs border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 max-w-[160px]"
                  >
                    <option value="">Default Rear</option>
                    {cameras.map((cam) => (
                      <option key={cam.deviceId} value={cam.deviceId}>
                        {cam.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-stone-600 dark:text-stone-400 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={autoIncrementOnScan}
                  onChange={(e) => setAutoIncrementOnScan(e.target.checked)}
                  className="rounded border-stone-300 dark:border-stone-700 accent-emerald-500"
                />
                <span>Bulk scan mode: repeat scan of matched UPC adds +1 box</span>
              </label>
            </section>

            {/* Manual UPC Entry & Quick-Test Samples */}
            <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 p-4 space-y-3.5 shadow-sm">
              <div>
                <h2 className="text-sm font-semibold">Manual UPC Input</h2>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Type or paste a barcode, or click a sample UPC to test the 3-tier flow on desktop.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  lookupUpc(manualCode, false)
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="e.g. 076683520004"
                  className="flex-1 px-3 py-2 rounded-xl text-sm font-mono border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
                <button
                  type="submit"
                  disabled={lookingUp || !manualCode.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 hover:opacity-90 disabled:opacity-40 transition cursor-pointer"
                >
                  {lookingUp ? 'Looking up…' : 'Lookup'}
                </button>
              </form>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  Quick-Test Sample UPCs
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {SAMPLE_UPCS.map((sample) => (
                    <button
                      key={sample.code}
                      type="button"
                      disabled={lookingUp}
                      onClick={() => {
                        setManualCode(sample.code)
                        lookupUpc(sample.code, false)
                      }}
                      className="text-left px-2.5 py-2 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/60 hover:border-emerald-500/50 transition cursor-pointer"
                    >
                      <div className="text-xs font-medium truncate">{sample.label}</div>
                      <div className="text-[10px] font-mono text-stone-500 dark:text-stone-400 flex items-center justify-between gap-1 mt-0.5">
                        <span>{sample.code}</span>
                        <span className="font-sans text-stone-400">{sample.hint}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Recent Session Scans */}
            {history.length > 0 && (
              <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 p-4 space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                    Session Scan Log
                  </h2>
                  <button
                    type="button"
                    onClick={() => setHistory([])}
                    className="text-[11px] text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => lookupUpc(item.code, false)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800/70 flex items-center justify-between gap-2 transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{item.label}</div>
                        <div className="text-[10px] font-mono text-stone-500">{item.code}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${tierBadgeClass(item.tier)}`}
                        >
                          T{item.tier}
                        </span>
                        <span className="text-[10px] text-stone-400">{item.at}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT COLUMN: 3-Tier Lookup Result & Fast Restock */}
          <div className="lg:col-span-7 space-y-5">
            {lookupError && (
              <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {lookupError}
              </div>
            )}

            {restockToast && (
              <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
                <span>{restockToast}</span>
                <button
                  type="button"
                  onClick={() => setRestockToast(null)}
                  className="text-xs opacity-70 hover:opacity-100 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Empty / Ready State */}
            {!result && (
              <div className="rounded-2xl border border-dashed border-stone-300 dark:border-stone-800 bg-white/60 dark:bg-stone-900/40 p-8 text-center space-y-4">
                <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                  <svg
                    className="w-6 h-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 7V5a2 2 0 0 1 2-2h2" />
                    <path d="M17 3h2a2 2 0 0 1 2 2v2" />
                    <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
                    <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
                    <path d="M8 7v10" />
                    <path d="M12 7v10" />
                    <path d="M16 7v10" />
                  </svg>
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold">Ready to Scan</h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto leading-relaxed">
                    Scan an ammo box barcode or pick a sample UPC on the left. Known UPCs hit{' '}
                    <strong>Tier 1</strong> for instant +1 Box restocking; unknown UPCs query{' '}
                    <strong>Tier 2</strong> (UPCitemdb) to pre-fill details, or drop into{' '}
                    <strong>Tier 3</strong> manual link/create.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-left pt-2">
                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                    <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                      Tier 1 · Local Match
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-1">
                      Instant match in your ammo_types with box size &amp; bulk scan restock.
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
                    <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      Tier 2 · UPC Lookup
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-1">
                      Queries UPCitemdb &amp; parses brand, caliber, grain, bullet type &amp; box size.
                    </p>
                  </div>
                  <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3">
                    <div className="text-[11px] font-bold text-sky-700 dark:text-sky-300">
                      Tier 3 · Link / Create
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-1">
                      Link to existing ammo or create new — future scans hit Tier 1 immediately.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* TIER 1: LOCAL MATCH & FAST RESTOCK */}
            {result?.tier === 1 && result.ammoType && (
              <section className="rounded-2xl border border-emerald-500/40 bg-white dark:bg-stone-900/80 p-5 space-y-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${tierBadgeClass(1)}`}
                      >
                        Tier 1 · Local Match
                      </span>
                      <span className="text-xs font-mono text-stone-500 dark:text-stone-400">
                        UPC {result.code}
                      </span>
                    </div>
                    <h2 className="text-xl font-bold tracking-tight">{result.ammoType.name}</h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                      <span className="font-medium text-stone-700 dark:text-stone-200">
                        {result.ammoType.caliber}
                      </span>
                      {result.ammoType.grain != null && <span>• {result.ammoType.grain}gr</span>}
                      {result.ammoType.brand && <span>• {result.ammoType.brand}</span>}
                      {result.ammoType.boxSize != null && (
                        <span>• {result.ammoType.boxSize} rds/box</span>
                      )}
                    </div>
                  </div>

                  <div className="text-right rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 px-3.5 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-stone-500">
                      In Storage
                    </div>
                    <div className="text-lg font-bold tabular-nums">
                      {(result.ammoType.balance ?? 0).toLocaleString()}{' '}
                      <span className="text-xs font-normal text-stone-500">rds</span>
                    </div>
                  </div>
                </div>

                {/* Bulk Restock Controls */}
                <form onSubmit={handleLogRestock} className="space-y-4 border-t border-stone-200 dark:border-stone-800 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                        Fast +1 Box / Bulk Scan Restock
                      </div>
                      <p className="text-xs text-stone-500 dark:text-stone-400">
                        Tap +1 Box or keep scanning boxes of this UPC to accumulate rounds.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBoxesQueued((b) => b + 1)
                        if (!muted) playScanBeep('match')
                      }}
                      className="px-4 py-2 rounded-xl text-sm font-bold bg-emerald-500 text-stone-950 hover:bg-emerald-400 active:scale-[0.98] transition cursor-pointer"
                    >
                      +1 Box (+{effectiveBoxSize} rds)
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* Boxes stepper */}
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 p-3">
                      <label className="block text-[11px] font-medium text-stone-500 mb-1.5">
                        Boxes Scanned
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setBoxesQueued((b) => Math.max(1, b - 1))}
                          className="h-8 w-8 rounded-lg border border-stone-300 dark:border-stone-700 font-bold hover:bg-stone-200 dark:hover:bg-stone-800 cursor-pointer"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min={1}
                          value={boxesQueued}
                          onChange={(e) => setBoxesQueued(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                          className="w-full text-center font-bold text-base bg-transparent focus:outline-none tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => setBoxesQueued((b) => b + 1)}
                          className="h-8 w-8 rounded-lg border border-stone-300 dark:border-stone-700 font-bold hover:bg-stone-200 dark:hover:bg-stone-800 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Box size */}
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 p-3">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[11px] font-medium text-stone-500">
                          Rounds / Box
                        </label>
                        {String(result.ammoType.boxSize ?? '') !== overrideBoxSize && (
                          <button
                            type="button"
                            disabled={savingBoxSize}
                            onClick={handleSaveBoxSize}
                            className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {savingBoxSize ? 'Saving…' : 'Save default'}
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        min={1}
                        value={overrideBoxSize}
                        onChange={(e) => setOverrideBoxSize(e.target.value)}
                        className="w-full px-2 py-1 rounded-lg text-sm font-semibold border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 tabular-nums"
                      />
                    </div>

                    {/* Total rounds */}
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 flex flex-col justify-center">
                      <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Total to Add
                      </div>
                      <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        +{totalRoundsQueued.toLocaleString()}{' '}
                        <span className="text-xs font-normal">rds</span>
                      </div>
                    </div>
                  </div>

                  {/* Optional Cost / Vendor / Note */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-stone-500 mb-1">
                        Total Cost ($) <span className="text-stone-400">optional</span>
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="e.g. 24.99"
                          value={totalCostDollars}
                          onChange={(e) => setTotalCostDollars(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                        {cprDisplay && (
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            {cprDisplay}¢/rd
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-stone-500 mb-1">
                        Vendor <span className="text-stone-400">optional</span>
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Academy, SGAmmo"
                        value={vendor}
                        onChange={(e) => setVendor(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-stone-500 mb-1">
                        Note <span className="text-stone-400">optional</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Auto-filled with box count"
                        value={restockNote}
                        onChange={(e) => setRestockNote(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setResult(null)}
                      className="text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer"
                    >
                      Clear active scan
                    </button>
                    <button
                      type="submit"
                      disabled={restockBusy || totalRoundsQueued <= 0}
                      className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 hover:opacity-90 disabled:opacity-40 transition cursor-pointer"
                    >
                      {restockBusy
                        ? 'Logging Restock…'
                        : `Log Restock (+${totalRoundsQueued.toLocaleString()} rds)`}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {/* TIER 2 & TIER 3: UNKNOWN LOCALLY -> CREATE NEW OR LINK EXISTING */}
            {result && result.tier !== 1 && (
              <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/80 p-5 space-y-5 shadow-sm">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${tierBadgeClass(result.tier)}`}
                    >
                      {result.tier === 2
                        ? 'Tier 2 · Public UPC Suggestion'
                        : 'Tier 3 · Manual Link or Create'}
                    </span>
                    <span className="text-xs font-mono text-stone-500 dark:text-stone-400">
                      UPC {result.code}
                    </span>
                  </div>

                  {result.tier === 2 && result.suggestion && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5">
                      <div className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                        {result.suggestion.rawTitle || result.suggestion.name}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {result.suggestion.brand && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/70 dark:bg-stone-900/80 border border-amber-500/20">
                            Brand: <strong>{result.suggestion.brand}</strong>
                          </span>
                        )}
                        {result.suggestion.caliber && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/70 dark:bg-stone-900/80 border border-amber-500/20">
                            Caliber: <strong>{result.suggestion.caliber}</strong>
                          </span>
                        )}
                        {result.suggestion.grain != null && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/70 dark:bg-stone-900/80 border border-amber-500/20">
                            Grain: <strong>{result.suggestion.grain}gr</strong>
                          </span>
                        )}
                        {result.suggestion.bulletType && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/70 dark:bg-stone-900/80 border border-amber-500/20">
                            Type: <strong>{result.suggestion.bulletType}</strong>
                          </span>
                        )}
                        {result.suggestion.boxSize != null && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/70 dark:bg-stone-900/80 border border-amber-500/20">
                            Box: <strong>{result.suggestion.boxSize} rds</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {result.tier === 3 && (
                    <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2.5 text-xs text-sky-800 dark:text-sky-200">
                      {result.externalMessage ||
                        'UPC not found locally or in the public directory. Link it to an existing ammo type or create a new one below — future scans will match Tier 1 immediately.'}
                    </div>
                  )}
                </div>

                {/* Mode Tabs */}
                <div className="flex rounded-xl bg-stone-100 dark:bg-stone-950 p-1 border border-stone-200 dark:border-stone-800">
                  <button
                    type="button"
                    onClick={() => {
                      setResolveTab('create')
                      setSaveError(null)
                    }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                      resolveTab === 'create'
                        ? 'bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 shadow-sm'
                        : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'
                    }`}
                  >
                    Create New Ammo Type
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResolveTab('link')
                      setSaveError(null)
                    }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                      resolveTab === 'link'
                        ? 'bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 shadow-sm'
                        : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'
                    }`}
                  >
                    Link to Existing ({ammoTypes.length})
                  </button>
                </div>

                {saveError && (
                  <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                    {saveError}
                  </div>
                )}

                {resolveTab === 'create' ? (
                  <form onSubmit={handleCreateAmmoType} className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-stone-500 mb-1">
                          Name *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Blazer Brass 9mm 115gr FMJ"
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-stone-500 mb-1">
                          Caliber *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. 9mm, 5.56 NATO, .22 LR"
                          value={newCaliber}
                          onChange={(e) => setNewCaliber(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-stone-500 mb-1">
                          Brand
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Blazer, Federal, Hornady"
                          value={newBrand}
                          onChange={(e) => setNewBrand(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-stone-500 mb-1">
                          Grain
                        </label>
                        <input
                          type="number"
                          min={1}
                          placeholder="e.g. 115"
                          value={newGrain}
                          onChange={(e) => setNewGrain(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-stone-500 mb-1">
                          Box Size (rds/box)
                        </label>
                        <input
                          type="number"
                          min={1}
                          placeholder="e.g. 50"
                          value={newBoxSize}
                          onChange={(e) => setNewBoxSize(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-stone-500 mb-1">
                          Description / Bullet Type
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. FMJ brass case range ammo"
                          value={newDescription}
                          onChange={(e) => setNewDescription(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="submit"
                        disabled={saveBusy}
                        className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-500 text-stone-950 hover:bg-emerald-400 disabled:opacity-40 transition cursor-pointer"
                      >
                        {saveBusy ? 'Saving…' : 'Save Ammo Type & Link UPC'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleLinkExisting} className="space-y-3.5">
                    {ammoTypes.length === 0 ? (
                      <div className="text-xs text-stone-500 py-4 text-center">
                        You don&apos;t have any ammo types yet — switch to{' '}
                        <button
                          type="button"
                          onClick={() => setResolveTab('create')}
                          className="underline font-semibold cursor-pointer"
                        >
                          Create New Ammo Type
                        </button>
                        .
                      </div>
                    ) : (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-stone-500 mb-1">
                            Search your ammo types
                          </label>
                          <input
                            type="text"
                            placeholder="Filter by name, caliber, brand…"
                            value={linkSearch}
                            onChange={(e) => setLinkSearch(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                          />
                        </div>

                        <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                          {filteredAmmoForLink.map((ammo) => {
                            const selected = String(ammo.id) === linkAmmoId
                            return (
                              <button
                                key={ammo.id}
                                type="button"
                                onClick={() => {
                                  setLinkAmmoId(String(ammo.id))
                                  if (ammo.boxSize != null) {
                                    setLinkBoxSize(String(ammo.boxSize))
                                  }
                                }}
                                className={`w-full text-left px-3 py-2 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                                  selected
                                    ? 'border-emerald-500 bg-emerald-500/10'
                                    : 'border-stone-200 dark:border-stone-800 hover:border-stone-400 dark:hover:border-stone-600'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold truncate">{ammo.name}</div>
                                  <div className="text-[11px] text-stone-500 dark:text-stone-400">
                                    {ammo.caliber}
                                    {ammo.grain != null ? ` · ${ammo.grain}gr` : ''}
                                    {ammo.brand ? ` · ${ammo.brand}` : ''}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  {ammo.upc ? (
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-stone-200/70 dark:bg-stone-800 text-stone-500">
                                      UPC linked
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-stone-400">No UPC</span>
                                  )}
                                </div>
                              </button>
                            )
                          })}
                        </div>

                        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                          <div className="w-36">
                            <label className="block text-[11px] font-medium text-stone-500 mb-1">
                              Box Size (rds/box)
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={linkBoxSize}
                              onChange={(e) => setLinkBoxSize(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl text-sm border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={saveBusy || !linkAmmoId}
                            className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-500 text-stone-950 hover:bg-emerald-400 disabled:opacity-40 transition cursor-pointer"
                          >
                            {saveBusy ? 'Linking…' : `Link UPC ${result.code}`}
                          </button>
                        </div>
                      </>
                    )}
                  </form>
                )}
              </section>
            )}

            {/* Saved Local UPCs Quick Reference */}
            {linkedUpcAmmo.length > 0 && (
              <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 p-4 space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                    Your Linked UPCs ({linkedUpcAmmo.length})
                  </h2>
                  <span className="text-[11px] text-stone-400">Click any to test Tier 1</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {linkedUpcAmmo.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => a.upc && lookupUpc(a.upc, false)}
                      className="text-left px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-800 hover:border-emerald-500/50 transition cursor-pointer flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{a.name}</div>
                        <div className="text-[10px] font-mono text-stone-500">
                          {a.upc} {a.boxSize ? `· ${a.boxSize}rd/box` : ''}
                        </div>
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-stone-600 dark:text-stone-300 shrink-0">
                        {(a.balance ?? 0).toLocaleString()}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
