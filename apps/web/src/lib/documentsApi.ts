export type DocumentEntityType = 'weapon' | 'accessory' | 'user' | 'range'

export type DocumentCategory =
  | 'tax_stamp'
  | 'receipt'
  | 'ffl_transfer'
  | 'trust'
  | 'transport_5320'
  | 'permit'
  | 'eft_fingerprints'
  | 'passport_photo'
  | 'membership_card'
  | 'warranty'
  | 'manual'
  | 'other'

export type DocumentItem = {
  id: number
  userId: number
  entityType: DocumentEntityType
  entityId: number
  category: DocumentCategory
  title: string
  originalFilename: string
  storageKey: string
  mimeType: string
  sizeBytes: number
  sha256: string
  documentDate: string | null
  expiresAt: string | null
  showInRangeWallet: boolean
  notes: string | null
  createdAt: string
  updatedAt: string
}

export const DOCUMENT_CATEGORIES: { value: DocumentCategory; label: string }[] = [
  { value: 'tax_stamp', label: 'Tax Stamp' },
  { value: 'receipt', label: 'Purchase Receipt' },
  { value: 'ffl_transfer', label: 'FFL / 4473' },
  { value: 'transport_5320', label: 'Form 5320.20' },
  { value: 'trust', label: 'Trust' },
  { value: 'permit', label: 'Permit' },
  { value: 'eft_fingerprints', label: 'EFT / Fingerprints' },
  { value: 'passport_photo', label: 'Passport Photo' },
  { value: 'membership_card', label: 'Membership Card' },
  { value: 'warranty', label: 'Warranty' },
  { value: 'manual', label: 'Manual' },
  { value: 'other', label: 'Other' },
]

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = Object.fromEntries(
  DOCUMENT_CATEGORIES.map((c) => [c.value, c.label]),
) as Record<DocumentCategory, string>

export function documentCategoryLabel(category: string): string {
  return DOCUMENT_CATEGORY_LABELS[category as DocumentCategory] ?? 'Document'
}

export function documentCategoryBadgeClass(category: string): string {
  switch (category) {
    case 'tax_stamp':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
    case 'receipt':
      return 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
    case 'ffl_transfer':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
    case 'transport_5320':
      return 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300'
    case 'trust':
      return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300'
    case 'permit':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
    case 'warranty':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300'
    case 'manual':
      return 'bg-neutral-200 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200'
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

const TOKEN_KEY = 'ay-armory-token'

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = localStorage.getItem(TOKEN_KEY)
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra ?? {}),
  }
}

async function parseError(res: Response, fallback: string): Promise<Error> {
  const data = await res.json().catch(() => ({ error: fallback }))
  return new Error((data as { error?: string }).error || fallback)
}

export async function fetchEntityDocuments(
  entityType: DocumentEntityType,
  entityId?: number,
): Promise<DocumentItem[]> {
  const params = new URLSearchParams({ entityType })
  if (entityId != null) params.set('entityId', String(entityId))
  const res = await fetch(`/documents?${params.toString()}`, { headers: authHeaders() })
  if (!res.ok) throw await parseError(res, 'Failed to load documents')
  return res.json()
}

export async function fetchAllDocuments(): Promise<DocumentItem[]> {
  const res = await fetch('/documents/all', { headers: authHeaders() })
  if (!res.ok) throw await parseError(res, 'Failed to load documents')
  return res.json()
}

export async function downloadInsurancePack(): Promise<void> {
  const res = await fetch('/export/insurance', { headers: authHeaders() })
  if (!res.ok) throw await parseError(res, 'Failed to download insurance pack')
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const match = cd.match(/filename="([^"]+)"/i)
  triggerBlobDownload(blob, match?.[1] || 'ay-armory-insurance.zip')
}

export async function uploadDocument(input: {
  entityType: DocumentEntityType
  entityId?: number
  category: DocumentCategory
  title?: string
  file: File
  documentDate?: string
  expiresAt?: string
  showInRangeWallet?: boolean
  notes?: string
}): Promise<DocumentItem> {
  const form = new FormData()
  form.set('entityType', input.entityType)
  if (input.entityId != null) form.set('entityId', String(input.entityId))
  form.set('category', input.category)
  if (input.title?.trim()) form.set('title', input.title.trim())
  // IMPORTANT: send original file untouched (no client-side compression).
  form.set('file', input.file, input.file.name)
  if (input.documentDate) form.set('documentDate', input.documentDate)
  if (input.expiresAt) form.set('expiresAt', input.expiresAt)
  if (input.showInRangeWallet !== undefined) form.set('showInRangeWallet', String(input.showInRangeWallet))
  if (input.notes?.trim()) form.set('notes', input.notes.trim())

  const res = await fetch('/documents', {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  })
  if (!res.ok) throw await parseError(res, 'Upload failed')
  return res.json()
}

export async function fetchDocumentBlob(
  id: number,
  download = false,
): Promise<{ blob: Blob; contentType: string; filename: string | null }> {
  const params = download ? '?download=1' : ''
  const res = await fetch(`/documents/${id}${params}`, { headers: authHeaders() })
  if (!res.ok) throw await parseError(res, 'Failed to load document')
  const blob = await res.blob()
  const contentType = res.headers.get('content-type') || blob.type || 'application/octet-stream'
  const cd = res.headers.get('content-disposition') || ''
  const match = cd.match(/filename="([^"]+)"/i)
  return { blob, contentType, filename: match?.[1] ?? null }
}

export async function downloadDocumentsZip(
  entityType: DocumentEntityType,
  entityId?: number,
  filename?: string,
): Promise<void> {
  const params = new URLSearchParams({ entityType })
  if (entityId != null) params.set('entityId', String(entityId))
  const res = await fetch(`/documents/download?${params.toString()}`, { headers: authHeaders() })
  if (!res.ok) throw await parseError(res, 'Failed to download documents')
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const match = cd.match(/filename="([^"]+)"/i)
  const name = filename || match?.[1] || `${entityType}-documents.zip`
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function updateDocument(
  id: number,
  patch: Partial<Pick<DocumentItem, 'title' | 'category' | 'notes' | 'showInRangeWallet'>> & {
    documentDate?: string | null
    expiresAt?: string | null
  },
): Promise<DocumentItem> {
  const res = await fetch(`/documents/${id}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(patch),
  })
  if (!res.ok) throw await parseError(res, 'Failed to update document')
  return res.json()
}

export async function deleteDocument(id: number): Promise<void> {
  const res = await fetch(`/documents/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  })
  if (!res.ok && res.status !== 204) throw await parseError(res, 'Failed to delete document')
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
