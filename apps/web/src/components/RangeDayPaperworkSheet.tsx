import { useEffect, useMemo, useState } from 'react'
import {
  documentCategoryBadgeClass,
  documentCategoryLabel,
  formatFileSize,
  type DocumentItem,
} from '../lib/documentsApi'
import { isCacheableForRange } from '../lib/documentOfflineCache'
import { effectiveBarcodeValue, formatShortUtcDate, type SavedRange } from '../lib/rangesApi'
import { DocumentViewerModal } from './DocumentSection'
import { BarcodeVector, RangePassScanSheet } from './RangePassScanSheet'

export type RangeDocNfaItem = {
  id: number
  kind: 'weapon' | 'accessory'
  name: string
  subtitle?: string
  nfaType: string | null
  nfaFormType: string | null
  nfaStatus: string | null
  serialNumber: string | null
  nfaControlNumber: string | null
  nfaRegistrationType: string | null
  nfaTrustName: string | null
  nfaApprovedAt: string | null
  stampDoc: DocumentItem | null
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function nfaTypeLabel(v: string | null | undefined): string {
  const map: Record<string, string> = { sbr: 'SBR', suppressor: 'Suppressor', sbs: 'SBS', aow: 'AOW', dd: 'DD', mg: 'MG' }
  return v ? (map[v] ?? v.toUpperCase()) : 'NFA'
}

function nfaFormLabel(v: string | null | undefined): string {
  const map: Record<string, string> = { form_1: 'Form 1', form_4: 'Form 4', form_5: 'Form 5' }
  return v ? (map[v] ?? v.replace('_', ' ')) : '—'
}

function nfaStatusLabel(v: string | null | undefined): string {
  if (v === 'approved') return 'Approved'
  if (v === 'pending') return 'Pending'
  return '—'
}

function isExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false
  const t = new Date(expiresAt).getTime()
  return Number.isFinite(t) && t < Date.now()
}

function isExpiringSoon(expiresAt: string | null | undefined, days = 30): boolean {
  if (!expiresAt) return false
  const t = new Date(expiresAt).getTime()
  if (!Number.isFinite(t)) return false
  const now = Date.now()
  return t >= now && t <= now + days * 24 * 60 * 60 * 1000
}

export function RangeDayPaperworkSheet({
  open,
  onClose,
  activeRange,
  nfaItems,
  trustDocs,
  walletDocs,
  cachedDocIds,
  onCacheNow,
  caching,
}: {
  open: boolean
  onClose: () => void
  activeRange?: SavedRange | null
  nfaItems: RangeDocNfaItem[]
  trustDocs: DocumentItem[]
  walletDocs: DocumentItem[]
  cachedDocIds: Set<number>
  onCacheNow: () => Promise<void> | void
  caching: boolean
}) {
  const [viewerDoc, setViewerDoc] = useState<DocumentItem | null>(null)
  const [scanOpen, setScanOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const allDocs = useMemo(() => {
    const map = new Map<number, DocumentItem>()
    for (const item of nfaItems) if (item.stampDoc) map.set(item.stampDoc.id, item.stampDoc)
    for (const d of trustDocs) map.set(d.id, d)
    for (const d of walletDocs) map.set(d.id, d)
    return Array.from(map.values())
  }, [nfaItems, trustDocs, walletDocs])

  const cacheableDocs = useMemo(() => allDocs.filter(isCacheableForRange), [allDocs])
  const allCached = cacheableDocs.length > 0 && cacheableDocs.every((d) => cachedDocIds.has(d.id))
  const cachedCount = cacheableDocs.filter((d) => cachedDocIds.has(d.id)).length

  if (!open) return null

  const renderDocRow = (doc: DocumentItem, meta?: string) => {
    const cached = cachedDocIds.has(doc.id)
    const cacheable = isCacheableForRange(doc)
    const expired = isExpired(doc.expiresAt)
    const soon = !expired && isExpiringSoon(doc.expiresAt)
    return (
      <div key={doc.id} className="flex items-center gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</p>
            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${documentCategoryBadgeClass(doc.category)}`}>{documentCategoryLabel(doc.category)}</span>
            {doc.expiresAt && (
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${expired ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300' : soon ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'}`}>
                {expired ? `Expired ${fmtDate(doc.expiresAt)}` : `Expires ${fmtDate(doc.expiresAt)}`}
              </span>
            )}
            {cacheable && (
              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${cached ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400'}`}>
                {cached ? 'Cached offline' : 'Not cached'}
              </span>
            )}
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
            {meta ? `${meta} · ` : ''}{doc.originalFilename} · {formatFileSize(doc.sizeBytes)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setViewerDoc(doc)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer shrink-0"
        >
          {doc.mimeType === 'application/pdf' || doc.originalFilename.toLowerCase().endsWith('.pdf') ? 'Open PDF' : 'View'}
        </button>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 anim-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 shadow-2xl w-full sm:max-w-3xl max-h-[88dvh] overflow-hidden flex flex-col anim-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Range Day Paperwork</h3>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${allCached ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'}`}>
                {allCached ? 'Offline Ready' : cacheableDocs.length > 0 ? `Offline ${cachedCount}/${cacheableDocs.length}` : 'No cacheable docs'}
              </span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Quick-show stamps, trust PDFs, and permits without leaving the range day.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {cacheableDocs.length > 0 && !allCached && (
              <button type="button" onClick={() => void onCacheNow()} disabled={caching} className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer">
                {caching ? 'Caching…' : 'Cache Offline'}
              </button>
            )}
            <button type="button" onClick={onClose} className="px-2.5 py-1.5 text-xs rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 dark:text-neutral-400 cursor-pointer">Close</button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
          {activeRange && activeRange.hasMembership && (
            <section>
              <div className="flex items-center justify-between gap-2 mb-3">
                <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                  Range Membership Pass
                </p>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                  Offline Ready
                </span>
              </div>
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/15 p-4 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{activeRange.name}</p>
                      {activeRange.membershipTier && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                          {activeRange.membershipTier}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                      {activeRange.memberId ? `ID: ${activeRange.memberId}` : 'Membership pass'}
                      {activeRange.renewalDate ? ` · Renews ${formatShortUtcDate(activeRange.renewalDate)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setScanOpen(true)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 cursor-pointer shrink-0"
                  >
                    Scan Boost Fullscreen
                  </button>
                </div>
                {effectiveBarcodeValue(activeRange) && (
                  <BarcodeVector
                    value={effectiveBarcodeValue(activeRange)}
                    format={activeRange.barcodeFormat}
                    compact
                  />
                )}
              </div>
            </section>
          )}

          <section>
            <div className="flex items-center justify-between gap-2 mb-3">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Packed NFA Items</p>
              <span className="text-[11px] text-neutral-400 dark:text-neutral-500">{nfaItems.length}</span>
            </div>
            {nfaItems.length === 0 ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">No packed NFA items.</p>
            ) : (
              <div className="space-y-3">
                {nfaItems.map((item) => (
                  <div key={`${item.kind}-${item.id}`} className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/10 p-4">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{item.name}</p>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                            {nfaTypeLabel(item.nfaType)} · {nfaFormLabel(item.nfaFormType)}
                          </span>
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${item.nfaStatus === 'approved' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'}`}>
                            {nfaStatusLabel(item.nfaStatus)}
                          </span>
                        </div>
                        {item.subtitle && <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">{item.subtitle}</p>}
                      </div>
                      {item.stampDoc && (
                        <button type="button" onClick={() => setViewerDoc(item.stampDoc)} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 cursor-pointer shrink-0">
                          Open Stamp PDF
                        </button>
                      )}
                    </div>
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-xs">
                      <div><p className="text-neutral-400 dark:text-neutral-500">Serial #</p><p className="text-neutral-800 dark:text-neutral-100 font-mono mt-0.5">{item.serialNumber || '—'}</p></div>
                      <div><p className="text-neutral-400 dark:text-neutral-500">Control #</p><p className="text-neutral-800 dark:text-neutral-100 font-mono mt-0.5 break-all">{item.nfaControlNumber || '—'}</p></div>
                      <div><p className="text-neutral-400 dark:text-neutral-500">Registered to</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5">{item.nfaTrustName || (item.nfaRegistrationType === 'individual' ? 'Individual' : item.nfaRegistrationType === 'trust' ? 'Trust' : '—')}</p></div>
                      <div><p className="text-neutral-400 dark:text-neutral-500">Approval date</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5">{fmtDate(item.nfaApprovedAt)}</p></div>
                    </div>
                    {!item.stampDoc && (
                      <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-400">No linked tax stamp PDF found for this item.</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-2 mb-3">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Trusts &amp; Range Wallet Docs</p>
              <span className="text-[11px] text-neutral-400 dark:text-neutral-500">{trustDocs.length + walletDocs.length}</span>
            </div>
            {trustDocs.length === 0 && walletDocs.length === 0 ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">No trust PDFs or range-wallet docs for this range day.</p>
            ) : (
              <div className="space-y-2">
                {trustDocs.map((doc) => renderDocRow(doc, 'Linked trust'))}
                {walletDocs.map((doc) => renderDocRow(doc, 'Range wallet'))}
              </div>
            )}
          </section>
        </div>
      </div>

      {viewerDoc && (
        <DocumentViewerModal
          doc={viewerDoc}
          onClose={() => setViewerDoc(null)}
          canEdit={false}
        />
      )}
      <RangePassScanSheet
        range={scanOpen ? (activeRange ?? null) : null}
        onClose={() => setScanOpen(false)}
      />
    </div>
  )
}
