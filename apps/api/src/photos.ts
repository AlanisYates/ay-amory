import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import { zipSync, type Zippable } from 'fflate'
import { photosRepository, isPhotoEntityType } from './photos-repository'
import { generatePhotoKeys, getPhotoStorage } from './photo-storage'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'
const MAX_MAIN_BYTES = 5 * 1024 * 1024 // 5 MB
const MAX_THUMB_BYTES = 512 * 1024 // 512 KB

const ALLOWED_MIME_TYPES = new Map<string, string>([
  ['image/webp', 'webp'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
])

function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) { // WEBP
    return 'image/webp'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png'
  }
  return null
}

const photosApp = new Hono()

photosApp.use('/*', jwt({ secret: JWT_SECRET, alg: 'HS256' }))

photosApp.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

function getUserId(c: Context): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (c as any).get('jwtPayload').sub as number
}

// GET /photos/primaries?entityType=weapon
photosApp.get('/primaries', async (c) => {
  const userId = getUserId(c)
  const entityType = c.req.query('entityType')
  if (!isPhotoEntityType(entityType)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, range_day' }, 400)
  }
  const summary = await photosRepository.getPrimariesByEntityType(userId, entityType)
  return c.json(summary)
})

function sanitizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

// GET /photos/download?entityType=range_day&entityId=123[&photoIds=1,2,3][&label=target-2]
photosApp.get('/download', async (c) => {
  const userId = getUserId(c)
  const entityType = c.req.query('entityType')
  const entityId = Number(c.req.query('entityId'))
  const photoIdsParam = c.req.query('photoIds')
  const labelParam = c.req.query('label')

  if (!isPhotoEntityType(entityType)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, range_day' }, 400)
  }
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }

  let requestedIds: Set<number> | null = null
  if (photoIdsParam !== undefined && photoIdsParam.trim() !== '') {
    const parsed = photoIdsParam
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
    if (parsed.length === 0) {
      return c.json({ error: 'photoIds must be a comma-separated list of positive integers' }, 400)
    }
    requestedIds = new Set(parsed)
  }

  const owned = await photosRepository.verifyEntityOwnership(userId, entityType, entityId)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  const allRows = await photosRepository.listPhotos(userId, entityType, entityId)
  const rows = requestedIds ? allRows.filter((r) => requestedIds.has(r.id)) : allRows
  if (rows.length === 0) {
    return c.json({ error: 'No photos found for this item' }, 404)
  }

  const storage = getPhotoStorage()
  const files: Zippable = {}
  const padWidth = Math.max(2, String(rows.length).length)
  let includedCount = 0

  for (let i = 0; i < rows.length; i++) {
    const p = rows[i]
    const bytes = await storage.get(p.storageKey)
    if (!bytes) continue

    const ext = ALLOWED_MIME_TYPES.get(p.mimeType) ?? 'webp'
    const seq = String(i + 1).padStart(padWidth, '0')
    const slug = p.caption ? sanitizeSlug(p.caption) : ''
    const baseName = slug ? `${seq}_${slug}` : `${seq}_photo-${p.id}`
    let fileName = `${baseName}.${ext}`
    let dup = 2
    while (fileName in files) {
      fileName = `${baseName}_${dup}.${ext}`
      dup++
    }
    // Store uncompressed (level 0) since WebP/JPEG/PNG are already compressed
    files[fileName] = [bytes, { level: 0 }]
    includedCount++
  }

  if (includedCount === 0) {
    return c.json({ error: 'Photo files missing from storage' }, 404)
  }

  const archive = zipSync(files)
  const prefix = entityType.replace(/_/g, '-')
  const labelSlug = labelParam ? sanitizeSlug(labelParam) : ''
  const zipName = labelSlug
    ? `${prefix}-${entityId}-${labelSlug}-photos.zip`
    : `${prefix}-${entityId}-photos.zip`

  return new Response(new Uint8Array(archive), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${zipName}"`,
      'Cache-Control': 'no-store',
    },
  })
})

// GET /photos?entityType=weapon&entityId=123
photosApp.get('/', async (c) => {
  const userId = getUserId(c)
  const entityType = c.req.query('entityType')
  const entityId = Number(c.req.query('entityId'))

  if (!isPhotoEntityType(entityType)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, range_day' }, 400)
  }
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }

  const owned = await photosRepository.verifyEntityOwnership(userId, entityType, entityId)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  const rows = await photosRepository.listPhotos(userId, entityType, entityId)
  return c.json(rows)
})

// POST /photos (multipart/form-data)
photosApp.post('/', async (c) => {
  const userId = getUserId(c)
  const form = await c.req.formData()

  const entityTypeRaw = form.get('entityType')
  const entityIdRaw = form.get('entityId')
  const fileRaw = form.get('file')
  const thumbRaw = form.get('thumb')
  const captionRaw = form.get('caption')
  const widthRaw = form.get('width')
  const heightRaw = form.get('height')
  const isPrimaryRaw = form.get('isPrimary')

  if (!isPhotoEntityType(entityTypeRaw)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, range_day' }, 400)
  }
  const entityId = Number(entityIdRaw)
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }

  const owned = await photosRepository.verifyEntityOwnership(userId, entityTypeRaw, entityId)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  if (!(fileRaw instanceof File)) {
    return c.json({ error: 'file is required' }, 400)
  }

  const mainBytes = new Uint8Array(await fileRaw.arrayBuffer())
  if (mainBytes.byteLength === 0) {
    return c.json({ error: 'file cannot be empty' }, 400)
  }
  if (mainBytes.byteLength > MAX_MAIN_BYTES) {
    return c.json({ error: 'file exceeds 5 MB limit' }, 413)
  }

  const detectedMime = detectImageMime(mainBytes)
  if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
    return c.json({ error: 'Unsupported image format (expected WebP, JPEG, or PNG)' }, 400)
  }

  let thumbBytes: Uint8Array
  if (thumbRaw instanceof File) {
    thumbBytes = new Uint8Array(await thumbRaw.arrayBuffer())
    if (thumbBytes.byteLength === 0) {
      return c.json({ error: 'thumb cannot be empty' }, 400)
    }
    if (thumbBytes.byteLength > MAX_THUMB_BYTES) {
      return c.json({ error: 'thumb exceeds 512 KB limit' }, 413)
    }
    const thumbMime = detectImageMime(thumbBytes)
    if (!thumbMime || !ALLOWED_MIME_TYPES.has(thumbMime)) {
      return c.json({ error: 'Unsupported thumbnail image format' }, 400)
    }
  } else {
    thumbBytes = mainBytes
  }

  const parseDim = (v: FormDataEntryValue | null): number | null => {
    if (v === null || v === '') return null
    const n = Number(v)
    return Number.isInteger(n) && n > 0 ? n : null
  }

  const caption = typeof captionRaw === 'string' && captionRaw.trim() ? captionRaw.trim() : null
  const isPrimary = isPrimaryRaw === 'true' || isPrimaryRaw === '1'
  const ext = ALLOWED_MIME_TYPES.get(detectedMime) ?? 'webp'
  const { storageKey, thumbKey } = generatePhotoKeys(userId, ext)

  const storage = getPhotoStorage()
  await storage.put(storageKey, mainBytes, detectedMime)
  try {
    await storage.put(thumbKey, thumbBytes, detectedMime)
  } catch (err) {
    await storage.delete(storageKey).catch(() => {})
    throw err
  }

  try {
    const created = await photosRepository.createPhoto({
      userId,
      entityType: entityTypeRaw,
      entityId,
      storageKey,
      thumbKey,
      isPrimary,
      caption,
      mimeType: detectedMime,
      sizeBytes: mainBytes.byteLength,
      width: parseDim(widthRaw),
      height: parseDim(heightRaw),
    })
    return c.json(created, 201)
  } catch (err) {
    await Promise.all([
      storage.delete(storageKey).catch(() => {}),
      storage.delete(thumbKey).catch(() => {}),
    ])
    throw err
  }
})

// PATCH /photos/reorder
photosApp.patch('/reorder', async (c) => {
  const userId = getUserId(c)
  const body = await c.req.json()
  const { entityType, entityId, photoIds } = body

  if (!isPhotoEntityType(entityType)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, range_day' }, 400)
  }
  const eid = Number(entityId)
  if (!Number.isInteger(eid) || eid <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }
  if (!Array.isArray(photoIds) || !photoIds.every((id) => Number.isInteger(Number(id)))) {
    return c.json({ error: 'photoIds must be an array of integers' }, 400)
  }

  const owned = await photosRepository.verifyEntityOwnership(userId, entityType, eid)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  const reordered = await photosRepository.reorderPhotos(
    userId,
    entityType,
    eid,
    photoIds.map(Number),
  )
  return c.json(reordered)
})

// GET /photos/:id/thumb
photosApp.get('/:id/thumb', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const photo = await photosRepository.getPhoto(id, userId)
  if (!photo) return c.json({ error: 'Not found' }, 404)

  const bytes = await getPhotoStorage().get(photo.thumbKey)
  if (!bytes) return c.json({ error: 'Photo file not found' }, 404)

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': photo.mimeType,
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  })
})

// GET /photos/:id
photosApp.get('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const photo = await photosRepository.getPhoto(id, userId)
  if (!photo) return c.json({ error: 'Not found' }, 404)

  const bytes = await getPhotoStorage().get(photo.storageKey)
  if (!bytes) return c.json({ error: 'Photo file not found' }, 404)

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': photo.mimeType,
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  })
})

// PATCH /photos/:id
photosApp.patch('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json()
  const patch: { caption?: string | null; isPrimary?: boolean; sortOrder?: number } = {}

  if (body.caption !== undefined) {
    patch.caption = typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim() : null
  }
  if (body.isPrimary !== undefined) {
    patch.isPrimary = Boolean(body.isPrimary)
  }
  if (body.sortOrder !== undefined) {
    const n = Number(body.sortOrder)
    if (!Number.isFinite(n)) return c.json({ error: 'sortOrder must be a number' }, 400)
    patch.sortOrder = Math.floor(n)
  }

  const updated = await photosRepository.updatePhoto(id, userId, patch)
  if (!updated) return c.json({ error: 'Not found' }, 404)
  return c.json(updated)
})

// DELETE /photos/:id
photosApp.delete('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const deleted = await photosRepository.deletePhoto(id, userId)
  if (!deleted) return c.json({ error: 'Not found' }, 404)
  return new Response(null, { status: 204 })
})

export default photosApp
