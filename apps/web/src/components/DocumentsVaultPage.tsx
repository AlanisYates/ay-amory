import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  deleteDocument,
  downloadInsurancePack,
  fetchAllDocuments,
  fetchDocumentBlob,
  formatFileSize,
  triggerBlobDownload,
  updateDocument,
  type DocumentItem,
} from '../lib/documentsApi'
import { DocumentUploadModal, DocumentViewerModal } from './DocumentSection'

type WeaponLite = {
  id: number
  name: string
  brand?: string | null
  serialNumber?: string | null
  isNfa?: boolean
  nfaStatus?: 'pending' | 'approved' | null
  nfaType?: string | null
  nfaFormType?: string | null
  nfaControlNumber?: string | null
  nfaSubmittedAt?: string | null
  nfaApprovedAt?: string | null
  nfaTrustDocumentId?: number | null
  purchasePriceCents?: number | null
  fflTransferFeeCents?: number | null
}

type AccessoryLite = {
  id: number
  name: string
  brand?: string | null
  serialNumber?: string | null
  weaponId?: number | null
  isNfa?: boolean
  nfaStatus?: 'pending' | 'approved' | null
  nfaType?: string | null
  nfaFormType?: string | null
  nfaControlNumber?: string | null
  nfaSubmittedAt?: string | null
  nfaApprovedAt?: string | null
  nfaTrustDocumentId?: number | null
  purchasePriceCents?: number | null
  fflTransferFeeCents?: number | null
}

type ConfirmFn = (opts: { title: string; message: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }) => Promise<boolean>

type Tab = 'nfa' | 'permits' | 'eft' | 'insurance'

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const now = new Date()
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  return Math.round((end - start) / 86400000)
}

function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000))
}

function money(centsValue: number): string {
  return `$${(centsValue / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function shortHash(hash: string): string {
  if (!hash || hash.length < 16) return hash || '—'
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`
}

export function DocumentsVaultPage({
  weapons,
  accessories,
  onBack,
  onWeaponClick,
  confirmDialog,
}: {
  weapons: WeaponLite[]
  accessories: AccessoryLite[]
  onBack?: () => void
  onWeaponClick: (id: number) => void
  confirmDialog: ConfirmFn
}) {
  const [tab, setTab] = useState<Tab>('nfa')
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [viewerDoc, setViewerDoc] = useState<DocumentItem | null>(null)
  const [upload, setUpload] = useState<{ category: DocumentItem['category']; entityType?: DocumentItem['entityType']; entityId?: number } | null>(null)
  const [insuranceBusy, setInsuranceBusy] = useState(false)
  const [insuranceError, setInsuranceError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setDocs(await fetchAllDocuments())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load documents')
      setDocs([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const nfaWeapons = useMemo(() => weapons.filter((w) => w.isNfa), [weapons])
  const nfaAccessories = useMemo(() => accessories.filter((a) => a.isNfa), [accessories])

  const docsByEntity = useMemo(() => {
    const m = new Map<string, DocumentItem[]>()
    for (const d of docs) {
      const k = `${d.entityType}:${d.entityId}`
      const arr = m.get(k) ?? []
      arr.push(d)
      m.set(k, arr)
    }
    return m
  }, [docs])

  const findTaxStamp = (entityType: 'weapon' | 'accessory', entityId: number) =>
    (docsByEntity.get(`${entityType}:${entityId}`) ?? []).find((d) => d.category === 'tax_stamp') ?? null

  const trustDocs = useMemo(() => docs.filter((d) => d.entityType === 'user' && d.category === 'trust'), [docs])

  const permitDocs = useMemo(
    () => docs.filter((d) => d.category === 'permit' || d.category === 'transport_5320'),
    [docs],
  )

  const expiringSoon = useMemo(() => permitDocs.some((d) => {
    const days = daysUntil(d.expiresAt)
    return days != null && days <= 60
  }), [permitDocs])

  const eftDocs = useMemo(
    () => docs.filter((d) => d.entityType === 'user' && ['eft_fingerprints', 'passport_photo', 'other'].includes(d.category)),
    [docs],
  )

  const receiptDocs = useMemo(
    () => docs.filter((d) => ['receipt', 'ffl_transfer', 'warranty'].includes(d.category)),
    [docs],
  )

  const totalValueCents = useMemo(() => {
    let sum = 0
    for (const w of weapons) sum += (w.purchasePriceCents ?? 0) + (w.fflTransferFeeCents ?? 0)
    for (const a of accessories) sum += (a.purchasePriceCents ?? 0) + (a.fflTransferFeeCents ?? 0)
    return sum
  }, [weapons, accessories])

  const handleDocChanged = (updated: DocumentItem) => {
    setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))
    setViewerDoc((cur) => (cur?.id === updated.id ? updated : cur))
  }
  const handleDocDeleted = (id: number) => {
    setDocs((prev) => prev.filter((d) => d.id !== id))
    if (viewerDoc?.id === id) setViewerDoc(null)
  }

  const toggleWallet = async (doc: DocumentItem) => {
    try {
      const updated = await updateDocument(doc.id, { showInRangeWallet: !doc.showInRangeWallet })
      handleDocChanged(updated)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update')
    }
  }

  const downloadDoc = async (doc: DocumentItem) => {
    try {
      const { blob, filename } = await fetchDocumentBlob(doc.id, true)
      triggerBlobDownload(blob, filename || doc.originalFilename || `${doc.title}.bin`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed')
    }
  }

  const removeDoc = async (doc: DocumentItem) => {
    const ok = await confirmDialog({ title: 'Delete document?', message: `"${doc.title}" will be permanently removed.`, confirmLabel: 'Delete', destructive: true })
    if (!ok) return
    try {
      await deleteDocument(doc.id)
      handleDocDeleted(doc.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  const runInsurance = async () => {
    setInsuranceBusy(true)
    setInsuranceError('')
    try {
      await downloadInsurancePack()
    } catch (e) {
      setInsuranceError(e instanceof Error ? e.message : 'Failed to download insurance pack')
    } finally {
      setInsuranceBusy(false)
    }
  }

  const renderNfaRow = (kind: 'weapon' | 'accessory', item: WeaponLite | AccessoryLite) => {
    const stamp = findTaxStamp(kind, item.id)
    const pending = item.nfaStatus === 'pending'
    const wait = daysSince(item.nfaSubmittedAt)
    const trustName = item.nfaTrustDocumentId != null
      ? (trustDocs.find((d) => d.id === item.nfaTrustDocumentId)?.title ?? 'Linked trust')
      : null
    return (
      <div key={`${kind}-${item.id}`} className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{item.name}</p>
            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${pending ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}`}>
              {item.nfaFormType ? `Form ${item.nfaFormType.replace(/^form_?/i, '')} ` : ''}{pending ? 'Pending' : 'Approved'}
              {pending && wait != null ? ` · ${wait}d waiting` : ''}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 uppercase">{kind}</span>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            {item.brand ? `${item.brand} · ` : ''}{item.nfaType ? `${item.nfaType.toUpperCase()} · ` : ''}S/N {item.serialNumber || '—'}
            {item.nfaControlNumber ? ` · Control # ${item.nfaControlNumber}` : ''}
            {trustName ? ` · Trust: ${trustName}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {stamp ? (
            <button type="button" onClick={() => setViewerDoc(stamp)} className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer">Stamp PDF</button>
          ) : null}
          {kind === 'weapon' && (
            <button type="button" onClick={() => onWeaponClick(item.id)} className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">Open Item</button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          {onBack && (
            <button type="button" onClick={onBack} className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer mb-2">← Tools</button>
          )}
          <h2 className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">Documents &amp; Vault</h2>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">NFA wallet, permits, EFT vault, and insurance exports. Sensitive docs stay private and are never range-cached.</p>
        </div>
        <button type="button" onClick={() => setUpload({ category: 'other', entityType: 'user' })} className="px-3 py-2 text-sm font-semibold rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 cursor-pointer">+ Upload to Vault</button>
      </div>

      <div className="flex gap-1.5 flex-wrap">
        {([
          ['nfa', 'NFA Wallet', false],
          ['permits', 'Permits & IDs', expiringSoon],
          ['eft', 'eForms / .EFT', false],
          ['insurance', 'Insurance Pack', false],
        ] as [Tab, string, boolean][]).map(([k, label, dot]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer flex items-center gap-2 ${tab === k ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white' : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}>
            {label}
            {dot && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-label="expiring soon" />}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {loading && <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading vault…</p>}

      {!loading && tab === 'nfa' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">NFA Items</p>
            <button type="button" onClick={() => setUpload({ category: 'tax_stamp', entityType: 'user' })} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">+ Upload Stamp</button>
          </div>
          {nfaWeapons.length === 0 && nfaAccessories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-6 text-center text-sm text-neutral-500 dark:text-neutral-400">No NFA items yet. Mark a weapon or gear item as NFA to see it here.</div>
          ) : (
            <div className="space-y-2">
              {nfaWeapons.map((w) => renderNfaRow('weapon', w))}
              {nfaAccessories.map((a) => renderNfaRow('accessory', a))}
            </div>
          )}

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Trust Documents</p>
              <button type="button" onClick={() => setUpload({ category: 'trust', entityType: 'user' })} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">+ Upload Trust</button>
            </div>
            {trustDocs.length === 0 ? <p className="text-xs text-neutral-500 dark:text-neutral-400">No trust PDFs uploaded.</p> : (
              <div className="space-y-2">
                {trustDocs.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between gap-3 rounded-lg border border-neutral-100 dark:border-neutral-800 px-3 py-2.5">
                    <div className="min-w-0"><p className="text-sm text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</p><p className="text-[11px] text-neutral-500 dark:text-neutral-400">{doc.originalFilename} · {formatFileSize(doc.sizeBytes)}</p></div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => setViewerDoc(doc)} className="text-xs px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">View</button>
                      <button type="button" onClick={() => void downloadDoc(doc)} className="text-xs px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">Save</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && tab === 'permits' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Permits &amp; IDs</p>
            <button type="button" onClick={() => setUpload({ category: 'permit', entityType: 'user' })} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">+ Add Permit</button>
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Reference backups and expiration reminders. Not a legal substitute for physical/state IDs.</p>
          {permitDocs.length === 0 ? <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-6 text-center text-sm text-neutral-500 dark:text-neutral-400">No permits or 5320.20s uploaded.</div> : (
            <div className="space-y-2">
              {permitDocs.map((doc) => {
                const days = daysUntil(doc.expiresAt)
                const expired = days != null && days < 0
                const soon = days != null && days >= 0 && days <= 60
                return (
                  <div key={doc.id} className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</p>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">{doc.category === 'transport_5320' ? 'Form 5320.20' : 'Permit'}</span>
                        {days != null && (
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${expired ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300' : soon ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}`}>
                            {expired ? `Expired ${Math.abs(days)}d ago` : soon ? `Expires in ${days}d` : `Valid ${days}d`}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">{doc.originalFilename} · Expires {fmtDate(doc.expiresAt)}</p>
                      <label className="mt-2 inline-flex items-center gap-2 text-[11px] text-neutral-600 dark:text-neutral-300 cursor-pointer">
                        <input type="checkbox" checked={doc.showInRangeWallet} onChange={() => void toggleWallet(doc)} />
                        Range Day Wallet
                      </label>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => setViewerDoc(doc)} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">View</button>
                      <button type="button" onClick={() => void downloadDoc(doc)} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">Save</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {!loading && tab === 'eft' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">eForms / .EFT (Home Vault)</p>
              <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">No Range Cache. Sensitive files stay local to your vault.</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setUpload({ category: 'eft_fingerprints', entityType: 'user' })} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">+ Upload .EFT</button>
              <button type="button" onClick={() => setUpload({ category: 'passport_photo', entityType: 'user' })} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">+ Upload Passport Photo</button>
            </div>
          </div>
          {eftDocs.length === 0 ? <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 p-6 text-center text-sm text-neutral-500 dark:text-neutral-400">No .EFT or passport photo files stored.</div> : (
            <div className="space-y-2">
              {eftDocs.map((doc) => {
                const isEft = doc.category === 'eft_fingerprints' || doc.originalFilename.toLowerCase().endsWith('.eft')
                return (
                  <div key={doc.id} className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</p>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">{isEft ? 'EFT' : doc.category === 'passport_photo' ? 'Passport Photo' : 'Vault File'}</span>
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">{doc.originalFilename} · {formatFileSize(doc.sizeBytes)} · Uploaded {fmtDate(doc.createdAt)}</p>
                      {isEft && <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 font-mono">SHA-256 {shortHash(doc.sha256)}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!isEft && <button type="button" onClick={() => setViewerDoc(doc)} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">View</button>}
                      <button type="button" onClick={() => void downloadDoc(doc)} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer">{isEft ? 'Download .eft' : 'Download'}</button>
                      <button type="button" onClick={() => void removeDoc(doc)} className="text-xs px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer">Delete</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {!loading && tab === 'insurance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
              <p className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400 font-semibold">Total Recorded Value</p>
              <p className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100 mt-1">{money(totalValueCents)}</p>
            </div>
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
              <p className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400 font-semibold">Tracked Items</p>
              <p className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100 mt-1">{weapons.length} <span className="text-sm font-normal text-neutral-500">Guns</span> · {accessories.length} <span className="text-sm font-normal text-neutral-500">Gear</span></p>
            </div>
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4">
              <p className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400 font-semibold">Attached Receipts</p>
              <p className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100 mt-1">{receiptDocs.length}</p>
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5">
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">1-Click Insurance Pack</h3>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">Downloads a ZIP with <span className="font-mono text-xs">inventory-valuation.csv</span>, <span className="font-mono text-xs">receipts/</span>, <span className="font-mono text-xs">stamps/</span>, and <span className="font-mono text-xs">photos/</span> (primary item photo). Excludes .eft fingerprints, passport photos, trusts, and permits.</p>
            {insuranceError && <p className="text-sm text-red-600 dark:text-red-400 mt-3">{insuranceError}</p>}
            <button type="button" onClick={() => void runInsurance()} disabled={insuranceBusy} className="mt-4 px-4 py-2.5 text-sm font-semibold rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 disabled:opacity-50 cursor-pointer">
              {insuranceBusy ? 'Building pack…' : 'Download Insurance Pack (.zip)'}
            </button>
          </div>
        </div>
      )}

      {viewerDoc && (
        <DocumentViewerModal
          doc={viewerDoc}
          onClose={() => setViewerDoc(null)}
          onChanged={handleDocChanged}
          onDeleted={handleDocDeleted}
          canEdit={true}
          confirmDelete={confirmDialog}
        />
      )}

      {upload && (
        <DocumentUploadModal
          entityType={upload.entityType ?? 'user'}
          entityId={upload.entityId}
          defaultCategory={upload.category}
          onClose={() => setUpload(null)}
          onUploaded={(doc) => { setDocs((prev) => [doc, ...prev]); setUpload(null) }}
        />
      )}
    </div>
  )
}
