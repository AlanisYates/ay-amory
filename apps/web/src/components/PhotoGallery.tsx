import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthImage, evictPhotoCache } from './AuthImage'
import { compressPhoto } from '../lib/photoCompress'
import {
  formatTargetDefaultCaption,
  getTargetNumbers,
  groupTargetPhotos,
  parseTargetCaption,
} from '../lib/targetGrouping'
import { hasSavedTargetReview } from '../lib/targetMetrics'

const TOKEN_KEY = 'ay-armory-token'

export type PhotoEntityType = 'weapon' | 'accessory' | 'range_day'

export type PhotoItem = {
  id: number
  userId: number
  entityType: PhotoEntityType
  entityId: number
  storageKey: string
  thumbKey: string
  isPrimary: boolean
  sortOrder: number
  caption: string | null
  mimeType: string
  sizeBytes: number
  width: number | null
  height: number | null
  createdAt: string
}

export type PrimaryPhotoMap = Record<number, { photoId: number; count: number }>

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = localStorage.getItem(TOKEN_KEY)
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra ?? {}),
  }
}

export async function fetchEntityPhotos(entityType: PhotoEntityType, entityId: number): Promise<PhotoItem[]> {
  const res = await fetch(`/photos?entityType=${encodeURIComponent(entityType)}&entityId=${entityId}`, {
    headers: authHeaders(),
  })
  if (!res.ok) return []
  return res.json()
}

export async function fetchPrimaryPhotos(entityType: PhotoEntityType): Promise<PrimaryPhotoMap> {
  const res = await fetch(`/photos/primaries?entityType=${encodeURIComponent(entityType)}`, {
    headers: authHeaders(),
  })
  if (!res.ok) return {}
  return res.json()
}

export async function uploadCompressedPhoto(
  entityType: PhotoEntityType,
  entityId: number,
  file: File,
  opts?: { caption?: string; isPrimary?: boolean },
): Promise<PhotoItem> {
  const compressed = await compressPhoto(file)
  const ext = compressed.mimeType === 'image/jpeg' ? 'jpg' : 'webp'
  const form = new FormData()
  form.set('entityType', entityType)
  form.set('entityId', String(entityId))
  form.set('file', new File([compressed.file], `photo.${ext}`, { type: compressed.mimeType }))
  form.set('thumb', new File([compressed.thumb], `thumb.${ext}`, { type: compressed.mimeType }))
  form.set('width', String(compressed.width))
  form.set('height', String(compressed.height))
  if (opts?.caption?.trim()) form.set('caption', opts.caption.trim())
  if (opts?.isPrimary) form.set('isPrimary', 'true')

  const res = await fetch('/photos', {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  })
  if (!res.ok) {
    const d = await res.json().catch(() => ({ error: 'Upload failed' }))
    throw new Error(d.error || 'Upload failed')
  }
  return res.json()
}

function CameraIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
      <circle cx="12" cy="13" r="3" />
    </svg>
  )
}

function PhotoLightbox({
  photos,
  index,
  allowPrimary,
  allowReorder,
  onClose,
  onIndexChange,
  onSetPrimary,
  onSaveCaption,
  onMove,
  onDelete,
}: {
  photos: PhotoItem[]
  index: number
  allowPrimary: boolean
  allowReorder: boolean
  onClose: () => void
  onIndexChange: (next: number) => void
  onSetPrimary: (photo: PhotoItem) => Promise<void>
  onSaveCaption: (photo: PhotoItem, caption: string) => Promise<void>
  onMove: (photo: PhotoItem, dir: -1 | 1) => Promise<void>
  onDelete: (photo: PhotoItem) => Promise<void>
}) {
  const photo = photos[index]
  const [captionDraft, setCaptionDraft] = useState(photo?.caption ?? '')
  const [savingCaption, setSavingCaption] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setCaptionDraft(photo?.caption ?? '')
  }, [photo?.id, photo?.caption])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' && index > 0) onIndexChange(index - 1)
      if (e.key === 'ArrowRight' && index < photos.length - 1) onIndexChange(index + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, photos.length, onClose, onIndexChange])

  if (!photo) return null

  const captionChanged = (captionDraft.trim() || '') !== (photo.caption ?? '')

  const handleSaveCaption = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!captionChanged || savingCaption) return
    setSavingCaption(true)
    try {
      await onSaveCaption(photo, captionDraft.trim())
    } finally {
      setSavingCaption(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/85 flex flex-col items-center justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] px-4 anim-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
    >
      <div
        className="w-full max-w-3xl bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-700 overflow-hidden shadow-2xl flex flex-col max-h-[88dvh] anim-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 dark:text-neutral-400">
          <div className="flex items-center gap-2">
            <span className="font-medium text-neutral-900 dark:text-neutral-100 tabular-nums">
              {index + 1} / {photos.length}
            </span>
            {photo.isPrimary && allowPrimary && (
              <span className="px-2 py-0.5 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-[10px] font-semibold">
                Primary
              </span>
            )}
            <span className="hidden sm:inline tabular-nums">
              {new Date(photo.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer"
          >
            Close
          </button>
        </div>

        <div className="relative bg-neutral-950 flex items-center justify-center min-h-[260px] max-h-[60vh] overflow-hidden">
          <AuthImage
            photoId={photo.id}
            variant="full"
            alt={photo.caption || 'Armory photo'}
            className="max-h-[60vh] w-auto object-contain"
          />
          {index > 0 && (
            <button
              type="button"
              onClick={() => onIndexChange(index - 1)}
              aria-label="Previous photo"
              className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
            >
              ‹
            </button>
          )}
          {index < photos.length - 1 && (
            <button
              type="button"
              onClick={() => onIndexChange(index + 1)}
              aria-label="Next photo"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
            >
              ›
            </button>
          )}
        </div>

        <div className="p-3.5 border-t border-neutral-200 dark:border-neutral-800 flex flex-col gap-2.5">
          <form onSubmit={handleSaveCaption} className="flex gap-2">
            <input
              type="text"
              value={captionDraft}
              onChange={(e) => setCaptionDraft(e.target.value)}
              placeholder="Add a caption (e.g. 15 yd · 124gr Blazer)…"
              className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-neutral-300 dark:focus:ring-neutral-600"
            />
            {captionChanged && (
              <button
                type="submit"
                disabled={savingCaption}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 cursor-pointer disabled:opacity-50"
              >
                {savingCaption ? 'Saving…' : 'Save'}
              </button>
            )}
          </form>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              {allowPrimary && !photo.isPrimary && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    try { await onSetPrimary(photo) } finally { setBusy(false) }
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50"
                >
                  Set as primary
                </button>
              )}
              {allowReorder && photos.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={busy || index === 0}
                    onClick={async () => {
                      setBusy(true)
                      try { await onMove(photo, -1) } finally { setBusy(false) }
                    }}
                    className="px-2 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer disabled:opacity-35"
                    title="Move earlier"
                  >
                    ← Move
                  </button>
                  <button
                    type="button"
                    disabled={busy || index === photos.length - 1}
                    onClick={async () => {
                      setBusy(true)
                      try { await onMove(photo, 1) } finally { setBusy(false) }
                    }}
                    className="px-2 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer disabled:opacity-35"
                    title="Move later"
                  >
                    Move →
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try { await onDelete(photo) } finally { setBusy(false) }
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
            >
              Delete photo
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function PhotoGallery({
  entityType,
  entityId,
  variant = 'hero',
  title,
  emptyLabel,
  defaultCaption,
  refreshKey = 0,
  onChanged,
  confirmDelete,
  activeTarget,
  onSelectTarget,
  onNewTargetBaseline,
  snappingBaseline = false,
  groupTargets = false,
}: {
  entityType: PhotoEntityType
  entityId: number
  variant?: 'hero' | 'grid' | 'single' | 'strip'
  title?: string
  emptyLabel?: string
  defaultCaption?: string
  refreshKey?: number
  onChanged?: (photos: PhotoItem[]) => void
  confirmDelete?: () => Promise<boolean>
  activeTarget?: number
  onSelectTarget?: (targetNum: number) => void
  onNewTargetBaseline?: () => void
  snappingBaseline?: boolean
  groupTargets?: boolean
}) {
  const [photos, setPhotos] = useState<PhotoItem[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const rows = await fetchEntityPhotos(entityType, entityId)
    setPhotos(rows)
    setLoading(false)
    onChanged?.(rows)
  }, [entityType, entityId, onChanged])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load, refreshKey])

  const activePhoto = photos.find((p) => p.id === selectedId) ?? photos[0] ?? null

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    setError('')
    try {
      const files = variant === 'single' ? [fileList[0]] : Array.from(fileList)
      if (variant === 'single' && photos.length > 0) {
        for (const existing of photos) {
          await fetch(`/photos/${existing.id}`, { method: 'DELETE', headers: authHeaders() })
          evictPhotoCache(existing.id)
        }
      }
      const resolvedCaption =
        defaultCaption ??
        (variant === 'strip' && activeTarget != null ? formatTargetDefaultCaption(activeTarget) : undefined)
      for (const file of files) {
        await uploadCompressedPhoto(entityType, entityId, file, {
          caption: resolvedCaption,
          isPrimary: variant === 'single',
        })
      }
      await load()
    } catch (err: any) {
      setError(err?.message || 'Upload failed')
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const handleSetPrimary = async (photo: PhotoItem) => {
    const res = await fetch(`/photos/${photo.id}`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ isPrimary: true }),
    })
    if (res.ok) await load()
  }

  const handleSaveCaption = async (photo: PhotoItem, caption: string) => {
    const res = await fetch(`/photos/${photo.id}`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ caption }),
    })
    if (res.ok) await load()
  }

  const handleMove = async (photo: PhotoItem, dir: -1 | 1) => {
    const idx = photos.findIndex((p) => p.id === photo.id)
    const target = idx + dir
    if (idx < 0 || target < 0 || target >= photos.length) return
    const nextOrder = [...photos]
    const [moved] = nextOrder.splice(idx, 1)
    nextOrder.splice(target, 0, moved)

    const res = await fetch('/photos/reorder', {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        entityType,
        entityId,
        photoIds: nextOrder.map((p) => p.id),
      }),
    })
    if (res.ok) {
      await load()
      setLightboxIndex(target)
    }
  }

  const handleDelete = async (photo: PhotoItem) => {
    if (confirmDelete) {
      const ok = await confirmDelete()
      if (!ok) return
    }
    const res = await fetch(`/photos/${photo.id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    if (res.ok) {
      evictPhotoCache(photo.id)
      const nextLen = photos.length - 1
      if (lightboxIndex !== null) {
        setLightboxIndex(nextLen <= 0 ? null : Math.min(lightboxIndex, nextLen - 1))
      }
      if (selectedId === photo.id) setSelectedId(null)
      await load()
    }
  }

  const handleDownloadZip = async (opts?: { photoIds?: number[]; label?: string; groupKey?: string }) => {
    const key = opts?.groupKey ?? 'all'
    if (downloadingKey !== null || photos.length === 0) return
    setDownloadingKey(key)
    setError('')
    try {
      const params = new URLSearchParams({
        entityType,
        entityId: String(entityId),
      })
      if (opts?.photoIds && opts.photoIds.length > 0) {
        params.set('photoIds', opts.photoIds.join(','))
      }
      if (opts?.label) {
        params.set('label', opts.label)
      }
      const res = await fetch(`/photos/download?${params.toString()}`, { headers: authHeaders() })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to download photos')
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const prefix = entityType.replace(/_/g, '-')
      a.download = opts?.label
        ? `${prefix}-${entityId}-${opts.label}-photos.zip`
        : `${prefix}-${entityId}-photos.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Download failed')
    } finally {
      setDownloadingKey(null)
    }
  }

  const downloadZipBtn = photos.length > 0 && (
    <button
      type="button"
      disabled={downloadingKey !== null}
      onClick={() => void handleDownloadZip()}
      className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50 transition-colors"
      title={`Download all ${photos.length} full-resolution photos as a .zip`}
    >
      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" x2="12" y1="15" y2="3" />
      </svg>
      {downloadingKey === 'all' ? 'Zipping…' : 'Download .zip'}
    </button>
  )

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      multiple={variant !== 'single'}
      onChange={(e) => handleFiles(e.target.files)}
      className="sr-only"
    />
  )

  const lightbox = lightboxIndex !== null && photos.length > 0 && (
    <PhotoLightbox
      photos={photos}
      index={lightboxIndex}
      allowPrimary={entityType === 'weapon'}
      allowReorder={variant !== 'single'}
      onClose={() => setLightboxIndex(null)}
      onIndexChange={setLightboxIndex}
      onSetPrimary={handleSetPrimary}
      onSaveCaption={handleSaveCaption}
      onMove={handleMove}
      onDelete={handleDelete}
    />
  )

  // ── SINGLE PHOTO MODE (Accessories / Gear) ───────────────────────────────
  if (variant === 'single') {
    const photo = photos[0] ?? null
    return (
      <div className="flex items-center gap-3">
        {fileInput}
        {photo ? (
          <button
            type="button"
            onClick={() => setLightboxIndex(0)}
            className="w-12 h-12 rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 shrink-0 cursor-pointer"
            title="View photo"
          >
            <AuthImage photoId={photo.id} variant="thumb" alt={photo.caption || 'Gear photo'} className="w-full h-full object-cover" />
          </button>
        ) : null}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
          >
            <CameraIcon className="w-3.5 h-3.5" />
            {uploading ? 'Uploading…' : photo ? 'Replace photo' : 'Add photo'}
          </button>
          {photo && (
            <button
              type="button"
              onClick={() => handleDelete(photo)}
              className="text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer"
            >
              Remove
            </button>
          )}
        </div>
        {error && <p className="text-xs text-red-500">{error}</p>}
        {lightbox}
      </div>
    )
  }

  // ── COMPACT STRIP MODE (Live Range Day Session Targets) ──────────────────
  if (variant === 'strip') {
    const targetMode = activeTarget != null || onNewTargetBaseline != null
    const currentTarget = activeTarget ?? 1
    const targetNums = targetMode ? getTargetNumbers(photos, currentTarget) : []
    const hasNumberedTargets = photos.some((p) => parseTargetCaption(p.caption).targetNum !== null)

    const stripItems = targetMode
      ? photos
          .map((photo, idx) => ({ photo, idx, parsed: parseTargetCaption(photo.caption) }))
          .filter(({ parsed }) => {
            if (parsed.targetNum === currentTarget) return true
            if (!hasNumberedTargets && currentTarget === 1 && parsed.targetNum === null) return true
            return false
          })
      : photos.map((photo, idx) => ({ photo, idx, parsed: parseTargetCaption(photo.caption) }))

    const countForTarget = (num: number) =>
      photos.filter((p) => {
        const parsed = parseTargetCaption(p.caption)
        if (parsed.targetNum === num) return true
        if (!hasNumberedTargets && num === 1 && parsed.targetNum === null) return true
        return false
      }).length

    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-3">
        {fileInput}
        <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="recon-micro">
              {title ?? `Session Targets${!targetMode && photos.length > 0 ? ` (${photos.length})` : ''}`}
            </span>
            {targetMode && (
              <div className="flex items-center gap-1 flex-wrap" role="tablist" aria-label="Active target">
                {targetNums.map((num) => {
                  const isActive = num === currentTarget
                  const count = countForTarget(num)
                  return (
                    <button
                      key={num}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => onSelectTarget?.(num)}
                      className={`font-mono text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full border transition-colors cursor-pointer tabular-nums ${
                        isActive
                          ? 'bg-[var(--fg)] text-[var(--bg)] border-[var(--fg)]'
                          : 'bg-[var(--well)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--fg)]'
                      }`}
                    >
                      Target {num}{count > 0 ? ` (${count})` : ''}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {onNewTargetBaseline && (
              <button
                type="button"
                disabled={snappingBaseline || uploading}
                aria-busy={snappingBaseline}
                onClick={onNewTargetBaseline}
                className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full border cursor-pointer disabled:opacity-75 transition-colors ${
                  snappingBaseline
                    ? 'border-[var(--warn)]/45 bg-[var(--warn-soft)] text-[var(--warn)]'
                    : 'border-[var(--border)] bg-[var(--well)] hover:bg-[var(--card)] text-[var(--fg)]'
                }`}
                title="Hang a fresh target or tape over holes, snap its baseline photo, and switch active target"
              >
                {snappingBaseline ? (
                  <svg width="14" height="14" viewBox="0 0 18 18" className="-rotate-90 shrink-0" aria-hidden="true">
                    <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.2" />
                    <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray="44" className="snap-ring-run" />
                  </svg>
                ) : (
                  <CameraIcon className="w-3.5 h-3.5" />
                )}
                <span>{snappingBaseline ? 'Saving…' : '+ New Target'}</span>
              </button>
            )}
            {photos.length > 0 && downloadZipBtn}
          </div>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {stripItems.map(({ photo: p, idx, parsed }) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setLightboxIndex(idx)}
              className={`relative w-16 h-16 rounded-xl overflow-hidden border bg-[var(--well)] shrink-0 cursor-pointer hover:opacity-90 transition-opacity ${
                parsed.isBaseline
                  ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/35'
                  : 'border-[var(--border)]'
              }`}
              title={p.caption || 'View target photo'}
            >
              <AuthImage photoId={p.id} variant="thumb" alt={p.caption || 'Target photo'} className="w-full h-full object-cover" />
              {parsed.isBaseline ? (
                <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-fg)] font-mono text-[8px] font-bold leading-none uppercase">
                  Base
                </span>
              ) : parsed.targetNum != null ? (
                <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/75 text-white font-mono text-[8px] font-bold leading-none">
                  T{parsed.targetNum}
                </span>
              ) : null}
              {(parsed.rest || p.caption) && (
                <span className="absolute inset-x-0 bottom-0 bg-black/75 text-white text-[9px] px-1 py-0.5 truncate text-center">
                  {parsed.rest || p.caption}
                </span>
              )}
            </button>
          ))}
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="w-16 h-16 rounded-xl border border-dashed border-[var(--border)] bg-[var(--well)] hover:border-[var(--muted)] text-[var(--muted)] hover:text-[var(--fg)] flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            title={targetMode ? `Add photo to Target ${currentTarget}` : 'Add target photo'}
          >
            <CameraIcon className="w-4 h-4" />
            <span className="font-mono text-[9.5px] font-semibold">
              {uploading ? '…' : targetMode ? `Add T${currentTarget}` : 'Add'}
            </span>
          </button>
        </div>
        {error && <p className="text-xs text-[var(--danger)] mt-1.5">{error}</p>}
        {lightbox}
      </div>
    )
  }

  // ── HERO + FILMSTRIP MODE (2A — Weapon Detail) ───────────────────────────
  if (variant === 'hero') {
    return (
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-4 shadow-sm">
        {fileInput}
        <div className="flex items-center justify-between gap-2 mb-3">
          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
            {title ?? `Photos${photos.length > 0 ? ` (${photos.length})` : ''}`}
          </p>
          <div className="flex items-center gap-1.5">
            {downloadZipBtn}
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <CameraIcon className="w-3.5 h-3.5" />
              {uploading ? 'Uploading…' : 'Add photo'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="h-44 rounded-lg bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
        ) : activePhoto ? (
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => {
                const idx = photos.findIndex((p) => p.id === activePhoto.id)
                setLightboxIndex(idx >= 0 ? idx : 0)
              }}
              className="relative w-full h-56 sm:h-64 rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 cursor-pointer group"
            >
              <AuthImage
                photoId={activePhoto.id}
                variant="full"
                alt={activePhoto.caption || 'Weapon photo'}
                className="w-full h-full object-cover"
              />
              {activePhoto.isPrimary && (
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-semibold">
                  Primary
                </span>
              )}
              {activePhoto.caption && (
                <span className="absolute bottom-2 left-2 right-2 px-2.5 py-1 rounded-md bg-black/65 text-white text-xs truncate text-left">
                  {activePhoto.caption}
                </span>
              )}
            </button>

            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {photos.map((p) => {
                const isSelected = p.id === activePhoto.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`relative w-14 h-14 rounded-lg overflow-hidden shrink-0 cursor-pointer border transition-all ${
                      isSelected
                        ? 'border-neutral-900 dark:border-white ring-1 ring-neutral-900 dark:ring-white'
                        : 'border-neutral-200 dark:border-neutral-700 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <AuthImage photoId={p.id} variant="thumb" alt={p.caption || 'Thumbnail'} className="w-full h-full object-cover" />
                    {p.isPrimary && (
                      <span className="absolute top-1 left-1 w-2 h-2 rounded-full bg-amber-400" title="Primary photo" />
                    )}
                  </button>
                )
              })}
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                className="w-14 h-14 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-600 bg-neutral-50 dark:bg-neutral-800/50 hover:border-neutral-400 dark:hover:border-neutral-500 text-neutral-500 dark:text-neutral-400 flex flex-col items-center justify-center gap-0.5 shrink-0 cursor-pointer disabled:opacity-50"
              >
                <span className="text-sm leading-none">+</span>
                <span className="text-[10px] font-medium">Add</span>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="w-full py-7 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50/60 dark:bg-neutral-800/40 hover:border-neutral-400 dark:hover:border-neutral-500 text-neutral-500 dark:text-neutral-400 flex flex-col items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <CameraIcon className="w-5 h-5" />
            <span className="text-xs font-medium">{uploading ? 'Compressing & uploading…' : emptyLabel ?? 'Add firearm photos'}</span>
            <span className="text-[11px] text-neutral-400 dark:text-neutral-500">Compressed to WebP locally · EXIF stripped</span>
          </button>
        )}

        {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
        {lightbox}
      </div>
    )
  }

  // ── GRID MODE (Past Range Day Detail) ────────────────────────────────────
  const groupedTargets = groupTargets && photos.length > 0 ? groupTargetPhotos(photos) : null
  const photoIndexById = new Map<number, number>(photos.map((p, i) => [p.id, i]))

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-5 shadow-sm">
      {fileInput}
      <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
        <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
          {title ?? `Target Photos${photos.length > 0 ? ` (${photos.length})` : ''}`}
        </p>
        <div className="flex items-center gap-1.5 flex-wrap">
          {groupTargets && photos.length >= 2 && (
            <a
              href={`/target-lab?rangeDayId=${entityId}`}
              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 transition-colors"
              title="Review all targets in Target Lab"
            >
              <span>Review Targets</span>
              <span aria-hidden="true">→</span>
            </a>
          )}
          {downloadZipBtn}
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <CameraIcon className="w-3.5 h-3.5" />
            {uploading ? 'Uploading…' : 'Add target photo'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-28 rounded-lg bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
      ) : groupedTargets ? (
        <div className="space-y-4">
          {groupedTargets.map((group) => {
            const groupPhotoIds = group.photos.map((p) => p.id)
            const targetLabHref = `/target-lab?rangeDayId=${entityId}&photoIds=${groupPhotoIds.join(',')}&label=${encodeURIComponent(group.label)}&target=${encodeURIComponent(group.key)}`
            const reviewed = hasSavedTargetReview(entityId, group.key)
            let stringSeq = 0
            return (
              <div
                key={group.key}
                className="rounded-xl border border-neutral-200 dark:border-neutral-700/80 bg-neutral-50/50 dark:bg-neutral-800/30 p-3.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {group.label}
                    </span>
                    <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                      {group.photos.length} photo{group.photos.length === 1 ? '' : 's'}
                    </span>
                    {reviewed && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                        <span aria-hidden="true">✓</span>
                        Reviewed
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={downloadingKey !== null}
                      onClick={() =>
                        void handleDownloadZip({
                          photoIds: groupPhotoIds,
                          label: group.slug,
                          groupKey: group.key,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 cursor-pointer disabled:opacity-50 transition-colors"
                      title={`Download ${group.label} photos as .zip`}
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" x2="12" y1="15" y2="3" />
                      </svg>
                      {downloadingKey === group.key ? 'Zipping…' : 'Download .zip'}
                    </button>
                    <a
                      href={targetLabHref}
                      className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 transition-colors"
                      title={`Open ${group.label} sequence in Target Lab`}
                    >
                      <span>{reviewed ? 'Re-open Review' : 'Review Target'}</span>
                      <span aria-hidden="true">→</span>
                    </a>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {group.photos.map((p) => {
                    const parsed = parseTargetCaption(p.caption)
                    const badgeText = parsed.isBaseline ? 'BASELINE' : `#${++stringSeq}`
                    const fullIdx = photoIndexById.get(p.id) ?? 0
                    const displayCaption = parsed.rest || p.caption
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setLightboxIndex(fullIdx)}
                        className={`relative aspect-square rounded-lg overflow-hidden border bg-neutral-100 dark:bg-neutral-800 cursor-pointer hover:opacity-90 transition-opacity ${
                          parsed.isBaseline
                            ? 'border-blue-500/70 ring-1 ring-blue-500/25'
                            : 'border-neutral-200 dark:border-neutral-700'
                        }`}
                        title={p.caption || 'Target photo'}
                      >
                        <AuthImage photoId={p.id} variant="thumb" alt={p.caption || 'Target photo'} className="w-full h-full object-cover" />
                        <span
                          className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold leading-none ${
                            parsed.isBaseline
                              ? 'bg-blue-600 text-white'
                              : 'bg-black/75 text-white'
                          }`}
                        >
                          {badgeText}
                        </span>
                        {displayCaption && (
                          <span className="absolute inset-x-0 bottom-0 bg-black/75 text-white text-[10px] px-1.5 py-0.5 truncate text-left">
                            {displayCaption}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ) : photos.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
          {photos.map((p, idx) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setLightboxIndex(idx)}
              className="relative aspect-square rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 cursor-pointer hover:opacity-90 transition-opacity"
            >
              <AuthImage photoId={p.id} variant="thumb" alt={p.caption || 'Target photo'} className="w-full h-full object-cover" />
              {p.caption && (
                <span className="absolute inset-x-0 bottom-0 bg-black/70 text-white text-[10px] px-1.5 py-0.5 truncate text-left">
                  {p.caption}
                </span>
              )}
            </button>
          ))}
        </div>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="w-full py-6 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50/60 dark:bg-neutral-800/40 hover:border-neutral-400 dark:hover:border-neutral-500 text-neutral-500 dark:text-neutral-400 flex flex-col items-center justify-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
        >
          <CameraIcon className="w-5 h-5" />
          <span className="text-xs font-medium">{uploading ? 'Uploading…' : emptyLabel ?? 'Attach target photos from this range day'}</span>
        </button>
      )}

      {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
      {lightbox}
    </div>
  )
}
