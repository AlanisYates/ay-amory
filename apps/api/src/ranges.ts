import { Hono, Context } from 'hono'
import { jwt } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import {
  rangesRepository,
  isRangeEnvironment,
  isRangeBarcodeFormat,
  isRangeBillingCycle,
  type CreateRangeInput,
  type UpdateRangeInput,
} from './ranges-repository'

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret'

const rangesApp = new Hono()

rangesApp.use('/*', jwt({ secret: JWT_SECRET, alg: 'HS256' }))

rangesApp.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

function getUserId(c: Context): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (c as any).get('jwtPayload').sub as number
}

function parseOptionalText(v: unknown): string | null | undefined {
  if (v === undefined) return undefined
  if (v === null) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

function parseOptionalDate(v: unknown): { ok: true; value: Date | null | undefined } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, value: undefined }
  if (v === null || v === '') return { ok: true, value: null }
  const d = new Date(String(v))
  if (Number.isNaN(d.getTime())) return { ok: false, error: 'Invalid date value' }
  return { ok: true, value: d }
}

function parseOptionalCents(v: unknown): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, value: undefined }
  if (v === null || v === '') return { ok: true, value: null }
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) return { ok: false, error: 'membershipCostCents must be a non-negative integer' }
  return { ok: true, value: n }
}

function parseRuleTags(v: unknown): { ok: true; value: string[] | undefined } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, value: undefined }
  if (!Array.isArray(v)) return { ok: false, error: 'ruleTags must be an array of strings' }
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of v) {
    if (typeof item !== 'string') return { ok: false, error: 'ruleTags must be an array of strings' }
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return { ok: true, value: out }
}

async function parseRangePayload(
  userId: number,
  body: Record<string, unknown>,
  requireName: boolean,
): Promise<{ ok: true; data: UpdateRangeInput } | { ok: false; status: 400; error: string }> {
  const data: UpdateRangeInput = {}

  if (body.name !== undefined || requireName) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return { ok: false, status: 400, error: 'name is required' }
    data.name = name
  }

  if (body.address !== undefined) data.address = parseOptionalText(body.address)
  if (body.phone !== undefined) data.phone = parseOptionalText(body.phone)

  if (body.environment !== undefined) {
    if (!isRangeEnvironment(body.environment)) {
      return { ok: false, status: 400, error: 'environment must be one of: indoor, outdoor, both' }
    }
    data.environment = body.environment
  }

  if (body.isHome !== undefined) {
    if (typeof body.isHome !== 'boolean') return { ok: false, status: 400, error: 'isHome must be a boolean' }
    data.isHome = body.isHome
  }

  if (body.ruleTags !== undefined) {
    const parsed = parseRuleTags(body.ruleTags)
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
    data.ruleTags = parsed.value
  }

  if (body.caliberLimits !== undefined) data.caliberLimits = parseOptionalText(body.caliberLimits)
  if (body.bookingUrl !== undefined) {
    const url = parseOptionalText(body.bookingUrl)
    if (url && !/^https?:\/\//i.test(url)) {
      return { ok: false, status: 400, error: 'bookingUrl must start with http:// or https://' }
    }
    data.bookingUrl = url
  }
  if (body.hours !== undefined) data.hours = parseOptionalText(body.hours)
  if (body.notes !== undefined) data.notes = parseOptionalText(body.notes)

  if (body.hasMembership !== undefined) {
    if (typeof body.hasMembership !== 'boolean') {
      return { ok: false, status: 400, error: 'hasMembership must be a boolean' }
    }
    data.hasMembership = body.hasMembership
  }

  if (body.membershipTier !== undefined) data.membershipTier = parseOptionalText(body.membershipTier)
  if (body.memberId !== undefined) data.memberId = parseOptionalText(body.memberId)
  if (body.barcodeValue !== undefined) data.barcodeValue = parseOptionalText(body.barcodeValue)

  if (body.barcodeFormat !== undefined) {
    if (!isRangeBarcodeFormat(body.barcodeFormat)) {
      return { ok: false, status: 400, error: 'barcodeFormat must be one of: code39, code128, qr' }
    }
    data.barcodeFormat = body.barcodeFormat
  }

  if (body.billingCycle !== undefined) {
    if (body.billingCycle === null || body.billingCycle === '') {
      data.billingCycle = null
    } else if (!isRangeBillingCycle(body.billingCycle)) {
      return { ok: false, status: 400, error: 'billingCycle must be one of: monthly, 6_month, annual, lifetime' }
    } else {
      data.billingCycle = body.billingCycle
    }
  }

  if (body.membershipCostCents !== undefined) {
    const parsed = parseOptionalCents(body.membershipCostCents)
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
    data.membershipCostCents = parsed.value
  }

  if (body.autoRenew !== undefined) {
    if (typeof body.autoRenew !== 'boolean') return { ok: false, status: 400, error: 'autoRenew must be a boolean' }
    data.autoRenew = body.autoRenew
  }

  if (body.renewalDate !== undefined) {
    const parsed = parseOptionalDate(body.renewalDate)
    if (!parsed.ok) return { ok: false, status: 400, error: 'renewalDate must be a valid ISO date' }
    data.renewalDate = parsed.value
  }

  if (body.waiverExpiresAt !== undefined) {
    const parsed = parseOptionalDate(body.waiverExpiresAt)
    if (!parsed.ok) return { ok: false, status: 400, error: 'waiverExpiresAt must be a valid ISO date' }
    data.waiverExpiresAt = parsed.value
  }

  if (body.perks !== undefined) data.perks = parseOptionalText(body.perks)

  if (body.cardPhotoDocumentId !== undefined) {
    if (body.cardPhotoDocumentId === null || body.cardPhotoDocumentId === '') {
      data.cardPhotoDocumentId = null
    } else {
      const docId = Number(body.cardPhotoDocumentId)
      if (!Number.isInteger(docId) || docId <= 0) {
        return { ok: false, status: 400, error: 'cardPhotoDocumentId must be a positive integer or null' }
      }
      const owned = await rangesRepository.verifyDocumentOwnership(userId, docId)
      if (!owned) {
        return { ok: false, status: 400, error: 'cardPhotoDocumentId does not refer to a document you own' }
      }
      data.cardPhotoDocumentId = docId
    }
  }

  return { ok: true, data }
}

// GET /ranges
rangesApp.get('/', async (c) => {
  const userId = getUserId(c)
  const rows = await rangesRepository.listRanges(userId)
  return c.json(rows)
})

// GET /ranges/:id
rangesApp.get('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid range id' }, 400)
  const row = await rangesRepository.getRange(id, userId)
  if (!row) return c.json({ error: 'Not found' }, 404)
  return c.json(row)
})

// POST /ranges
rangesApp.post('/', async (c) => {
  const userId = getUserId(c)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const parsed = await parseRangePayload(userId, body, true)
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status)
  const created = await rangesRepository.createRange({
    userId,
    ...(parsed.data as Omit<CreateRangeInput, 'userId'>),
  })
  return c.json(created, 201)
})

// PATCH /ranges/:id
rangesApp.patch('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid range id' }, 400)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const parsed = await parseRangePayload(userId, body, false)
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status)
  const updated = await rangesRepository.updateRange(id, userId, parsed.data)
  if (!updated) return c.json({ error: 'Not found' }, 404)
  return c.json(updated)
})

// DELETE /ranges/:id
rangesApp.delete('/:id', async (c) => {
  const userId = getUserId(c)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid range id' }, 400)
  const deleted = await rangesRepository.deleteRange(id, userId)
  if (!deleted) return c.json({ error: 'Not found' }, 404)
  return new Response(null, { status: 204 })
})

export default rangesApp
