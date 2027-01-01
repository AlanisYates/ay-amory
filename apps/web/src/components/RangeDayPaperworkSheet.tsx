import { useEffect, useMemo, useState } from 'react'
import {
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
      <div key={doc.id} className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--well)] px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium text-[var(--fg)] truncate">{doc.title}</p>
            <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--card)] border border-[var(--border)] text-[var(--muted)]">{documentCategoryLabel(doc.category)}</span>
            {doc.expiresAt && (
              <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full ${expired ? 'bg-[var(--danger-soft)] text-[var(--danger)]' : soon ? 'bg-[var(--warn-soft)] text-[var(--warn)]' : 'bg-[var(--card)] text-[var(--muted)]'}`}>
                {expired ? `Expired ${fmtDate(doc.expiresAt)}` : `Expires ${fmtDate(doc.expiresAt)}`}
              </span>
            )}
            {cacheable && (
              <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full ${cached ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--card)] text-[var(--subtle)]'}`}>
                {cached ? 'Cached offline' : 'Not cached'}
              </span>
            )}
          </div>
          <p className="font-mono text-[11px] text-[var(--muted)] mt-0.5 truncate">
            {meta ? `${meta} · ` : ''}{doc.originalFilename} · {formatFileSize(doc.sizeBytes)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setViewerDoc(doc)}
          className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--bg)] text-[var(--fg)] cursor-pointer shrink-0 transition-colors"
        >
          {doc.mimeType === 'application/pdf' || doc.originalFilename.toLowerCase().endsWith('.pdf') ? 'Open PDF' : 'View'}
        </button>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 anim-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="bg-[var(--card)] text-[var(--fg)] rounded-t-2xl sm:rounded-2xl border-t sm:border border-[var(--border)] shadow-2xl w-full sm:max-w-3xl max-h-[88dvh] overflow-hidden flex flex-col anim-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-[var(--fg)]">Range Day Paperwork</h3>
              <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full ${allCached ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--warn-soft)] text-[var(--warn)]'}`}>
                {allCached ? 'Offline Ready' : cacheableDocs.length > 0 ? `Offline ${cachedCount}/${cacheableDocs.length}` : 'No cacheable docs'}
              </span>
            </div>
            <p className="text-xs text-[var(--muted)] mt-1">Quick-show stamps, trust PDFs, and permits without leaving the range day.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {cacheableDocs.length > 0 && !allCached && (
              <button type="button" onClick={() => void onCacheNow()} disabled={caching} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--border)] bg-[var(--well)] text-[var(--fg)] hover:opacity-85 disabled:opacity-50 cursor-pointer">
                {caching ? 'Caching…' : 'Cache Offline'}
              </button>
            )}
            <button type="button" onClick={onClose} className="px-2.5 py-1.5 text-xs rounded-lg hover:bg-[var(--well)] text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer">Close</button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
          {activeRange && activeRange.hasMembership && (
            <section>
              <div className="flex items-center justify-between gap-2 mb-3">
                <p className="recon-micro">Range Membership Pass</p>
                <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                  Offline Ready
                </span>
              </div>
              <div className="rounded-xl border border-[var(--accent)]/35 bg-[var(--well)] p-4 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold text-[var(--fg)]">{activeRange.name}</p>
                      {activeRange.membershipTier && (
                        <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--card)] border border-[var(--border)] text-[var(--muted)]">
                          {activeRange.membershipTier}
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[11px] text-[var(--muted)] mt-0.5">
                      {activeRange.memberId ? `ID: ${activeRange.memberId}` : 'Membership pass'}
                      {activeRange.renewalDate ? ` · Renews ${formatShortUtcDate(activeRange.renewalDate)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setScanOpen(true)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--fg)] text-[var(--bg)] hover:opacity-90 cursor-pointer shrink-0"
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
              <p className="recon-micro">Packed NFA Items</p>
              <span className="font-mono text-[11px] text-[var(--subtle)] tabular-nums">{nfaItems.length}</span>
            </div>
            {nfaItems.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No packed NFA items.</p>
            ) : (
              <div className="space-y-3">
                {nfaItems.map((item) => (
                  <div key={`${item.kind}-${item.id}`} className="rounded-xl border border-[var(--border)] bg-[var(--well)] p-4">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-[var(--fg)]">{item.name}</p>
                          <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--card)] border border-[var(--border)] text-[var(--muted)]">
                            {nfaTypeLabel(item.nfaType)} · {nfaFormLabel(item.nfaFormType)}
                          </span>
                          <span className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full ${item.nfaStatus === 'approved' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--card)] text-[var(--muted)]'}`}>
                            {nfaStatusLabel(item.nfaStatus)}
                          </span>
                        </div>
                        {item.subtitle && <p className="text-[11px] text-[var(--muted)] mt-0.5">{item.subtitle}</p>}
                      </div>
                      {item.stampDoc && (
                        <button type="button" onClick={() => setViewerDoc(item.stampDoc)} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--fg)] text-[var(--bg)] hover:opacity-90 cursor-pointer shrink-0">
                          Open Stamp PDF
                        </button>
                      )}
                    </div>
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-xs">
                      <div><p className="recon-micro">Serial #</p><p className="text-[var(--fg)] font-mono mt-0.5">{item.serialNumber || '—'}</p></div>
                      <div><p className="recon-micro">Control #</p><p className="text-[var(--fg)] font-mono mt-0.5 break-all">{item.nfaControlNumber || '—'}</p></div>
                      <div><p className="recon-micro">Registered to</p><p className="text-[var(--fg)] mt-0.5">{item.nfaTrustName || (item.nfaRegistrationType === 'individual' ? 'Individual' : item.nfaRegistrationType === 'trust' ? 'Trust' : '—')}</p></div>
                      <div><p className="recon-micro">Approval date</p><p className="text-[var(--fg)] font-mono mt-0.5">{fmtDate(item.nfaApprovedAt)}</p></div>
                    </div>
                    {!item.stampDoc && (
                      <p className="mt-3 text-[11px] text-[var(--warn)]">No linked tax stamp PDF found for this item.</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-2 mb-3">
              <p className="recon-micro">Trusts &amp; Range Wallet Docs</p>
              <span className="font-mono text-[11px] text-[var(--subtle)] tabular-nums">{trustDocs.length + walletDocs.length}</span>
            </div>
            {trustDocs.length === 0 && walletDocs.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No trust PDFs or range-wallet docs for this range day.</p>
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
