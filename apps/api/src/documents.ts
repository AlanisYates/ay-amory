import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import { zipSync, type Zippable } from 'fflate'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { documentsRepository, isDocumentEntityType, isDocumentCategory } from './documents-repository'
import { generateDocumentKey, getDocumentStorage } from './document-storage'
import type { DocumentCategory, DocumentEntityType } from '@ay-armory/db'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'
const MAX_DOC_BYTES = 25 * 1024 * 1024 // 25 MB

const ALLOWED_DOC_MIME_TYPES = new Map<string, string>([
  ['application/pdf', 'pdf'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['application/octet-stream', 'bin'],
])

function detectDocumentMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return 'application/pdf'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}

function sanitizeFilename(raw: string): string {
  const base = path.basename(raw).replace(/[^\w.\- ()]/g, '_').trim()
  return base || 'document'
}

function filenameStem(raw: string): string {
  const safe = sanitizeFilename(raw)
  const stem = safe.replace(/\.[^.]+$/, '').trim()
  return stem || 'Document'
}

function extForMime(mime: string, originalFilename: string): string {
  if (mime === 'application/octet-stream') {
    const ext = path.extname(originalFilename).replace(/^\./, '').toLowerCase()
    return ext || 'bin'
  }
  return ALLOWED_DOC_MIME_TYPES.get(mime) ?? 'bin'
}

function parseDateInput(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const d = new Date(String(value))
  if (isNaN(d.getTime())) return undefined
  return d
}

function parseBooleanInput(value: unknown): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'boolean') return value
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  return undefined
}

function isEftFilename(name: string): boolean {
  return name.toLowerCase().endsWith('.eft')
}

const documentsApp = new Hono()

documentsApp.use('/*', jwt({ secret: JWT_SECRET, alg: 'HS256' }))

documentsApp.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

function getUserId(c: Context): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (c as any).get('jwtPayload').sub as number
}

function contentDisposition(filename: string, mimeType: string, download: boolean): string {
  const safe = sanitizeFilename(filename).replace(/"/g, "'")
  const disposition = download || mimeType === 'application/octet-stream' ? 'attachment' : 'inline'
  return `${disposition}; filename="${safe}"`
}

// GET /documents?entityType=...&entityId=...
documentsApp.get('/', async (c) => {
  const userId = getUserId(c)
  const entityType = c.req.query('entityType')
  let entityIdRaw = c.req.query('entityId')

  if (!isDocumentEntityType(entityType)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, user' }, 400)
  }
  if (entityType === 'user' && (entityIdRaw === undefined || entityIdRaw === '')) {
    entityIdRaw = String(userId)
  }
  const entityId = Number(entityIdRaw)
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }

  const owned = await documentsRepository.verifyEntityOwnership(userId, entityType, entityId)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  const rows = await documentsRepository.listDocuments(userId, entityType, entityId)
  return c.json(rows)
})

// GET /documents/all
documentsApp.get('/all', async (c) => {
  const userId = getUserId(c)
  const rows = await documentsRepository.listDocumentsForUser(userId)
  return c.json(rows)
})

// GET /documents/download?entityType=...&entityId=...
documentsApp.get('/download', async (c) => {
  const userId = getUserId(c)
  const entityType = c.req.query('entityType')
  let entityIdRaw = c.req.query('entityId')

  if (!isDocumentEntityType(entityType)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, user' }, 400)
  }
  if (entityType === 'user' && (entityIdRaw === undefined || entityIdRaw === '')) {
    entityIdRaw = String(userId)
  }
  const entityId = Number(entityIdRaw)
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }

  const owned = await documentsRepository.verifyEntityOwnership(userId, entityType, entityId)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  const rows = await documentsRepository.listDocuments(userId, entityType, entityId)
  if (rows.length === 0) return c.json({ error: 'No documents found for this item' }, 404)

  const storage = getDocumentStorage()
  const files: Zippable = {}
  let included = 0
  for (const row of rows) {
    const bytes = await storage.get(row.storageKey)
    if (!bytes) continue
    let name = sanitizeFilename(row.originalFilename)
    let dup = 2
    while (name in files) {
      const ext = path.extname(name)
      const stem = ext ? name.slice(0, -ext.length) : name
      name = `${stem}_${dup}${ext}`
      dup++
    }
    files[name] = [bytes, { level: 0 }]
    included++
  }
  if (included === 0) return c.json({ error: 'Document files missing from storage' }, 404)

  const archive = zipSync(files)
  const zipName = `${entityType}-${entityId}-documents.zip`
  return new Response(new Uint8Array(archive), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${zipName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

// POST /documents (multipart/form-data)
documentsApp.post('/', async (c) => {
  const userId = getUserId(c)
  const form = await c.req.formData()

  const entityTypeRaw = form.get('entityType')
  const entityIdRaw = form.get('entityId')
  const categoryRaw = form.get('category')
  const titleRaw = form.get('title')
  const fileRaw = form.get('file')
  const documentDateRaw = form.get('documentDate')
  const expiresAtRaw = form.get('expiresAt')
  const showInRangeWalletRaw = form.get('showInRangeWallet')
  const notesRaw = form.get('notes')

  if (!isDocumentEntityType(entityTypeRaw)) {
    return c.json({ error: 'entityType must be one of: weapon, accessory, user' }, 400)
  }
  const entityType = entityTypeRaw as DocumentEntityType
  const entityId =
    entityType === 'user' && (entityIdRaw === null || entityIdRaw === '')
      ? userId
      : Number(entityIdRaw)
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return c.json({ error: 'entityId must be a positive integer' }, 400)
  }
  if (!isDocumentCategory(categoryRaw)) {
    return c.json({ error: 'category is invalid' }, 400)
  }
  const category = categoryRaw as DocumentCategory

  const owned = await documentsRepository.verifyEntityOwnership(userId, entityType, entityId)
  if (!owned) return c.json({ error: 'Entity not found' }, 404)

  if (!(fileRaw instanceof File)) {
    return c.json({ error: 'file is required' }, 400)
  }

  const bytes = new Uint8Array(await fileRaw.arrayBuffer())
  if (bytes.byteLength === 0) return c.json({ error: 'file cannot be empty' }, 400)
  if (bytes.byteLength > MAX_DOC_BYTES) return c.json({ error: 'file exceeds 25 MB limit' }, 413)

  const detectedMime = detectDocumentMime(bytes)
  let mimeType = detectedMime
  let isEft = false
  if (!mimeType) {
    const isOctet = fileRaw.type === 'application/octet-stream' || fileRaw.type === ''
    if (isOctet && entityType === 'user' && category === 'eft_fingerprints' && isEftFilename(fileRaw.name)) {
      mimeType = 'application/octet-stream'
      isEft = true
    } else {
      return c.json({ error: 'Unsupported document format (expected PDF, JPEG, PNG, WebP, or .eft for EFT fingerprints)' }, 400)
    }
  }
  if (!ALLOWED_DOC_MIME_TYPES.has(mimeType)) {
    return c.json({ error: 'Unsupported document format' }, 400)
  }

  const originalFilename = sanitizeFilename(fileRaw.name || `document.${extForMime(mimeType, fileRaw.name || '')}`)
  const title = typeof titleRaw === 'string' && titleRaw.trim() ? titleRaw.trim() : filenameStem(originalFilename)

  const documentDate = parseDateInput(documentDateRaw)
  if (documentDate === undefined && documentDateRaw !== null && documentDateRaw !== undefined && documentDateRaw !== '') {
    return c.json({ error: 'Invalid documentDate' }, 400)
  }
  const expiresAt = parseDateInput(expiresAtRaw)
  if (expiresAt === undefined && expiresAtRaw !== null && expiresAtRaw !== undefined && expiresAtRaw !== '') {
    return c.json({ error: 'Invalid expiresAt' }, 400)
  }

  let showInRangeWallet = parseBooleanInput(showInRangeWalletRaw) ?? false
  if (category === 'eft_fingerprints' || category === 'passport_photo') {
    showInRangeWallet = false
  }
  // also disallow wallet for unknown sensitive binary just in case
  if (isEft) showInRangeWallet = false

  const notes = typeof notesRaw === 'string' && notesRaw.trim() ? notesRaw.trim() : null
  const ext = extForMime(mimeType, originalFilename)
  const storageKey = generateDocumentKey(userId, ext)
  const sha256 = createHash('sha256').update(bytes).digest('hex')

  const storage = getDocumentStorage()
  await storage.put(storageKey, bytes, mimeType)

  try {
    const created = await documentsRepository.createDocument({
      userId,
      entityType,
      entityId,
      category,
      title,
      originalFilename,
      storageKey,
      mimeType,
      sizeBytes: bytes.byteLength,
      sha256,
      documentDate: documentDate ?? null,
      expiresAt: expiresAt ?? null,
      showInRangeWallet,
      notes,
    })
    return c.json(created, 201)
  } catch (err) {
    await storage.delete(storageKey).catch(() => {})
    throw err
  }
})

// GET /documents/:id
documentsApp.get('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const doc = await documentsRepository.getDocument(id, userId)
  if (!doc) return c.json({ error: 'Not found' }, 404)

  const bytes = await getDocumentStorage().get(doc.storageKey)
  if (!bytes) return c.json({ error: 'Document file not found' }, 404)

  const download = c.req.query('download') === '1' || c.req.query('download') === 'true'
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': doc.mimeType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': contentDisposition(doc.originalFilename, doc.mimeType, download),
    },
  })
})

// PATCH /documents/:id
documentsApp.patch('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const existing = await documentsRepository.getDocument(id, userId)
  if (!existing) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json()
  const patch: any = {}

  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) return c.json({ error: 'title cannot be empty' }, 400)
    patch.title = body.title.trim()
  }
  if (body.category !== undefined) {
    if (!isDocumentCategory(body.category)) return c.json({ error: 'category is invalid' }, 400)
    patch.category = body.category
  }
  if (body.documentDate !== undefined) {
    const d = parseDateInput(body.documentDate)
    if (d === undefined && body.documentDate !== null && body.documentDate !== '') return c.json({ error: 'Invalid documentDate' }, 400)
    patch.documentDate = d ?? null
  }
  if (body.expiresAt !== undefined) {
    const d = parseDateInput(body.expiresAt)
    if (d === undefined && body.expiresAt !== null && body.expiresAt !== '') return c.json({ error: 'Invalid expiresAt' }, 400)
    patch.expiresAt = d ?? null
  }
  if (body.showInRangeWallet !== undefined) {
    const b = parseBooleanInput(body.showInRangeWallet)
    if (b === undefined) return c.json({ error: 'showInRangeWallet must be a boolean' }, 400)
    patch.showInRangeWallet = b
  }
  if (body.notes !== undefined) {
    patch.notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null
  }

  const finalCategory = (patch.category ?? existing.category) as DocumentCategory
  if (existing.mimeType === 'application/octet-stream' && finalCategory !== 'eft_fingerprints') {
    return c.json({ error: 'EFT fingerprint files must remain in category eft_fingerprints' }, 400)
  }
  if (
    existing.mimeType === 'application/octet-stream' ||
    finalCategory === 'eft_fingerprints' ||
    finalCategory === 'passport_photo'
  ) {
    patch.showInRangeWallet = false
  }

  const updated = await documentsRepository.updateDocument(id, userId, patch)
  if (!updated) return c.json({ error: 'Not found' }, 404)
  return c.json(updated)
})

// DELETE /documents/:id
documentsApp.delete('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404)

  const deleted = await documentsRepository.deleteDocument(id, userId)
  if (!deleted) return c.json({ error: 'Not found' }, 404)
  return new Response(null, { status: 204 })
})

export default documentsApp
