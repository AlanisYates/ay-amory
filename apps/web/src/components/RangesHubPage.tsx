import { useMemo, useState } from 'react'
import {
  billingCycleLabel,
  daysUntilDate,
  effectiveBarcodeValue,
  formatShortUtcDate,
  rangeEnvironmentLabel,
  rangeRuleLabel,
  rangeRuleTone,
  type SavedRange,
} from '../lib/rangesApi'
import { RangeFormModal } from './RangeFormModal'
import { RangePassScanSheet } from './RangePassScanSheet'

function ruleChipClass(tag: string): string {
  const tone = rangeRuleTone(tag)
  if (tone === 'warn') return 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
  if (tone === 'good') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300'
  return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
}

export function RangesHubPage({
  ranges,
  loading,
  onReload,
  onBack,
  onStartRangeDayAt,
}: {
  ranges: SavedRange[]
  loading: boolean
  onReload: () => Promise<void> | void
  onBack?: () => void
  onStartRangeDayAt?: (range: SavedRange) => void
}) {
  const [scanRange, setScanRange] = useState<SavedRange | null>(null)
  const [editRange, setEditRange] = useState<SavedRange | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'memberships'>('all')

  const filtered = useMemo(() => {
    if (filter === 'memberships') return ranges.filter((r) => r.hasMembership)
    return ranges
  }, [ranges, filter])

  const membershipCount = useMemo(() => ranges.filter((r) => r.hasMembership).length, [ranges])

  const alerts = useMemo(() => {
    const out: { range: SavedRange; kind: 'renewal' | 'waiver'; days: number; date: string }[] = []
    for (const r of ranges) {
      if (!r.hasMembership) continue
      if (r.renewalDate && r.billingCycle !== 'lifetime') {
        const d = daysUntilDate(r.renewalDate)
        if (d != null && d <= 30) out.push({ range: r, kind: 'renewal', days: d, date: r.renewalDate })
      }
      if (r.waiverExpiresAt) {
        const d = daysUntilDate(r.waiverExpiresAt)
        if (d != null && d <= 30) out.push({ range: r, kind: 'waiver', days: d, date: r.waiverExpiresAt })
      }
    }
    return out.sort((a, b) => a.days - b.days)
  }, [ranges])

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 mb-1.5 inline-flex items-center gap-1 cursor-pointer"
            >
              ← Back to Tools
            </button>
          )}
          <h2 className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
            Saved Ranges &amp; Passes
          </h2>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Quick-scan membership barcodes, range ammo rules, booking links, and renewal reminders.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditRange(null)
            setFormOpen(true)
          }}
          className="px-4 py-2 text-xs font-semibold rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 cursor-pointer shrink-0"
        >
          + Add Range
        </button>
      </div>

      {/* Upcoming renewal / waiver alert strip */}
      {alerts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            Upcoming Renewals &amp; Waivers
          </p>
          <div className="space-y-1">
            {alerts.map((a) => (
              <div key={`${a.range.id}-${a.kind}`} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-neutral-800 dark:text-neutral-200">
                  <strong className="font-semibold">{a.range.name}</strong> —{' '}
                  {a.kind === 'renewal' ? 'Membership renewal' : 'Annual waiver / qual'}
                </span>
                <span
                  className={`font-semibold shrink-0 ${
                    a.days < 0 ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {a.days < 0
                    ? `Expired ${formatShortUtcDate(a.date)}`
                    : a.days === 0
                      ? 'Due today'
                      : `In ${a.days}d (${formatShortUtcDate(a.date)})`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter pills */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
            filter === 'all'
              ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
              : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
          }`}
        >
          All Ranges ({ranges.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('memberships')}
          className={`px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
            filter === 'memberships'
              ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
              : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
          }`}
        >
          Membership Passes ({membershipCount})
        </button>
      </div>

      {/* Compact list rows */}
      {loading && ranges.length === 0 ? (
        <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Loading saved ranges…
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-8 text-center space-y-3">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            {filter === 'memberships' ? 'No membership passes saved yet' : 'No saved ranges yet'}
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
            Add your home range, ammo rules (like No Steel Case or No Green Tip), and digital membership barcode for 1-tap check-in at the counter.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditRange(null)
              setFormOpen(true)
            }}
            className="px-4 py-2 text-xs font-semibold rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 cursor-pointer"
          >
            + Add Your First Range
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => {
            const expanded = expandedId === r.id
            const canScan = r.hasMembership && Boolean(effectiveBarcodeValue(r) || r.cardPhotoDocumentId)
            const renewalDays = r.hasMembership && r.billingCycle !== 'lifetime' ? daysUntilDate(r.renewalDate) : null
            const waiverDays = r.hasMembership ? daysUntilDate(r.waiverExpiresAt) : null

            return (
              <div
                key={r.id}
                className={`rounded-2xl border bg-white dark:bg-neutral-900 transition overflow-hidden ${
                  r.isHome
                    ? 'border-amber-300 dark:border-amber-700/70 shadow-sm'
                    : 'border-neutral-200 dark:border-neutral-800'
                }`}
              >
                <div className="p-4 flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : r.id)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {r.name}
                      </h3>
                      {r.isHome && (
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                          ★ Home
                        </span>
                      )}
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                        {rangeEnvironmentLabel(r.environment)}
                      </span>
                      {r.hasMembership && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                          {r.membershipTier ? `${r.membershipTier} Member` : 'Member'}
                          {r.memberId ? ` · ${r.memberId}` : ''}
                        </span>
                      )}
                      {renewalDays != null && renewalDays <= 30 && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            renewalDays < 0
                              ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                          }`}
                        >
                          {renewalDays < 0 ? 'Membership Expired' : `Renews in ${renewalDays}d`}
                        </span>
                      )}
                      {waiverDays != null && waiverDays <= 30 && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            waiverDays < 0
                              ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                          }`}
                        >
                          {waiverDays < 0 ? 'Waiver Expired' : `Waiver ${waiverDays}d`}
                        </span>
                      )}
                    </div>

                    {(r.address || r.hours) && (
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 truncate">
                        {[r.address, r.hours].filter(Boolean).join(' · ')}
                      </p>
                    )}

                    {r.ruleTags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {r.ruleTags.map((tag) => (
                          <span
                            key={tag}
                            className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${ruleChipClass(tag)}`}
                          >
                            {rangeRuleLabel(tag)}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>

                  {/* Primary Row Actions */}
                  <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                    {r.bookingUrl && (
                      <a
                        href={r.bookingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-2 text-xs font-medium rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
                      >
                        Book Lane ↗
                      </a>
                    )}
                    {canScan && (
                      <button
                        type="button"
                        onClick={() => setScanRange(r)}
                        className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 cursor-pointer"
                      >
                        Scan Pass
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditRange(r)
                        setFormOpen(true)
                      }}
                      className="px-2.5 py-2 text-xs font-medium rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                </div>

                {/* Expandable details */}
                {expanded && (
                  <div className="px-4 pb-4 pt-3 border-t border-neutral-100 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-950/40 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    {r.phone && (
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Phone</p>
                        <a href={`tel:${r.phone}`} className="text-neutral-800 dark:text-neutral-200 hover:underline mt-0.5 block">
                          {r.phone}
                        </a>
                      </div>
                    )}
                    {r.caliberLimits && (
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Caliber / Shotgun Limits</p>
                        <p className="text-neutral-800 dark:text-neutral-200 mt-0.5">{r.caliberLimits}</p>
                      </div>
                    )}
                    {r.hasMembership && (
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Billing &amp; Renewal</p>
                        <p className="text-neutral-800 dark:text-neutral-200 mt-0.5">
                          {billingCycleLabel(r.billingCycle)}
                          {r.membershipCostCents != null ? ` · $${(r.membershipCostCents / 100).toFixed(2)}` : ''}
                          {r.autoRenew ? ' · Auto-renew' : ''}
                          {r.renewalDate ? ` · ${formatShortUtcDate(r.renewalDate)}` : ''}
                        </p>
                      </div>
                    )}
                    {r.perks && (
                      <div className="sm:col-span-2">
                        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Perks &amp; Guest Passes</p>
                        <p className="text-neutral-800 dark:text-neutral-200 mt-0.5">{r.perks}</p>
                      </div>
                    )}
                    {r.notes && (
                      <div className="sm:col-span-3">
                        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Notes</p>
                        <p className="text-neutral-700 dark:text-neutral-300 mt-0.5 whitespace-pre-wrap">{r.notes}</p>
                      </div>
                    )}
                    {onStartRangeDayAt && (
                      <div className="sm:col-span-3 pt-1">
                        <button
                          type="button"
                          onClick={() => onStartRangeDayAt(r)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                        >
                          Stage Range Day at {r.name} →
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <RangePassScanSheet
        range={scanRange}
        onClose={() => setScanRange(null)}
        onEdit={(r) => {
          setEditRange(r)
          setFormOpen(true)
        }}
      />

      <RangeFormModal
        open={formOpen}
        initialRange={editRange}
        onClose={() => setFormOpen(false)}
        onSaved={() => void onReload()}
        onDeleted={() => void onReload()}
      />
    </div>
  )
}
