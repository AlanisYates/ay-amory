import { fetchDocumentBlob, type DocumentItem } from './documentsApi'

const CACHE_NAME = 'ay-armory-range-docs-v1'

function hasCacheApi(): boolean {
  return typeof caches !== 'undefined' && typeof caches.open === 'function'
}

function cacheKey(docId: number): string {
  return `https://ay-armory.local/__range-doc-cache/${docId}`
}

export function isCacheableForRange(doc: DocumentItem): boolean {
  if (doc.category === 'eft_fingerprints') return false
  if (doc.category === 'passport_photo') return false
  if (doc.mimeType === 'application/octet-stream') return false
  return true
}

export async function cacheDocumentBlob(
  doc: DocumentItem,
  blob: Blob,
  contentType: string,
): Promise<boolean> {
  if (!hasCacheApi()) return false
  if (!isCacheableForRange(doc)) return false
  try {
    const cache = await caches.open(CACHE_NAME)
    const headers = new Headers({
      'Content-Type': contentType || blob.type || 'application/octet-stream',
      'X-AY-Doc-Id': String(doc.id),
    })
    await cache.put(cacheKey(doc.id), new Response(blob, { status: 200, headers }))
    return true
  } catch {
    return false
  }
}

export async function getCachedDocumentBlob(
  docId: number,
): Promise<{ blob: Blob; contentType: string } | null> {
  if (!hasCacheApi()) return null
  try {
    const cache = await caches.open(CACHE_NAME)
    const res = await cache.match(cacheKey(docId))
    if (!res) return null
    const blob = await res.blob()
    const contentType = res.headers.get('content-type') || blob.type || 'application/octet-stream'
    return { blob, contentType }
  } catch {
    return null
  }
}

export async function getCachedDocumentIds(docIds: number[]): Promise<Set<number>> {
  const result = new Set<number>()
  if (!hasCacheApi() || docIds.length === 0) return result
  try {
    const cache = await caches.open(CACHE_NAME)
    await Promise.all(
      docIds.map(async (id) => {
        const match = await cache.match(cacheKey(id))
        if (match) result.add(id)
      }),
    )
  } catch {
    return result
  }
  return result
}

export async function precacheRangeDocuments(docs: DocumentItem[]): Promise<Set<number>> {
  const cacheable = docs.filter(isCacheableForRange)
  const ids = cacheable.map((d) => d.id)
  const already = await getCachedDocumentIds(ids)
  const missing = cacheable.filter((d) => !already.has(d.id))

  await Promise.all(
    missing.map(async (doc) => {
      try {
        const { blob, contentType } = await fetchDocumentBlob(doc.id)
        const ok = await cacheDocumentBlob(doc, blob, contentType)
        if (ok) already.add(doc.id)
      } catch {
        // best-effort
      }
    }),
  )

  return already
}

export async function evictCachedDocument(docId: number): Promise<void> {
  if (!hasCacheApi()) return
  try {
    const cache = await caches.open(CACHE_NAME)
    await cache.delete(cacheKey(docId))
  } catch {
    // no-op
  }
}

export async function clearDocumentOfflineCache(): Promise<void> {
  if (!hasCacheApi()) return
  try {
    await caches.delete(CACHE_NAME)
  } catch {
    // no-op
  }
}
