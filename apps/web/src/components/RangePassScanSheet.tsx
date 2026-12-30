import { useEffect, useMemo, useState } from 'react'
import { generateBarcodeSvg, type BarcodeFormat } from '../lib/barcodeSvg'
import {
  billingCycleLabel,
  daysUntilDate,
  effectiveBarcodeValue,
  formatShortUtcDate,
  type SavedRange,
} from '../lib/rangesApi'
import { fetchDocumentBlob } from '../lib/documentsApi'
import { getCachedDocumentBlob } from '../lib/documentOfflineCache'

export function BarcodeVector({
  value,
  format,
  className = '',
  compact = false,
}: {
  value: string
  format: BarcodeFormat
  className?: string
  compact?: boolean
}) {
  const encoded = useMemo(() => generateBarcodeSvg(value, format), [value, format])

  if (!encoded.ok || 'error' in encoded) {
    return (
      <div className={`rounded-xl bg-neutral-100 dark:bg-neutral-800 px-3 py-4 text-center text-xs text-neutral-500 dark:text-neutral-400 ${className}`}>
        {'error' in encoded ? encoded.error : 'Unable to render barcode'}
      </div>
    )
  }

  const isQr = format === 'qr'
  return (
    <div
      className={`rounded-xl bg-white text-black border border-neutral-200 flex flex-col items-center justify-center select-all ${
        compact ? 'px-3 py-2.5' : 'px-5 py-6'
      } ${className}`}
    >
      <svg
        viewBox={encoded.viewBox}
        preserveAspectRatio={isQr ? 'xMidYMid meet' : 'none'}
        shapeRendering="crispEdges"
        className={
          isQr
            ? compact
              ? 'w-24 h-24'
              : 'w-48 h-48 sm:w-56 sm:h-56'
            : compact
              ? 'w-full h-12 max-w-[260px]'
              : 'w-full h-24 sm:h-28 max-w-[380px]'
        }
        role="img"
        aria-label={`${format.toUpperCase()} barcode for ${encoded.displayValue}`}
      >
        <rect x="0" y="0" width={encoded.width} height={encoded.height} fill="#ffffff" />
        {encoded.rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="#000000" />
        ))}
      </svg>
      <p
        className={`font-mono font-bold tracking-[0.22em] text-black ${
          compact ? 'text-xs mt-1.5' : 'text-base sm:text-lg mt-3'
        }`}
      >
        {encoded.displayValue}
      </p>
    </div>
  )
}

export function RangePassScanSheet({
  range,
  onClose,
  onEdit,
}: {
  range: SavedRange | null
  onClose: () => void
  onEdit?: (range: SavedRange) => void
}) {
  const [modeOverride, setModeOverride] = useState<{ rangeId: number; mode: 'barcode' | 'photo' } | null>(null)
  const [wakeLocked, setWakeLocked] = useState(false)
  const [photoState, setPhotoState] = useState<{
    docId: number | null
    url: string | null
    error: string | null
  }>({ docId: null, url: null, error: null })

  const barcodeVal = range ? effectiveBarcodeValue(range) : ''
  const hasPhoto = Boolean(range?.cardPhotoDocumentId)
  const defaultMode: 'barcode' | 'photo' = barcodeVal ? 'barcode' : hasPhoto ? 'photo' : 'barcode'
  const mode: 'barcode' | 'photo' =
    range && modeOverride?.rangeId === range.id ? modeOverride.mode : defaultMode
  const setMode = (next: 'barcode' | 'photo') => {
    if (range) setModeOverride({ rangeId: range.id, mode: next })
  }

  // Escape to close
  useEffect(() => {
    if (!range) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [range, onClose])

  // Automatic Screen Wake Lock (Scan Boost)
  useEffect(() => {
    if (!range) return
    let active = true
    let sentinel: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> }
    }
    if (nav.wakeLock?.request) {
      nav.wakeLock
        .request('screen')
        .then((s) => {
          if (!active) {
            void s.release().catch(() => {})
            return
          }
          sentinel = s
          setWakeLocked(true)
        })
        .catch(() => {
          if (active) setWakeLocked(false)
        })
    }
    return () => {
      active = false
      setWakeLocked(false)
      if (sentinel) void sentinel.release().catch(() => {})
    }
  }, [range])

  // Load fallback card photo (offline cache first, then network)
  useEffect(() => {
    const docId = range?.cardPhotoDocumentId ?? null
    if (!docId || mode !== 'photo') return
    let cancelled = false
    let createdUrl: string | null = null

    ;(async () => {
      try {
        const cached = await getCachedDocumentBlob(docId)
        const blob = cached ? cached.blob : (await fetchDocumentBlob(docId)).blob
        if (cancelled) return
        createdUrl = URL.createObjectURL(blob)
        setPhotoState({ docId, url: createdUrl, error: null })
      } catch {
        if (!cancelled) setPhotoState({ docId, url: null, error: 'Could not load fallback card photo.' })
      }
    })()

    return () => {
      cancelled = true
      if (createdUrl) URL.revokeObjectURL(createdUrl)
    }
  }, [range?.cardPhotoDocumentId, mode])

  const photoLoading = Boolean(
    range?.cardPhotoDocumentId && mode === 'photo' && photoState.docId !== range.cardPhotoDocumentId,
  )
  const photoUrl = range?.cardPhotoDocumentId && photoState.docId === range.cardPhotoDocumentId ? photoState.url : null
  const photoError = range?.cardPhotoDocumentId && photoState.docId === range.cardPhotoDocumentId ? photoState.error : null

  if (!range) return null

  const renewalDays = daysUntilDate(range.renewalDate)
  const waiverDays = daysUntilDate(range.waiverExpiresAt)

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4 anim-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${range.name} Membership Pass`}
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-neutral-950 text-white border-t sm:border border-neutral-800 shadow-2xl overflow-hidden anim-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="px-5 py-4 border-b border-neutral-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Scan Boost{wakeLocked ? ' · Screen Awake' : ''}
              </span>
              {range.membershipTier && (
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  {range.membershipTier}
                </span>
              )}
            </div>
            <h3 className="text-lg font-semibold text-white mt-1.5 truncate">{range.name}</h3>
            {range.address && <p className="text-xs text-neutral-400 truncate mt-0.5">{range.address}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 text-xs rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 cursor-pointer shrink-0"
          >
            Done
          </button>
        </div>

        {/* Mode toggle when fallback photo is attached */}
        {hasPhoto && barcodeVal && (
          <div className="px-5 pt-4">
            <div className="grid grid-cols-2 p-1 rounded-xl bg-neutral-900 border border-neutral-800 text-xs font-medium">
              <button
                type="button"
                onClick={() => setMode('barcode')}
                className={`py-1.5 rounded-lg transition cursor-pointer ${
                  mode === 'barcode' ? 'bg-white text-black font-semibold' : 'text-neutral-400 hover:text-white'
                }`}
              >
                Vector Barcode ({range.barcodeFormat.toUpperCase()})
              </button>
              <button
                type="button"
                onClick={() => setMode('photo')}
                className={`py-1.5 rounded-lg transition cursor-pointer ${
                  mode === 'photo' ? 'bg-white text-black font-semibold' : 'text-neutral-400 hover:text-white'
                }`}
              >
                Card Photo Fallback
              </button>
            </div>
          </div>
        )}

        {/* High-contrast white scan surface */}
        <div className="p-5">
          {mode === 'barcode' && barcodeVal ? (
            <div className="rounded-2xl bg-white p-2 shadow-inner">
              <BarcodeVector value={barcodeVal} format={range.barcodeFormat} />
            </div>
          ) : mode === 'photo' && hasPhoto ? (
            <div className="rounded-2xl bg-white p-3 min-h-[200px] flex items-center justify-center">
              {photoLoading && <p className="text-xs text-neutral-500">Loading card photo…</p>}
              {photoError && <p className="text-xs text-red-600">{photoError}</p>}
              {photoUrl && (
                <img
                  src={photoUrl}
                  alt={`${range.name} membership card`}
                  className="max-h-64 w-auto rounded-lg object-contain"
                />
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-neutral-900 border border-neutral-800 p-6 text-center">
              <p className="text-sm text-neutral-300 font-medium">No Member ID or Card Photo saved yet</p>
              <p className="text-xs text-neutral-500 mt-1">
                Edit this range to add your Member ID or upload a card photo.
              </p>
            </div>
          )}

          {/* Status & membership metadata */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-neutral-900 border border-neutral-800 px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-neutral-500">Member ID</p>
              <p className="font-mono font-semibold text-white mt-0.5 truncate">{range.memberId || '—'}</p>
            </div>
            <div className="rounded-xl bg-neutral-900 border border-neutral-800 px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-neutral-500">Renewal</p>
              <p
                className={`font-medium mt-0.5 truncate ${
                  renewalDays != null && renewalDays < 0
                    ? 'text-red-400'
                    : renewalDays != null && renewalDays <= 30
                      ? 'text-amber-400'
                      : 'text-neutral-200'
                }`}
              >
                {range.billingCycle === 'lifetime'
                  ? 'Lifetime'
                  : range.renewalDate
                    ? `${formatShortUtcDate(range.renewalDate)}${
                        renewalDays != null && renewalDays <= 30
                          ? renewalDays < 0
                            ? ' (Expired)'
                            : ` (${renewalDays}d)`
                          : ''
                      }`
                    : billingCycleLabel(range.billingCycle)}
              </p>
            </div>
            {range.waiverExpiresAt && (
              <div className="rounded-xl bg-neutral-900 border border-neutral-800 px-3 py-2.5 col-span-2 flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-wider text-neutral-500">Waiver / Holster Qual</span>
                <span
                  className={`font-medium ${
                    waiverDays != null && waiverDays < 0
                      ? 'text-red-400'
                      : waiverDays != null && waiverDays <= 30
                        ? 'text-amber-400'
                        : 'text-neutral-200'
                  }`}
                >
                  {waiverDays != null && waiverDays < 0
                    ? `Expired ${formatShortUtcDate(range.waiverExpiresAt)}`
                    : `Valid through ${formatShortUtcDate(range.waiverExpiresAt)}`}
                </span>
              </div>
            )}
            {range.perks && (
              <div className="rounded-xl bg-neutral-900 border border-neutral-800 px-3 py-2.5 col-span-2">
                <p className="text-[10px] uppercase tracking-wider text-neutral-500">Perks &amp; Guest Passes</p>
                <p className="text-neutral-200 mt-0.5">{range.perks}</p>
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-2">
            {range.bookingUrl ? (
              <a
                href={range.bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 text-xs font-medium rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-100 transition"
              >
                Book Lane ↗
              </a>
            ) : (
              <span />
            )}
            {onEdit && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onEdit(range)
                }}
                className="px-3 py-2 text-xs font-medium rounded-xl border border-neutral-700 text-neutral-300 hover:text-white hover:bg-neutral-800 cursor-pointer"
              >
                Edit Pass Details
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
