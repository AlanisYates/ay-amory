import { useEffect, useState } from 'react'

const TOKEN_KEY = 'ay-armory-token'
const MAX_CACHE_ENTRIES = 250

const objectUrlCache = new Map<string, string>()
const inflightRequests = new Map<string, Promise<string | null>>()

function touchCache(key: string, url: string) {
  objectUrlCache.delete(key)
  objectUrlCache.set(key, url)
  if (objectUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = objectUrlCache.keys().next().value
    if (oldestKey) {
      const oldestUrl = objectUrlCache.get(oldestKey)
      objectUrlCache.delete(oldestKey)
      if (oldestUrl) URL.revokeObjectURL(oldestUrl)
    }
  }
}

export function evictPhotoCache(photoId?: number) {
  if (photoId === undefined) {
    for (const url of objectUrlCache.values()) URL.revokeObjectURL(url)
    objectUrlCache.clear()
    return
  }
  for (const variant of ['thumb', 'full']) {
    const key = `${photoId}:${variant}`
    const url = objectUrlCache.get(key)
    if (url) {
      URL.revokeObjectURL(url)
      objectUrlCache.delete(key)
    }
  }
}

async function fetchPhotoUrl(photoId: number, variant: 'thumb' | 'full'): Promise<string | null> {
  const key = `${photoId}:${variant}`
  const cached = objectUrlCache.get(key)
  if (cached) {
    touchCache(key, cached)
    return cached
  }

  const existing = inflightRequests.get(key)
  if (existing) return existing

  const path = variant === 'thumb' ? `/photos/${photoId}/thumb` : `/photos/${photoId}`
  const token = localStorage.getItem(TOKEN_KEY)

  const req = fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
    .then(async (res) => {
      if (!res.ok) return null
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      touchCache(key, url)
      return url
    })
    .catch(() => null)
    .finally(() => {
      inflightRequests.delete(key)
    })

  inflightRequests.set(key, req)
  return req
}

export function AuthImage({
  photoId,
  variant = 'thumb',
  alt = '',
  className = '',
  fallback = null,
}: {
  photoId: number
  variant?: 'thumb' | 'full'
  alt?: string
  className?: string
  fallback?: React.ReactNode
}) {
  const cacheKey = `${photoId}:${variant}`
  const [src, setSrc] = useState<string | null>(() => objectUrlCache.get(cacheKey) ?? null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    const cached = objectUrlCache.get(cacheKey)
    if (cached) {
      setSrc(cached)
      setFailed(false)
      return
    }
    setSrc(null)
    setFailed(false)
    fetchPhotoUrl(photoId, variant).then((url) => {
      if (cancelled) return
      if (url) {
        setSrc(url)
      } else {
        setFailed(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [cacheKey, photoId, variant])

  if (failed) return <>{fallback}</>
  if (!src) {
    return <div className={`animate-pulse bg-neutral-200 dark:bg-neutral-800 ${className}`} aria-hidden="true" />
  }
  return <img src={src} alt={alt} className={className} loading="lazy" />
}
