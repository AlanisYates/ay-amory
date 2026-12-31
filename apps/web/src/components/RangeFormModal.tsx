import { useEffect, useState, type FormEvent } from 'react'
import type { BarcodeFormat } from '../lib/barcodeSvg'
import {
  RANGE_RULE_PRESETS,
  createRange,
  deleteRange,
  rangeRuleLabel,
  updateRange,
  type RangeBillingCycle,
  type RangeEnvironment,
  type SavedRange,
} from '../lib/rangesApi'
import { deleteDocument, uploadDocument } from '../lib/documentsApi'
import { BarcodeVector } from './RangePassScanSheet'

function isoToDateInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

function centsToDollarsInput(cents: number | null | undefined): string {
  if (cents == null) return ''
  return (cents / 100).toFixed(2)
}

export function formatUsPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1)
  }
  digits = digits.slice(0, 10)
  if (digits.length === 0) return ''
  if (digits.length <= 3) return digits
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}

export function RangeFormModal(props: {
  open: boolean
  initialRange: SavedRange | null
  onClose: () => void
  onSaved: (range: SavedRange) => void
  onDeleted?: (id: number) => void
}) {
  if (!props.open) return null
  return <RangeFormModalInner key={props.initialRange?.id ?? 'new'} {...props} />
}

function RangeFormModalInner({
  initialRange,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean
  initialRange: SavedRange | null
  onClose: () => void
  onSaved: (range: SavedRange) => void
  onDeleted?: (id: number) => void
}) {
  const [name, setName] = useState(initialRange?.name ?? '')
  const [environment, setEnvironment] = useState<RangeEnvironment>(initialRange?.environment ?? 'indoor')
  const [isHome, setIsHome] = useState(initialRange?.isHome ?? false)
  const [address, setAddress] = useState(initialRange?.address ?? '')
  const [phone, setPhone] = useState(() => formatUsPhone(initialRange?.phone ?? ''))
  const [hours, setHours] = useState(initialRange?.hours ?? '')
  const [bookingUrl, setBookingUrl] = useState(initialRange?.bookingUrl ?? '')
  const [ruleTags, setRuleTags] = useState<string[]>(initialRange?.ruleTags ?? [])
  const [customRule, setCustomRule] = useState('')
  const [caliberLimits, setCaliberLimits] = useState(initialRange?.caliberLimits ?? '')
  const [notes, setNotes] = useState(initialRange?.notes ?? '')

  // Progressive membership section
  const [hasMembership, setHasMembership] = useState(initialRange?.hasMembership ?? false)
  const [membershipTier, setMembershipTier] = useState(initialRange?.membershipTier ?? '')
  const [memberId, setMemberId] = useState(initialRange?.memberId ?? '')
  const [barcodeValue, setBarcodeValue] = useState(initialRange?.barcodeValue ?? '')
  const [barcodeFormat, setBarcodeFormat] = useState<BarcodeFormat>(initialRange?.barcodeFormat ?? 'code39')
  const [billingCycle, setBillingCycle] = useState<RangeBillingCycle | ''>(initialRange?.billingCycle ?? 'annual')
  const [costDollars, setCostDollars] = useState(centsToDollarsInput(initialRange?.membershipCostCents))
  const [autoRenew, setAutoRenew] = useState(initialRange?.autoRenew ?? false)
  const [renewalDate, setRenewalDate] = useState(isoToDateInput(initialRange?.renewalDate))
  const [waiverExpiresAt, setWaiverExpiresAt] = useState(isoToDateInput(initialRange?.waiverExpiresAt))
  const [perks, setPerks] = useState(initialRange?.perks ?? '')
  const [cardPhotoDocumentId] = useState<number | null>(initialRange?.cardPhotoDocumentId ?? null)
  const [pendingCardFile, setPendingCardFile] = useState<File | null>(null)
  const [removeExistingCardPhoto, setRemoveExistingCardPhoto] = useState(false)

  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggleRule = (key: string) => {
    setRuleTags((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const addCustomRule = () => {
    const trimmed = customRule.trim()
    if (!trimmed) return
    if (!ruleTags.includes(trimmed)) setRuleTags((prev) => [...prev, trimmed])
    setCustomRule('')
  }

  const previewBarcodeValue = (barcodeValue || memberId).trim()

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError('Range name is required.')
      return
    }
    setSaving(true)
    setError(null)

    try {
      let parsedCostCents: number | null = null
      if (hasMembership && costDollars.trim() !== '') {
        const num = Number(costDollars)
        if (!Number.isFinite(num) || num < 0) {
          throw new Error('Membership cost must be a valid non-negative dollar amount.')
        }
        parsedCostCents = Math.round(num * 100)
      }

      const basePayload = {
        name: name.trim(),
        environment,
        isHome,
        address: address.trim() || null,
        phone: phone.trim() || null,
        hours: hours.trim() || null,
        bookingUrl: bookingUrl.trim() || null,
        ruleTags,
        caliberLimits: caliberLimits.trim() || null,
        notes: notes.trim() || null,
        hasMembership,
        membershipTier: hasMembership ? membershipTier.trim() || null : null,
        memberId: hasMembership ? memberId.trim() || null : null,
        barcodeValue: hasMembership ? barcodeValue.trim() || null : null,
        barcodeFormat,
        billingCycle: hasMembership && billingCycle ? billingCycle : null,
        membershipCostCents: hasMembership ? parsedCostCents : null,
        autoRenew: hasMembership ? autoRenew : false,
        renewalDate: hasMembership && renewalDate ? `${renewalDate}T00:00:00.000Z` : null,
        waiverExpiresAt: hasMembership && waiverExpiresAt ? `${waiverExpiresAt}T00:00:00.000Z` : null,
        perks: hasMembership ? perks.trim() || null : null,
        cardPhotoDocumentId: removeExistingCardPhoto ? null : cardPhotoDocumentId,
      }

      let saved = initialRange
        ? await updateRange(initialRange.id, basePayload)
        : await createRange(basePayload)

      // Handle fallback card photo upload/removal cleanly after we have a range id
      if (removeExistingCardPhoto && initialRange?.cardPhotoDocumentId) {
        await deleteDocument(initialRange.cardPhotoDocumentId).catch(() => {})
      }

      if (hasMembership && pendingCardFile) {
        const uploaded = await uploadDocument({
          file: pendingCardFile,
          entityType: 'range',
          entityId: saved.id,
          category: 'membership_card',
          title: `${saved.name} Membership Card`,
          showInRangeWallet: true,
        })
        if (initialRange?.cardPhotoDocumentId && initialRange.cardPhotoDocumentId !== uploaded.id) {
          await deleteDocument(initialRange.cardPhotoDocumentId).catch(() => {})
        }
        saved = await updateRange(saved.id, { cardPhotoDocumentId: uploaded.id })
      }

      onSaved(saved)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save range')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!initialRange) return
    setDeleting(true)
    setError(null)
    try {
      await deleteRange(initialRange.id)
      onDeleted?.(initialRange.id)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete range')
    } finally {
      setDeleting(false)
    }
  }

  const presetKeys = new Set(RANGE_RULE_PRESETS.map((p) => p.key))
  const customRuleTags = ruleTags.filter((t) => !presetKeys.has(t))

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/60 flex items-end sm:items-center justify-center pt-[max(0.75rem,env(safe-area-inset-top))] px-0 pb-0 sm:p-4 anim-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving && !deleting) onClose()
      }}
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-2xl max-h-[88dvh] rounded-t-2xl sm:rounded-2xl bg-white dark:bg-neutral-900 border-t sm:border border-neutral-200 dark:border-neutral-800 shadow-2xl flex flex-col overflow-hidden anim-sheet"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {initialRange ? 'Edit Saved Range' : 'Add Saved Range'}
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Save range rules, booking links, and an optional scannable membership pass.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 text-xs rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 dark:text-neutral-400 cursor-pointer"
          >
            Cancel
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* 1. Basics */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Range Basics
              </p>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isHome}
                  onChange={(e) => setIsHome(e.target.checked)}
                  className="rounded border-neutral-300 text-amber-500 focus:ring-amber-500"
                />
                <span>Pin as Home Range</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Range Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Athena Gun Club"
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Environment
                </label>
                <select
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value as RangeEnvironment)}
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                >
                  <option value="indoor">Indoor</option>
                  <option value="outdoor">Outdoor</option>
                  <option value="both">Indoor &amp; Outdoor</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="10814 Katy Fwy, Houston, TX"
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Phone
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={14}
                  value={phone}
                  onChange={(e) => setPhone(formatUsPhone(e.target.value))}
                  placeholder="(713) 461-5900"
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Lane Booking URL
                </label>
                <input
                  type="url"
                  value={bookingUrl}
                  onChange={(e) => setBookingUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Hours
                </label>
                <input
                  type="text"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  placeholder="Mon–Sun 10am–8pm"
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
            </div>
          </div>

          {/* 2. Ammo & Range Rules */}
          <div className="space-y-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Ammo &amp; Range Rules
              </p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                Selected rules show soft amber warnings when packing conflicting ammo for a Range Day.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {RANGE_RULE_PRESETS.map((preset) => {
                const active = ruleTags.includes(preset.key)
                const activeCls =
                  preset.tone === 'warn'
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-200'
                    : preset.tone === 'good'
                      ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-800 dark:text-emerald-200'
                      : 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white'
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => toggleRule(preset.key)}
                    className={`px-2.5 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                      active
                        ? activeCls
                        : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {preset.label}
                  </button>
                )
              })}
              {customRuleTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleRule(tag)}
                  className="px-2.5 py-1.5 rounded-full text-xs font-medium border bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white cursor-pointer"
                >
                  ✓ {rangeRuleLabel(tag)} ×
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={customRule}
                onChange={(e) => setCustomRule(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustomRule()
                  }
                }}
                placeholder="Add custom rule tag (e.g. No binary triggers)"
                className="flex-1 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
              <button
                type="button"
                onClick={addCustomRule}
                className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                Add Tag
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                Caliber / Shotgun Limits
              </label>
              <input
                type="text"
                value={caliberLimits}
                onChange={(e) => setCaliberLimits(e.target.value)}
                placeholder="e.g. Up to .308 Win; shotgun slugs only"
                className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
          </div>

          {/* 3. Progressive Membership / Digital Pass Toggle */}
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50 p-4 space-y-4">
            <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
              <div>
                <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  I have a membership / pass here
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Store your scannable barcode, renewal alerts, waiver date, and perks.
                </p>
              </div>
              <input
                type="checkbox"
                checked={hasMembership}
                onChange={(e) => setHasMembership(e.target.checked)}
                className="h-5 w-5 rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500"
              />
            </label>

            {hasMembership && (
              <div className="space-y-4 pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Member ID
                    </label>
                    <input
                      type="text"
                      value={memberId}
                      onChange={(e) => setMemberId(e.target.value)}
                      placeholder="e.g. EX10226"
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm font-mono text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Membership Tier
                    </label>
                    <input
                      type="text"
                      value={membershipTier}
                      onChange={(e) => setMembershipTier(e.target.value)}
                      placeholder="e.g. Executive / VIP"
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Barcode Format
                    </label>
                    <select
                      value={barcodeFormat}
                      onChange={(e) => setBarcodeFormat(e.target.value as BarcodeFormat)}
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    >
                      <option value="code39">Code 39 (Standard Club)</option>
                      <option value="code128">Code 128</option>
                      <option value="qr">QR Code</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    Custom Barcode Value (optional — defaults to Member ID)
                  </label>
                  <input
                    type="text"
                    value={barcodeValue}
                    onChange={(e) => setBarcodeValue(e.target.value)}
                    placeholder={memberId || 'Leave blank to encode Member ID'}
                    className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm font-mono text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>

                {/* Live SVG barcode preview */}
                {previewBarcodeValue && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Live Vector Preview
                    </p>
                    <BarcodeVector value={previewBarcodeValue} format={barcodeFormat} compact />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Billing Cycle
                    </label>
                    <select
                      value={billingCycle}
                      onChange={(e) => setBillingCycle(e.target.value as RangeBillingCycle | '')}
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    >
                      <option value="">Not specified</option>
                      <option value="monthly">Monthly</option>
                      <option value="6_month">6-Month</option>
                      <option value="annual">Annual</option>
                      <option value="lifetime">Lifetime</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Membership Cost ($)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={costDollars}
                      onChange={(e) => setCostDollars(e.target.value)}
                      placeholder="499.00"
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoRenew}
                        onChange={(e) => setAutoRenew(e.target.checked)}
                        className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>Auto-Renew ON</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Renewal Date
                    </label>
                    <input
                      type="date"
                      value={renewalDate}
                      onChange={(e) => setRenewalDate(e.target.value)}
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                      Annual Waiver / Holster-Qual Expiry
                    </label>
                    <input
                      type="date"
                      value={waiverExpiresAt}
                      onChange={(e) => setWaiverExpiresAt(e.target.value)}
                      className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                    Perks &amp; Guest Passes
                  </label>
                  <input
                    type="text"
                    value={perks}
                    onChange={(e) => setPerks(e.target.value)}
                    placeholder="e.g. Free lane reservations, 2 guest passes/mo, 10% off ammo"
                    className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>

                {/* Fallback card photo */}
                <div className="rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 p-3 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200">
                      Fallback Card Photo (optional)
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {pendingCardFile
                        ? `Selected: ${pendingCardFile.name}`
                        : cardPhotoDocumentId && !removeExistingCardPhoto
                          ? 'Card photo attached (available as fallback in Scan Sheet)'
                          : 'Upload a photo of your physical card if needed.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {cardPhotoDocumentId && !removeExistingCardPhoto && !pendingCardFile && (
                      <button
                        type="button"
                        onClick={() => setRemoveExistingCardPhoto(true)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-red-200 dark:border-red-800/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                    <label className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">
                      {pendingCardFile || (cardPhotoDocumentId && !removeExistingCardPhoto) ? 'Replace Photo' : 'Upload Photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null
                          setPendingCardFile(f)
                          if (f) setRemoveExistingCardPhoto(false)
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4. Notes */}
          <div>
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
              General Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Parking tips, favorite lanes, RSO notes…"
              className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 bg-neutral-50/60 dark:bg-neutral-950/40">
          {initialRange ? (
            confirmDelete ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? 'Deleting…' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1.5 text-xs rounded-lg text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
              >
                Delete Range
              </button>
            )
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving…' : initialRange ? 'Save Changes' : 'Save Range'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
