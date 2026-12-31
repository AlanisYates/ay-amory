import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DOCUMENT_CATEGORIES,
  deleteDocument,
  documentCategoryBadgeClass,
  documentCategoryLabel,
  downloadDocumentsZip,
  fetchDocumentBlob,
  fetchEntityDocuments,
  formatFileSize,
  triggerBlobDownload,
  updateDocument,
  uploadDocument,
  type DocumentCategory,
  type DocumentEntityType,
  type DocumentItem,
} from '../lib/documentsApi'
import { evictCachedDocument, getCachedDocumentBlob } from '../lib/documentOfflineCache'

type LinkedDoc = { doc: DocumentItem; badge: string; subtitle?: string }

type ConfirmFn = (opts: { title: string; message: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }) => Promise<boolean>

const ITEM_DOCUMENT_CATEGORIES: DocumentCategory[] = [
  'tax_stamp',
  'receipt',
  'ffl_transfer',
  'transport_5320',
  'warranty',
  'manual',
  'other',
]

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function toDateInput(iso: string | null | undefined): string {
  if (!iso) return ''
  if (/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.slice(0, 10)
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, '').trim() || name
}

export function DocumentViewerModal({
  doc,
  onClose,
  onChanged,
  onDeleted,
  canEdit = true,
  confirmDelete,
}: {
  doc: DocumentItem
  onClose: () => void
  onChanged?: (doc: DocumentItem) => void
  onDeleted?: (id: number) => void
  canEdit?: boolean
  confirmDelete?: ConfirmFn
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [contentType, setContentType] = useState(doc.mimeType)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(doc.title)
  const [category, setCategory] = useState<DocumentCategory>(doc.category)
  const [documentDate, setDocumentDate] = useState(toDateInput(doc.documentDate))
  const [expiresAt, setExpiresAt] = useState(toDateInput(doc.expiresAt))
  const [notes, setNotes] = useState(doc.notes ?? '')
  const urlRef = useRef<string | null>(null)

  useEffect(() => {
    setTitle(doc.title)
    setCategory(doc.category)
    setDocumentDate(toDateInput(doc.documentDate))
    setExpiresAt(toDateInput(doc.expiresAt))
    setNotes(doc.notes ?? '')
  }, [doc])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    ;(async () => {
      try {
        const { blob, contentType: ct } = await fetchDocumentBlob(doc.id)
        if (cancelled) return
        const url = URL.createObjectURL(blob)
        urlRef.current = url
        setBlobUrl(url)
        setContentType(ct || blob.type || doc.mimeType)
        setLoading(false)
      } catch (e: unknown) {
        if (cancelled) return
        // Offline / network fallback: try the local cache.
        try {
          const cached = await getCachedDocumentBlob(doc.id)
          if (cancelled) return
          if (cached) {
            const url = URL.createObjectURL(cached.blob)
            urlRef.current = url
            setBlobUrl(url)
            setContentType(cached.contentType || cached.blob.type || doc.mimeType)
            setLoading(false)
            return
          }
        } catch {
          // ignore cache read failure
        }
        if (cancelled) return
        setError(e instanceof Error ? e.message : 'Failed to load document')
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current)
        urlRef.current = null
      }
    }
  }, [doc.id, doc.mimeType])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const isPdf = contentType === 'application/pdf' || doc.mimeType === 'application/pdf' || doc.originalFilename.toLowerCase().endsWith('.pdf')
  const isImage = contentType.startsWith('image/') || doc.mimeType.startsWith('image/')

  const handleDownload = async () => {
    try {
      if (blobUrl) {
        const res = await fetch(blobUrl)
        const blob = await res.blob()
        triggerBlobDownload(blob, doc.originalFilename || `${doc.title}.bin`)
        return
      }
      const { blob } = await fetchDocumentBlob(doc.id, true)
      triggerBlobDownload(blob, doc.originalFilename || `${doc.title}.bin`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed')
    }
  }

  const handleOpenNewTab = () => {
    if (blobUrl) window.open(blobUrl, '_blank', 'noopener,noreferrer')
  }

  const handleSave = async () => {
    setBusy(true)
    setError('')
    try {
      const updated = await updateDocument(doc.id, {
        title: title.trim() || doc.title,
        category,
        documentDate: documentDate || null,
        expiresAt: expiresAt || null,
        notes: notes.trim() || null,
      })
      onChanged?.(updated)
      setEditing(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    const ok = confirmDelete
      ? await confirmDelete({ title: 'Delete document?', message: `"${doc.title}" will be permanently removed.`, confirmLabel: 'Delete', destructive: true })
      : window.confirm(`Delete "${doc.title}"?`)
    if (!ok) return
    setBusy(true)
    setError('')
    try {
      await deleteDocument(doc.id)
      void evictCachedDocument(doc.id)
      onDeleted?.(doc.id)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete')
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[75] bg-black/70 flex items-center justify-center p-4 anim-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="w-full max-w-5xl max-h-[88dvh] bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-700 shadow-2xl overflow-hidden flex flex-col anim-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</h3>
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${documentCategoryBadgeClass(doc.category)}`}>{documentCategoryLabel(doc.category)}</span>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
              {doc.originalFilename} · {formatFileSize(doc.sizeBytes)}
              {doc.documentDate ? ` · Doc ${fmtDate(doc.documentDate)}` : ''}
              {doc.expiresAt ? ` · Expires ${fmtDate(doc.expiresAt)}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={handleOpenNewTab} disabled={!blobUrl} className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 disabled:opacity-50 cursor-pointer">Open</button>
            <button type="button" onClick={handleDownload} className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer">Download</button>
            <button type="button" onClick={onClose} className="px-2.5 py-1.5 text-xs rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 dark:text-neutral-400 cursor-pointer">Close</button>
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="min-h-[300px] bg-neutral-100 dark:bg-neutral-950 flex items-center justify-center overflow-auto">
            {loading && <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading document…</p>}
            {!loading && error && <p className="text-sm text-red-600 dark:text-red-400 px-4 text-center">{error}</p>}
            {!loading && !error && blobUrl && isPdf && (
              <iframe title={doc.title} src={blobUrl} className="w-full h-full min-h-[60vh] bg-white" />
            )}
            {!loading && !error && blobUrl && !isPdf && isImage && (
              <img src={blobUrl} alt={doc.title} className="max-w-full max-h-[70vh] object-contain" />
            )}
            {!loading && !error && blobUrl && !isPdf && !isImage && (
              <div className="p-8 text-center">
                <p className="text-sm text-neutral-700 dark:text-neutral-200 font-medium">Preview not available</p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">{doc.originalFilename}</p>
                <button type="button" onClick={handleDownload} className="mt-4 px-3 py-2 text-xs font-medium rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 cursor-pointer">Download file</button>
              </div>
            )}
          </div>

          <div className="border-t lg:border-t-0 lg:border-l border-neutral-200 dark:border-neutral-800 p-4 overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Details</p>
              {canEdit && !editing && (
                <button type="button" onClick={() => setEditing(true)} className="text-xs text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer underline">Edit</button>
              )}
            </div>

            {!editing ? (
              <div className="space-y-3 text-xs">
                <div><p className="text-neutral-400 dark:text-neutral-500">Title</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5 break-words">{doc.title}</p></div>
                <div><p className="text-neutral-400 dark:text-neutral-500">Category</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5">{documentCategoryLabel(doc.category)}</p></div>
                <div><p className="text-neutral-400 dark:text-neutral-500">Document date</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5">{fmtDate(doc.documentDate)}</p></div>
                <div><p className="text-neutral-400 dark:text-neutral-500">Expires</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5">{fmtDate(doc.expiresAt)}</p></div>
                <div><p className="text-neutral-400 dark:text-neutral-500">Notes</p><p className="text-neutral-800 dark:text-neutral-100 mt-0.5 whitespace-pre-wrap break-words">{doc.notes || '—'}</p></div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Title</label>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Category</label>
                  <select value={category} onChange={(e) => setCategory(e.target.value as DocumentCategory)} className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900">
                    {DOCUMENT_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Document date</label>
                  <input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Expires</label>
                  <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-300 mb-1">Notes</label>
                  <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="w-full px-2.5 py-2 text-xs rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 resize-y" />
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={busy} onClick={handleSave} className="px-3 py-1.5 text-xs font-medium rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 disabled:opacity-50 cursor-pointer">{busy ? 'Saving…' : 'Save'}</button>
                  <button type="button" disabled={busy} onClick={() => { setEditing(false); setTitle(doc.title); setCategory(doc.category); setDocumentDate(toDateInput(doc.documentDate)); setExpiresAt(toDateInput(doc.expiresAt)); setNotes(doc.notes ?? '') }} className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 cursor-pointer">Cancel</button>
                </div>
              </div>
            )}

            {error && <p className="text-xs text-red-600 dark:text-red-400 mt-3">{error}</p>}

            {canEdit && (
              <div className="mt-6 pt-4 border-t border-neutral-200 dark:border-neutral-800">
                <button type="button" disabled={busy} onClick={handleDelete} className="text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 cursor-pointer">Delete document</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function DocumentUploadModal({
  entityType,
  entityId,
  defaultCategory,
  onClose,
  onUploaded,
}: {
  entityType: DocumentEntityType
  entityId?: number
  defaultCategory?: DocumentCategory
  onClose: () => void
  onUploaded: (doc: DocumentItem) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [category, setCategory] = useState<DocumentCategory>(defaultCategory ?? 'other')
  const [title, setTitle] = useState('')
  const [documentDate, setDocumentDate] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [notes, setNotes] = useState('')
  const [showInRangeWallet, setShowInRangeWallet] = useState<boolean>(
    defaultCategory === 'trust' || defaultCategory === 'transport_5320',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  useEffect(() => {
    if (category === 'permit') setShowInRangeWallet(false)
    if (category === 'trust' || category === 'transport_5320') setShowInRangeWallet(true)
  }, [category])

  const onPick = (f: File | null) => {
    setFile(f)
    if (f && !title) setTitle(fileStem(f.name))
  }

  const isUserEft = entityType === 'user' && category === 'eft_fingerprints'
  const showRangeWalletToggle =
    entityType === 'user' && (category === 'permit' || category === 'transport_5320' || category === 'trust')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) { setError('Choose a file to upload.'); return }
    if (file.size > 25 * 1024 * 1024) { setError('Max file size is 25 MB.'); return }
    setBusy(true)
    setError('')
    try {
      const doc = await uploadDocument({
        entityType,
        entityId,
        category,
        title: title.trim() || undefined,
        file, // original file, untouched
        documentDate: documentDate || undefined,
        expiresAt: expiresAt || undefined,
        showInRangeWallet: showRangeWalletToggle ? showInRangeWallet : undefined,
        notes: notes.trim() || undefined,
      })
      onUploaded(doc)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[75] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 anim-backdrop" onClick={() => { if (!busy) onClose() }} role="dialog" aria-modal="true">
      <div className="bg-white dark:bg-neutral-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-neutral-200 dark:border-neutral-700 shadow-xl max-w-lg w-full max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="p-5">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Add document</h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">PDF or image, up to 25 MB. Stored uncompressed.</p>
            </div>
            <button type="button" onClick={() => { if (!busy) onClose() }} className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 text-xl leading-none cursor-pointer" aria-label="Close">×</button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">File <span className="text-red-500">*</span></label>
              <input
                ref={inputRef}
                type="file"
                accept={isUserEft ? '.eft,application/octet-stream' : '.pdf,image/jpeg,image/png,image/webp,application/pdf'}
                onChange={(e) => onPick(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-neutral-700 dark:text-neutral-200 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-neutral-900 file:text-white dark:file:bg-white dark:file:text-neutral-900 file:cursor-pointer"
              />
              {file && <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">{file.name} · {formatFileSize(file.size)}</p>}
              {isUserEft && <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">.eft files are stored byte-for-byte untouched and are never cached for Range Days.</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">Category</label>
              <div className="flex flex-wrap gap-1.5">
                {(entityType === 'user'
                  ? DOCUMENT_CATEGORIES
                  : DOCUMENT_CATEGORIES.filter((c) => ITEM_DOCUMENT_CATEGORIES.includes(c.value))
                ).map((c) => {
                  const active = c.value === category
                  return (
                    <button key={c.value} type="button" onClick={() => setCategory(c.value)} className={`px-2.5 py-1.5 text-[11px] rounded-full border cursor-pointer transition-colors ${active ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white' : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}>
                      {c.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Title</label>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={file ? fileStem(file.name) : 'Document title'} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Document date</label>
                <input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Expires {category === 'transport_5320' || category === 'permit' ? <span className="text-amber-600 dark:text-amber-400">(recommended)</span> : <span className="text-neutral-400">(optional)</span>}</label>
                <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900" />
              </div>
            </div>

            {showRangeWalletToggle && (
              <label className="flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-200 cursor-pointer">
                <input type="checkbox" checked={showInRangeWallet} onChange={(e) => setShowInRangeWallet(e.target.checked)} className="mt-0.5" />
                <span>
                  Include in Range Day Wallet
                  <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">Reference copy only. Sensitive EFT/passport items are never cached.</span>
                </span>
              </label>
            )}

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">Notes</label>
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" className="w-full px-3 py-2 border border-neutral-300 dark:border-neutral-600 rounded-lg text-sm bg-white dark:bg-neutral-900 resize-y" />
            </div>

            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button type="button" disabled={busy} onClick={onClose} className="px-3 py-2 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 cursor-pointer">Cancel</button>
              <button type="submit" disabled={busy || !file} className="px-4 py-2 text-xs font-semibold rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 disabled:opacity-50 cursor-pointer">{busy ? 'Uploading…' : 'Upload document'}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export function DocumentSection({
  entityType,
  entityId,
  linkedDocs = [],
  confirmDelete,
  onDocumentsChanged,
  title = 'Documents',
  defaultCategory,
}: {
  entityType: DocumentEntityType
  entityId: number
  linkedDocs?: LinkedDoc[]
  confirmDelete?: ConfirmFn
  onDocumentsChanged?: () => void
  title?: string
  defaultCategory?: DocumentCategory
}) {
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showUpload, setShowUpload] = useState(false)
  const [viewerDoc, setViewerDoc] = useState<DocumentItem | null>(null)
  const [downloadingZip, setDownloadingZip] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const rows = await fetchEntityDocuments(entityType, entityId)
      setDocs(rows)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load documents')
      setDocs([])
    } finally {
      setLoading(false)
    }
  }, [entityType, entityId])

  useEffect(() => { void load() }, [load])

  const allCount = docs.length + linkedDocs.length

  const handleZip = async () => {
    setDownloadingZip(true)
    setError('')
    try {
      await downloadDocumentsZip(entityType, entityId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to download ZIP')
    } finally {
      setDownloadingZip(false)
    }
  }

  const handleDocChanged = (updated: DocumentItem) => {
    setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))
    setViewerDoc((cur) => (cur?.id === updated.id ? updated : cur))
    onDocumentsChanged?.()
  }

  const handleDocDeleted = (id: number) => {
    setDocs((prev) => prev.filter((d) => d.id !== id))
    onDocumentsChanged?.()
  }

  const openDocDownload = async (doc: DocumentItem) => {
    try {
      const { blob, filename } = await fetchDocumentBlob(doc.id, true)
      triggerBlobDownload(blob, filename || doc.originalFilename || `${doc.title}.bin`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed')
    }
  }

  const linked = useMemo(() => {
    // de-dupe by doc id (in case same trust linked multiple ways)
    const seen = new Set<number>()
    return linkedDocs.filter((l) => {
      if (seen.has(l.doc.id)) return false
      seen.add(l.doc.id)
      return true
    })
  }, [linkedDocs])

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">{title}</p>
          <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 tabular-nums">{allCount}</span>
        </div>
        <div className="flex items-center gap-2">
          {docs.length > 0 && (
            <button type="button" onClick={handleZip} disabled={downloadingZip} className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer">
              {downloadingZip ? 'Zipping…' : 'Download Packet (.zip)'}
            </button>
          )}
          <button type="button" onClick={() => setShowUpload(true)} className="text-xs px-2.5 py-1.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-90 cursor-pointer">+ Add Doc</button>
        </div>
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400 mb-3">{error}</p>}

      {loading ? (
        <p className="text-xs text-neutral-400 dark:text-neutral-500">Loading documents…</p>
      ) : docs.length === 0 && linked.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-200 dark:border-neutral-700 p-4 text-center">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No documents yet.</p>
          <p className="text-[11px] text-neutral-400 dark:text-neutral-500 mt-1">Store Form 4s, receipts, trust PDFs, and more.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {docs.map((doc) => (
            <div key={doc.id} className="flex items-center gap-3 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/40 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</p>
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${documentCategoryBadgeClass(doc.category)}`}>{documentCategoryLabel(doc.category)}</span>
                </div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                  {doc.originalFilename} · {formatFileSize(doc.sizeBytes)}
                  {doc.documentDate ? ` · ${fmtDate(doc.documentDate)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button type="button" onClick={() => setViewerDoc(doc)} className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer">View</button>
                <button type="button" onClick={() => void openDocDownload(doc)} className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer">Save</button>
              </div>
            </div>
          ))}

          {linked.map(({ doc, badge, subtitle }) => (
            <div key={`linked-${badge}-${doc.id}`} className="flex items-center gap-3 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">{doc.title}</p>
                  <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${documentCategoryBadgeClass(doc.category)}`}>{documentCategoryLabel(doc.category)}</span>
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700">{badge}</span>
                </div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                  {subtitle ? `${subtitle} · ` : ''}{doc.originalFilename} · {formatFileSize(doc.sizeBytes)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button type="button" onClick={() => setViewerDoc(doc)} className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer">View</button>
                <button type="button" onClick={() => void openDocDownload(doc)} className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer">Save</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showUpload && (
        <DocumentUploadModal
          entityType={entityType}
          entityId={entityId}
          defaultCategory={defaultCategory}
          onClose={() => setShowUpload(false)}
          onUploaded={(doc) => { setDocs((prev) => [doc, ...prev]); onDocumentsChanged?.() }}
        />
      )}

      {viewerDoc && (
        <DocumentViewerModal
          doc={viewerDoc}
          onClose={() => setViewerDoc(null)}
          onChanged={handleDocChanged}
          onDeleted={handleDocDeleted}
          canEdit={viewerDoc.entityType === entityType && viewerDoc.entityId === entityId}
          confirmDelete={confirmDelete}
        />
      )}
    </div>
  )
}
