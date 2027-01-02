// Client-side Target Alignment & Illumination-Invariant Shot-Hole Diffing
// Runs 100% in the browser via @techstark/opencv-js (WASM), with zero server compute.

export type DiffMode = 'auto' | 'paper' | 'splatter'

export interface DetectedHole {
  id: string
  /** Normalized coordinates (0..1) in canonical aligned target space */
  x: number
  y: number
  /** Normalized radius (relative to canonical width) */
  r: number
  /** Raw blob area in canonical pixels */
  area: number
  /** Peak diff intensity (0..1) */
  score: number
  /** 1-based string index this hole first appeared in */
  stringIndex: number
  /** True if user manually added this hole */
  manual: boolean
  /** True if blob is noticeably larger than a single hole (possible stacked/torn multi-hit) */
  multiHit: boolean
}

export interface NormalizedROI {
  /** Normalized 0..1 coordinates in canonical target space */
  x: number
  y: number
  w: number
  h: number
}

export interface DiffOptions {
  /** 0 (strict, fewer detections) to 100 (sensitive, catches tiny/faint holes). Default: 55 */
  sensitivity?: number
  /** 'paper' looks for new darker holes; 'splatter' looks for any local contrast/color shift */
  mode?: DiffMode
  /** Minimum hole diameter in canonical px (on 850px-wide canonical target). Default: 5 */
  minDiameterPx?: number
  /** Maximum hole diameter in canonical px. Default: 90 */
  maxDiameterPx?: number
  /** Edge / movement tolerance radius in canonical px (1..7, default 3). Higher ignores more alignment jitter. */
  edgeGuardPx?: number
  /** Optional focus areas (ROIs) to ignore background/edge movement; supports multiple zones */
  rois?: NormalizedROI[]
}

export interface BaselineResult {
  canonicalImage: ImageData
  width: number
  height: number
  usedPaperQuad: boolean
  usedBlueTape?: boolean
  processingMs: number
}

export interface StringDiffResult {
  alignedImage: ImageData
  diffHeatmap: ImageData
  newHoles: DetectedHole[]
  alignmentMethod: string
  rotationDeg: number
  processingMs: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CV = any

let cvPromise: Promise<CV> | null = null

export async function loadOpenCV(): Promise<CV> {
  if (cvPromise) return cvPromise
  cvPromise = (async () => {
    const mod = await import('@techstark/opencv-js')
    const raw: CV = mod.default ?? mod
    // @techstark/opencv-js v5 may export a Promise, a factory function, or an already-initialized Module
    if (raw && typeof raw.then === 'function') {
      return await raw
    }
    if (typeof raw === 'function') {
      const instance = await raw()
      return instance
    }
    if (raw && typeof raw.Mat === 'function') {
      return raw
    }
    return await new Promise<CV>((resolve) => {
      raw.onRuntimeInitialized = () => resolve(raw)
    })
  })()
  return cvPromise
}

function makeImageData(data: Uint8ClampedArray, width: number, height: number): ImageData {
  if (typeof ImageData !== 'undefined') {
    return new ImageData(new Uint8ClampedArray(data), width, height)
  }
  // Node.js fallback for headless testing
  return { data: new Uint8ClampedArray(data), width, height, colorSpace: 'srgb' } as ImageData
}

function imageDataToMat(cv: CV, img: ImageData) {
  const mat = new cv.Mat(img.height, img.width, cv.CV_8UC4)
  mat.data.set(img.data)
  return mat
}

function matToImageData(cv: CV, mat: CV): ImageData {
  let rgba = mat
  let created = false
  if (mat.channels() === 1) {
    rgba = new cv.Mat()
    cv.cvtColor(mat, rgba, cv.COLOR_GRAY2RGBA)
    created = true
  } else if (mat.channels() === 3) {
    rgba = new cv.Mat()
    cv.cvtColor(mat, rgba, cv.COLOR_RGB2RGBA)
    created = true
  }
  const out = makeImageData(rgba.data, rgba.cols, rgba.rows)
  if (created) rgba.delete()
  return out
}

function resizeMaxDim(cv: CV, src: CV, maxDim: number) {
  const scale = Math.min(1, maxDim / Math.max(src.cols, src.rows))
  if (scale >= 0.999) return src.clone()
  const dst = new cv.Mat()
  cv.resize(src, dst, new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale)), 0, 0, cv.INTER_AREA)
  return dst
}

function rotateMat(cv: CV, src: CV, deg: number) {
  const dst = new cv.Mat()
  if (deg === 0) {
    src.copyTo(dst)
  } else if (deg === 90) {
    cv.rotate(src, dst, cv.ROTATE_90_CLOCKWISE)
  } else if (deg === 180) {
    cv.rotate(src, dst, cv.ROTATE_180)
  } else if (deg === 270) {
    cv.rotate(src, dst, cv.ROTATE_90_COUNTERCLOCKWISE)
  } else {
    src.copyTo(dst)
  }
  return dst
}

interface Point2D {
  x: number
  y: number
}

/** Order 4 corners as [TL, TR, BR, BL] */
function orderQuadCorners(pts: Point2D[]): [Point2D, Point2D, Point2D, Point2D] {
  const sortedBySum = [...pts].sort((a, b) => (a.x + a.y) - (b.x + b.y))
  const tl = sortedBySum[0]
  const br = sortedBySum[3]
  const remaining = [sortedBySum[1], sortedBySum[2]]
  const sortedByDiff = remaining.sort((a, b) => (a.y - a.x) - (b.y - b.x))
  const tr = sortedByDiff[0]
  const bl = sortedByDiff[1]
  return [tl, tr, br, bl]
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function findQuadFromBinaryMask(
  cv: CV,
  mask: CV,
  imgW: number,
  imgH: number,
): [Point2D, Point2D, Point2D, Point2D] | null {
  const closed = new cv.Mat()
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(11, 11))

  try {
    cv.morphologyEx(mask, closed, cv.MORPH_CLOSE, kernel)
    cv.morphologyEx(closed, closed, cv.MORPH_OPEN, kernel)
    cv.findContours(closed, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)

    const imgArea = imgW * imgH
    let bestQuad: [Point2D, Point2D, Point2D, Point2D] | null = null
    let bestArea = 0

    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i)
      const area = cv.contourArea(cnt)
      if (area < imgArea * 0.15 || area > imgArea * 0.96) {
        cnt.delete()
        continue
      }

      const hull = new cv.Mat()
      cv.convexHull(cnt, hull, false, true)
      const hullArea = cv.contourArea(hull)
      const peri = cv.arcLength(hull, true)

      let pts: Point2D[] | null = null
      // Try progressively slightly looser epsilons in case a corner has slight curl/shadow
      for (const eps of [0.025, 0.04, 0.06]) {
        const approx = new cv.Mat()
        cv.approxPolyDP(hull, approx, eps * peri, true)
        if (approx.rows === 4) {
          pts = []
          for (let r = 0; r < 4; r++) {
            pts.push({ x: approx.data32S[r * 2], y: approx.data32S[r * 2 + 1] })
          }
          approx.delete()
          break
        }
        approx.delete()
      }

      hull.delete()
      cnt.delete()

      if (pts && hullArea > bestArea) {
        const ordered = orderQuadCorners(pts)
        const wTop = dist(ordered[0], ordered[1])
        const wBot = dist(ordered[3], ordered[2])
        const hLeft = dist(ordered[0], ordered[3])
        const hRight = dist(ordered[1], ordered[2])
        const avgW = (wTop + wBot) / 2
        const avgH = (hLeft + hRight) / 2
        const ar = avgW / Math.max(1, avgH)
        // Verify quad is roughly rectangular (not a weird wedge)
        const rectangularity = hullArea / Math.max(1, avgW * avgH)
        if (ar > 0.45 && ar < 2.2 && rectangularity > 0.82 && rectangularity < 1.18) {
          const margin = 4
          const touchesBorder = ordered.filter(
            (p) => p.x <= margin || p.y <= margin || p.x >= imgW - margin || p.y >= imgH - margin,
          ).length
          if (touchesBorder <= 1) {
            bestArea = hullArea
            bestQuad = ordered
          }
        }
      }
    }

    return bestQuad
  } finally {
    closed.delete()
    contours.delete()
    hierarchy.delete()
    kernel.delete()
  }
}

/**
 * Detect 4 blue painter's tape corner markers on a target.
 * Evaluates all 4-combinations of the largest blue blobs and picks the most rectangular,
 * largest quad — ignoring stray blue objects (like a tape roll sitting on the bench).
 */
function buildBlueTapeMask(cv: CV, rgba: CV): CV {
  const rows = rgba.rows
  const cols = rgba.cols
  const mask = new cv.Mat.zeros(rows, cols, cv.CV_8UC1)
  const src = rgba.data
  const dst = mask.data
  const total = rows * cols
  for (let i = 0; i < total; i++) {
    const p = i * 4
    const r = src[p]
    const g = src[p + 1]
    const b = src[p + 2]
    // Blue painter's tape: exposure-invariant chroma ratio so dim/shadowed indoor lanes
    // (where b drops to 20..45) still lock cleanly while neutral gray shadows stay rejected.
    if (b >= 18 && b - r >= 10 && b - g >= 5) {
      const minC = r < g ? r : g
      if ((b - minC) * 100 >= b * 32) {
        dst[i] = 255
      }
    }
  }
  return mask
}

function quadAreaShoelace(q: [Point2D, Point2D, Point2D, Point2D]): number {
  let s = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) * 0.5
}

function detectBlueTapeQuad(cv: CV, rgba: CV): [Point2D, Point2D, Point2D, Point2D] | null {
  const imgW = rgba.cols
  const imgH = rgba.rows
  const imgArea = imgW * imgH

  const rawMask = buildBlueTapeMask(cv, rgba)
  const openK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3))
  const closeK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9))
  const cleaned = new cv.Mat()
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()

  try {
    cv.morphologyEx(rawMask, cleaned, cv.MORPH_OPEN, openK)
    cv.morphologyEx(cleaned, cleaned, cv.MORPH_CLOSE, closeK)
    cv.findContours(cleaned, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)

    const blobs: { x: number; y: number; area: number }[] = []
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i)
      const area = cv.contourArea(cnt)
      if (area >= imgArea * 0.0002 && area <= imgArea * 0.04) {
        const m = cv.moments(cnt)
        if (m.m00 > 0) {
          blobs.push({ x: m.m10 / m.m00, y: m.m01 / m.m00, area })
        }
      }
      cnt.delete()
    }

    if (blobs.length < 4) return null

    // Keep top 8 largest candidate blobs
    blobs.sort((a, b) => b.area - a.area)
    const top = blobs.slice(0, 8)

    let bestQuad: [Point2D, Point2D, Point2D, Point2D] | null = null
    let bestScore = 0

    for (let a = 0; a < top.length - 3; a++) {
      for (let b = a + 1; b < top.length - 2; b++) {
        for (let c = b + 1; c < top.length - 1; c++) {
          for (let d = c + 1; d < top.length; d++) {
            const ordered = orderQuadCorners([top[a], top[b], top[c], top[d]])
            const wTop = dist(ordered[0], ordered[1])
            const wBot = dist(ordered[3], ordered[2])
            const hLeft = dist(ordered[0], ordered[3])
            const hRight = dist(ordered[1], ordered[2])
            const avgW = (wTop + wBot) / 2
            const avgH = (hLeft + hRight) / 2
            if (avgW < imgW * 0.2 || avgH < imgH * 0.2) continue

            const wRatio = Math.min(wTop, wBot) / Math.max(1, Math.max(wTop, wBot))
            const hRatio = Math.min(hLeft, hRight) / Math.max(1, Math.max(hLeft, hRight))
            if (wRatio < 0.72 || hRatio < 0.72) continue

            const ar = avgW / Math.max(1, avgH)
            if (ar < 0.42 || ar > 2.2) continue

            const area = quadAreaShoelace(ordered)
            if (area < imgArea * 0.12) continue

            const rect = area / Math.max(1, avgW * avgH)
            if (rect < 0.88 || rect > 1.12) continue

            // Reject skewed quads where a stray bench object pulls one corner far out of level
            const topTilt = Math.abs(ordered[0].y - ordered[1].y) / Math.max(1, avgW)
            const botTilt = Math.abs(ordered[3].y - ordered[2].y) / Math.max(1, avgW)
            if (topTilt > 0.16 || botTilt > 0.16) continue

            // Prefer cleanly rectangular quads with balanced opposite sides and similar marker areas
            const areas = [top[a].area, top[b].area, top[c].area, top[d].area]
            const sizeBalance = Math.min(...areas) / Math.max(1, Math.max(...areas))
            const rectQuality = 1 - Math.abs(1 - rect)
            const score = area * Math.pow(rectQuality, 3) * wRatio * hRatio * (0.5 + 0.5 * sizeBalance)
            if (score > bestScore) {
              bestScore = score
              bestQuad = ordered
            }
          }
        }
      }
    }

    return bestQuad
  } finally {
    rawMask.delete()
    openK.delete()
    closeK.delete()
    cleaned.delete()
    contours.delete()
    hierarchy.delete()
  }
}

/**
 * Attempt to detect a rectangular paper sheet against a colored or darker background.
 * Uses shadow-resistant HSV low-saturation mask first (white/neutral paper stays low-saturation
 * even in deep shadow), then grayscale Otsu, then Canny edge contour fallback for light walls.
 */
function detectPaperQuad(cv: CV, rgba: CV): [Point2D, Point2D, Point2D, Point2D] | null {
  const rgb = new cv.Mat()
  const hsv = new cv.Mat()
  const channels = new cv.MatVector()
  const lowSat = new cv.Mat()
  const notBlack = new cv.Mat()
  const hsvMask = new cv.Mat()

  try {
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB)
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV)
    cv.split(hsv, channels)
    const sat = channels.get(1)
    const val = channels.get(2)

    // White/tan paper has low saturation even in heavy shadow, and isn't pitch black
    cv.threshold(sat, lowSat, 52, 255, cv.THRESH_BINARY_INV)
    cv.threshold(val, notBlack, 55, 255, cv.THRESH_BINARY)
    cv.bitwise_and(lowSat, notBlack, hsvMask)

    sat.delete()
    val.delete()

    const quadFromHsv = findQuadFromBinaryMask(cv, hsvMask, rgba.cols, rgba.rows)
    if (quadFromHsv) return quadFromHsv
  } finally {
    rgb.delete()
    hsv.delete()
    channels.delete()
    lowSat.delete()
    notBlack.delete()
    hsvMask.delete()
  }

  // Fallback 1: grayscale Otsu (e.g. white paper against a neutral dark gray/black range backstop)
  const gray = new cv.Mat()
  const blurred = new cv.Mat()
  const thresh = new cv.Mat()
  try {
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, blurred, new cv.Size(7, 7), 0)
    cv.threshold(blurred, thresh, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)
    const quadFromOtsu = findQuadFromBinaryMask(cv, thresh, rgba.cols, rgba.rows)
    if (quadFromOtsu) return quadFromOtsu
  } finally {
    gray.delete()
    blurred.delete()
    thresh.delete()
  }

  // Fallback 2: Canny edge contour (catches hanging paper sheets against light indoor walls)
  const g2 = new cv.Mat()
  const b2 = new cv.Mat()
  const edges = new cv.Mat()
  const dilK = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))
  try {
    cv.cvtColor(rgba, g2, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(g2, b2, new cv.Size(5, 5), 0)
    cv.Canny(b2, edges, 28, 95)
    cv.dilate(edges, edges, dilK)
    return findQuadFromBinaryMask(cv, edges, rgba.cols, rgba.rows)
  } finally {
    g2.delete()
    b2.delete()
    edges.delete()
    dilK.delete()
  }
}

const BLUE_TAPE_PAD_X = 0.045
const BLUE_TAPE_PAD_Y = 0.03

function warpQuadToRect(
  cv: CV,
  src: CV,
  quad: [Point2D, Point2D, Point2D, Point2D],
  outW: number,
  outH: number,
  padXFrac = 0,
  padYFrac = 0,
) {
  const padX = outW * padXFrac
  const padY = outH * padYFrac
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
    quad[0].x, quad[0].y,
    quad[1].x, quad[1].y,
    quad[2].x, quad[2].y,
    quad[3].x, quad[3].y,
  ])
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
    padX, padY,
    outW - 1 - padX, padY,
    outW - 1 - padX, outH - 1 - padY,
    padX, outH - 1 - padY,
  ])
  const H = cv.getPerspectiveTransform(srcPts, dstPts)
  const warped = new cv.Mat()
  cv.warpPerspective(src, warped, H, new cv.Size(outW, outH), cv.INTER_LINEAR, cv.BORDER_REPLICATE)
  srcPts.delete()
  dstPts.delete()
  H.delete()
  return warped
}

/**
 * Compute illumination-normalized float32 grayscale (shadows removed via flat-field division).
 * Returns CV_32FC1 with background ~1.0 and dark ink/holes < 1.0.
 */
function computeFlatFieldNorm(cv: CV, rgba: CV, blurKSize = 61) {
  const gray = new cv.Mat()
  const f32 = new cv.Mat()
  const blur = new cv.Mat()
  const num = new cv.Mat()
  const den = new cv.Mat()
  const norm = new cv.Mat()
  const ones = new cv.Mat(rgba.rows, rgba.cols, cv.CV_32FC1, new cv.Scalar(8.0))

  try {
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)
    gray.convertTo(f32, cv.CV_32FC1)
    const k = blurKSize % 2 === 0 ? blurKSize + 1 : blurKSize
    cv.GaussianBlur(f32, blur, new cv.Size(k, k), 0)
    cv.add(f32, ones, num)
    cv.add(blur, ones, den)
    cv.divide(num, den, norm)
    return norm
  } finally {
    gray.delete()
    f32.delete()
    blur.delete()
    num.delete()
    den.delete()
    ones.delete()
  }
}

/**
 * Extract ink/hole-only signal from flat-field normalized image (white paper -> 0, dark lines/holes -> positive).
 */
function extractInkSignal(cv: CV, norm: CV) {
  const ones = new cv.Mat(norm.rows, norm.cols, cv.CV_32FC1, new cv.Scalar(1.0))
  const zeros = new cv.Mat(norm.rows, norm.cols, cv.CV_32FC1, new cv.Scalar(0.0))
  const ink = new cv.Mat()
  try {
    cv.subtract(ones, norm, ink)
    cv.max(ink, zeros, ink)
    return ink
  } finally {
    ones.delete()
    zeros.delete()
  }
}

/**
 * Normalized cross-correlation score between two flat-field-normalized images (higher = better match).
 * Uses ink/hole-only contrast at 360px width so faint header text and previous holes break 180-deg symmetry.
 */
function computeAlignmentScore(cv: CV, refNorm: CV, candRgba: CV): number {
  const candNorm = computeFlatFieldNorm(cv, candRgba, 45)
  const refInk = extractInkSignal(cv, refNorm)
  const candInk = extractInkSignal(cv, candNorm)
  const w = 360
  const h = Math.round((refNorm.rows / refNorm.cols) * w)
  const rSmall = new cv.Mat()
  const cSmall = new cv.Mat()
  const res = new cv.Mat()

  try {
    cv.resize(refInk, rSmall, new cv.Size(w, h), 0, 0, cv.INTER_AREA)
    cv.resize(candInk, cSmall, new cv.Size(w, h), 0, 0, cv.INTER_AREA)
    const mx = Math.round(w * 0.04)
    const my = Math.round(h * 0.04)
    const roi = new cv.Rect(mx, my, w - 2 * mx, h - 2 * my)
    const rCrop = rSmall.roi(roi)
    const cCrop = cSmall.roi(roi)
    cv.matchTemplate(cCrop, rCrop, res, cv.TM_CCOEFF_NORMED)
    const score = res.floatAt(0, 0)
    rCrop.delete()
    cCrop.delete()
    return Number.isFinite(score) ? score : -1
  } finally {
    candNorm.delete()
    refInk.delete()
    candInk.delete()
    rSmall.delete()
    cSmall.delete()
    res.delete()
  }
}

/** Build a binary CV_8UC1 mask covering the union of all Focus Areas (optionally padded). */
function buildRoisMask(
  cv: CV,
  rows: number,
  cols: number,
  rois: NormalizedROI[] | undefined,
  pad = 0,
): CV | null {
  const valid = (rois ?? []).filter((r) => r.w > 0.02 && r.h > 0.02)
  if (valid.length === 0) return null
  const m = new cv.Mat.zeros(rows, cols, cv.CV_8UC1)
  for (const roi of valid) {
    const x1 = Math.max(0, Math.round((roi.x - pad) * cols))
    const y1 = Math.max(0, Math.round((roi.y - pad) * rows))
    const x2 = Math.min(cols, Math.round((roi.x + roi.w + pad) * cols))
    const y2 = Math.min(rows, Math.round((roi.y + roi.h + pad) * rows))
    cv.rectangle(m, new cv.Point(x1, y1), new cv.Point(x2, y2), new cv.Scalar(255), -1)
  }
  return m
}

/**
 * Sub-pixel ECC refinement (intensity-based affine alignment).
 * Tightens residual 2-6px alignment drift even on low-texture targets (like blank steel silhouettes).
 */
function tryEccRefine(
  cv: CV,
  refRgba: CV,
  srcRgba: CV,
  rois?: NormalizedROI[],
): CV | null {
  const scale = Math.min(1, 380 / Math.max(refRgba.cols, refRgba.rows))
  const sw = Math.round(refRgba.cols * scale)
  const sh = Math.round(refRgba.rows * scale)

  const refNorm = computeFlatFieldNorm(cv, refRgba, 45)
  const srcNorm = computeFlatFieldNorm(cv, srcRgba, 45)
  const refSmall = new cv.Mat()
  const srcSmall = new cv.Mat()
  const warpMat = cv.Mat.eye(2, 3, cv.CV_32FC1)
  const maskSmall = buildRoisMask(cv, sh, sw, rois, 0.06) ?? new cv.Mat()

  try {
    cv.resize(refNorm, refSmall, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA)
    cv.resize(srcNorm, srcSmall, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA)

    const criteria = new cv.TermCriteria(cv.TermCriteria_COUNT | cv.TermCriteria_EPS, 30, 1e-3)
    cv.findTransformECC(refSmall, srcSmall, warpMat, cv.MOTION_AFFINE, criteria, maskSmall, 5)

    // Scale translation back to full resolution
    const a00 = warpMat.floatAt(0, 0)
    const a01 = warpMat.floatAt(0, 1)
    const tx = warpMat.floatAt(0, 2) / scale
    const a10 = warpMat.floatAt(1, 0)
    const a11 = warpMat.floatAt(1, 1)
    const ty = warpMat.floatAt(1, 2) / scale

    // Guardrail: only accept subtle refinements (< 5% corner shift, scale within 0.94..1.06)
    if (
      !Number.isFinite(tx) ||
      !Number.isFinite(ty) ||
      Math.hypot(tx, ty) > Math.max(refRgba.cols, refRgba.rows) * 0.05 ||
      Math.abs(a00 - 1) > 0.06 ||
      Math.abs(a11 - 1) > 0.06 ||
      Math.abs(a01) > 0.06 ||
      Math.abs(a10) > 0.06
    ) {
      return null
    }

    const fullWarp = cv.matFromArray(2, 3, cv.CV_32FC1, [a00, a01, tx, a10, a11, ty])
    const warped = new cv.Mat()
    cv.warpAffine(
      srcRgba,
      warped,
      fullWarp,
      new cv.Size(refRgba.cols, refRgba.rows),
      cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
      cv.BORDER_REPLICATE,
    )
    fullWarp.delete()
    return warped
  } catch {
    return null
  } finally {
    refNorm.delete()
    srcNorm.delete()
    refSmall.delete()
    srcSmall.delete()
    warpMat.delete()
    maskSmall.delete()
  }
}

/**
 * Try ORB feature matching + RANSAC homography to align `srcRgba` onto `refRgba`.
 * Returns warped Mat and inlier count if a well-conditioned homography is found, else null.
 */
function tryOrbAlign(
  cv: CV,
  refRgba: CV,
  srcRgba: CV,
  maxShiftFraction = 0.35,
  rois?: NormalizedROI[],
): { warped: CV; inliers: number } | null {
  const refNorm = computeFlatFieldNorm(cv, refRgba, 45)
  const srcNorm = computeFlatFieldNorm(cv, srcRgba, 45)
  const refU8 = new cv.Mat()
  const srcU8 = new cv.Mat()
  const orb = new cv.ORB(1200)
  const kp1 = new cv.KeyPointVector()
  const kp2 = new cv.KeyPointVector()
  const desc1 = new cv.Mat()
  const desc2 = new cv.Mat()
  const mask1 = buildRoisMask(cv, refRgba.rows, refRgba.cols, rois, 0.08) ?? new cv.Mat()
  const mask2 = new cv.Mat()

  try {
    // Convert flat-field normalized image (~0.5..1.2) to high-contrast 8-bit so shadows don't create fake keypoints
    refNorm.convertTo(refU8, cv.CV_8UC1, 200, 0)
    srcNorm.convertTo(srcU8, cv.CV_8UC1, 200, 0)

    orb.detectAndCompute(refU8, mask1, kp1, desc1)
    orb.detectAndCompute(srcU8, mask2, kp2, desc2)

    if (desc1.rows < 15 || desc2.rows < 15) return null

    const bf = new cv.BFMatcher(cv.NORM_HAMMING, false)
    const knnMatches = new cv.DMatchVectorVector()
    bf.knnMatch(desc2, desc1, knnMatches, 2)

    const goodSrc: number[] = []
    const goodDst: number[] = []
    for (let i = 0; i < knnMatches.size(); i++) {
      const m = knnMatches.get(i)
      if (m.size() >= 2) {
        const m0 = m.get(0)
        const m1 = m.get(1)
        if (m0.distance < 0.78 * m1.distance) {
          const ptSrc = kp2.get(m0.queryIdx).pt
          const ptDst = kp1.get(m0.trainIdx).pt
          goodSrc.push(ptSrc.x, ptSrc.y)
          goodDst.push(ptDst.x, ptDst.y)
        }
      }
      m.delete()
    }
    knnMatches.delete()
    bf.delete()

    const count = goodSrc.length / 2
    if (count < 12) return null

    const srcMat = cv.matFromArray(count, 1, cv.CV_32FC2, goodSrc)
    const dstMat = cv.matFromArray(count, 1, cv.CV_32FC2, goodDst)
    const inlierMask = new cv.Mat()
    const H = cv.findHomography(srcMat, dstMat, cv.RANSAC, 5.0, inlierMask)

    let inliers = 0
    for (let i = 0; i < inlierMask.rows; i++) {
      if (inlierMask.ucharAt(i, 0) > 0) inliers++
    }

    srcMat.delete()
    dstMat.delete()
    inlierMask.delete()

    if (H.empty() || inliers < 12) {
      H.delete()
      return null
    }

    // Validate homography isn't wildly distorted (check where the 4 corners land)
    const w = srcRgba.cols
    const h = srcRgba.rows
    const corners = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ]
    const hData = H.data64F
    const maxShift = Math.max(refRgba.cols, refRgba.rows) * maxShiftFraction
    let valid = true
    for (const [cx, cy] of corners) {
      const denom = hData[6] * cx + hData[7] * cy + hData[8]
      if (Math.abs(denom) < 1e-4) {
        valid = false
        break
      }
      const nx = (hData[0] * cx + hData[1] * cy + hData[2]) / denom
      const ny = (hData[3] * cx + hData[4] * cy + hData[5]) / denom
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || Math.hypot(nx - cx, ny - cy) > maxShift) {
        valid = false
        break
      }
    }

    if (!valid) {
      H.delete()
      return null
    }

    const warped = new cv.Mat()
    cv.warpPerspective(srcRgba, warped, H, new cv.Size(refRgba.cols, refRgba.rows), cv.INTER_LINEAR, cv.BORDER_REPLICATE)
    H.delete()
    return { warped, inliers }
  } finally {
    refNorm.delete()
    srcNorm.delete()
    refU8.delete()
    srcU8.delete()
    orb.delete()
    kp1.delete()
    kp2.delete()
    desc1.delete()
    desc2.delete()
    mask1.delete()
    mask2.delete()
  }
}

/**
 * Prepare Baseline (Photo 0): detects paper sheet if visible and warps it to a clean canonical rectangle.
 */
export async function prepareBaseline(rawImage: ImageData, canonicalWidth = 850): Promise<BaselineResult> {
  const t0 = performance.now()
  const cv = await loadOpenCV()
  const srcFull = imageDataToMat(cv, rawImage)
  const src = resizeMaxDim(cv, srcFull, 1200)
  srcFull.delete()

  try {
    // Strategy 0: 4 blue painter's tape corner markers (highest precision!)
    const blueQuad = detectBlueTapeQuad(cv, src)
    const quad = blueQuad ?? detectPaperQuad(cv, src)
    if (quad) {
      const wAvg = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2
      const hAvg = (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2
      const padXFrac = blueQuad ? BLUE_TAPE_PAD_X : 0
      const padYFrac = blueQuad ? BLUE_TAPE_PAD_Y : 0
      const outW = canonicalWidth
      const innerW = outW * (1 - 2 * padXFrac)
      const innerH = innerW * (hAvg / Math.max(1, wAvg))
      const outH = Math.round(innerH / (1 - 2 * padYFrac))
      const warped = warpQuadToRect(cv, src, quad, outW, outH, padXFrac, padYFrac)
      const canonicalImage = matToImageData(cv, warped)
      warped.delete()
      return {
        canonicalImage,
        width: outW,
        height: outH,
        usedPaperQuad: true,
        usedBlueTape: Boolean(blueQuad),
        processingMs: Math.round(performance.now() - t0),
      }
    }

    // No distinct paper edges (e.g. zoomed-in range target): resize to canonical width
    const outW = canonicalWidth
    const outH = Math.round(outW * (src.rows / src.cols))
    const resized = new cv.Mat()
    cv.resize(src, resized, new cv.Size(outW, outH), 0, 0, cv.INTER_AREA)
    const canonicalImage = matToImageData(cv, resized)
    resized.delete()
    return {
      canonicalImage,
      width: outW,
      height: outH,
      usedPaperQuad: false,
      processingMs: Math.round(performance.now() - t0),
    }
  } finally {
    src.delete()
  }
}

/**
 * Align a new string photo to the canonical baseline/previous image,
 * then run illumination-invariant diffing to detect NEW holes.
 */
export async function alignAndDiffString(
  baselineCanonical: ImageData,
  prevAligned: ImageData,
  currRaw: ImageData,
  stringIndex: number,
  existingHoles: DetectedHole[],
  options: DiffOptions = {},
): Promise<StringDiffResult> {
  const t0 = performance.now()
  const cv = await loadOpenCV()

  const baseMat = imageDataToMat(cv, baselineCanonical)
  const prevMat = imageDataToMat(cv, prevAligned)
  const currFull = imageDataToMat(cv, currRaw)
  const currSmall = resizeMaxDim(cv, currFull, 1200)
  currFull.delete()

  const outW = baseMat.cols
  const outH = baseMat.rows
  const targetAr = outW / Math.max(1, outH)
  // Match orientation against prevMat (which includes all previous strings' holes + target markings!)
  const refNorm = computeFlatFieldNorm(cv, prevMat, 45)

  let alignedMat: CV | null = null
  let alignmentMethod: StringDiffResult['alignmentMethod'] = 'fallback-resize'
  let bestRotation = 0

  try {
    // Strategy 0: 4-corner blue painter's tape lock (sub-pixel perspective lock)
    // Strategy 1: Paper-quad detection + aspect-ratio-aware orientation match
    const blueQuad = detectBlueTapeQuad(cv, currSmall)
    const quad = blueQuad ?? detectPaperQuad(cv, currSmall)
    const quadLabel = blueQuad ? 'blue-tape' : 'paper-quad'
    if (quad) {
      let bestMat: CV | null = null
      let bestScore = -2
      let bestRawScore = -2

      // Try all 4 corner rotations, skipping ones that severely distort aspect ratio
      for (let shift = 0; shift < 4; shift++) {
        const rotQuad: [Point2D, Point2D, Point2D, Point2D] = [
          quad[shift % 4],
          quad[(shift + 1) % 4],
          quad[(shift + 2) % 4],
          quad[(shift + 3) % 4],
        ]
        const wSrc = (dist(rotQuad[0], rotQuad[1]) + dist(rotQuad[3], rotQuad[2])) / 2
        const hSrc = (dist(rotQuad[0], rotQuad[3]) + dist(rotQuad[1], rotQuad[2])) / 2
        const candAr = wSrc / Math.max(1, hSrc)
        // Skip rotations that would squish portrait into landscape or vice versa
        if (Math.abs(candAr - targetAr) / targetAr > 0.25) continue

        const cand = warpQuadToRect(
          cv,
          currSmall,
          rotQuad,
          outW,
          outH,
          blueQuad ? BLUE_TAPE_PAD_X : 0,
          blueQuad ? BLUE_TAPE_PAD_Y : 0,
        )
        const rawScore = computeAlignmentScore(cv, refNorm, cand)
        // Small tie-breaker for upright (shift=0) on symmetric 4-bullseye targets
        const score = rawScore + (shift === 0 ? 0.03 : 0)
        if (score > bestScore) {
          if (bestMat) bestMat.delete()
          bestMat = cand
          bestScore = score
          bestRawScore = rawScore
          bestRotation = shift * 90
        } else {
          cand.delete()
        }
      }

      if (bestMat) {
        alignedMat = bestMat
        alignmentMethod = quadLabel

        // ORB refinement on top of quad:
        // When blue tape already locked all 4 corners, match only against the clean baseline (baseMat) with a
        // tight 2.5% corner-shift cap so dense bullet-hole clusters in prevMat never skew an opposite corner.
        const orbMaxShift = blueQuad ? 0.025 : 0.12
        const minScoreGain = blueQuad ? 0.003 : -0.01
        const refPrev = blueQuad ? null : tryOrbAlign(cv, prevMat, alignedMat, orbMaxShift, options.rois)
        const refBase = tryOrbAlign(cv, baseMat, alignedMat, orbMaxShift, options.rois)
        let bestRef: { warped: CV; score: number } | null = null
        if (refPrev) {
          const s = computeAlignmentScore(cv, refNorm, refPrev.warped)
          bestRef = { warped: refPrev.warped, score: s }
        }
        if (refBase) {
          const s = computeAlignmentScore(cv, refNorm, refBase.warped)
          if (!bestRef || s > bestRef.score) {
            if (bestRef) bestRef.warped.delete()
            bestRef = { warped: refBase.warped, score: s }
          } else {
            refBase.warped.delete()
          }
        }
        if (bestRef && bestRef.score >= bestRawScore + minScoreGain) {
          alignedMat.delete()
          alignedMat = bestRef.warped
          alignmentMethod = `${quadLabel}+orb`
        } else if (bestRef) {
          bestRef.warped.delete()
        }
      }
    }

    // Strategy 2: No paper quad found -> try ORB alignment across 0, 90, 180, 270
    if (!alignedMat) {
      let bestOrb: { warped: CV; inliers: number; deg: number } | null = null
      for (const deg of [0, 90, 180, 270]) {
        const rotated = rotateMat(cv, currSmall, deg)
        const resized = new cv.Mat()
        cv.resize(rotated, resized, new cv.Size(outW, outH), 0, 0, cv.INTER_AREA)
        rotated.delete()
        const attempt = tryOrbAlign(cv, prevMat, resized, 0.35, options.rois)
        resized.delete()
        if (attempt && (!bestOrb || attempt.inliers > bestOrb.inliers)) {
          if (bestOrb) bestOrb.warped.delete()
          bestOrb = { ...attempt, deg }
        } else if (attempt) {
          attempt.warped.delete()
        }
      }
      if (bestOrb) {
        alignedMat = bestOrb.warped
        bestRotation = bestOrb.deg
        alignmentMethod = 'orb-only'
      }
    }

    // Strategy 3: Fallback resize (pick best 90-deg rotation)
    if (!alignedMat) {
      let bestScore = -2
      for (const deg of [0, 90, 180, 270]) {
        const rotated = rotateMat(cv, currSmall, deg)
        const cand = new cv.Mat()
        cv.resize(rotated, cand, new cv.Size(outW, outH), 0, 0, cv.INTER_AREA)
        rotated.delete()
        const score = computeAlignmentScore(cv, refNorm, cand)
        if (score > bestScore) {
          if (alignedMat) alignedMat.delete()
          alignedMat = cand
          bestScore = score
          bestRotation = deg
        } else {
          cand.delete()
        }
      }
      alignmentMethod = 'fallback-resize'
    }

    // Final sub-pixel ECC tightening (helps smooth/low-texture targets & subtle wobble)
    if (alignedMat) {
      const preScore = computeAlignmentScore(cv, refNorm, alignedMat)
      const eccWarped = tryEccRefine(cv, prevMat, alignedMat, options.rois)
      if (eccWarped) {
        const postScore = computeAlignmentScore(cv, refNorm, eccWarped)
        if (postScore > preScore + 0.001) {
          alignedMat.delete()
          alignedMat = eccWarped
          alignmentMethod = `${alignmentMethod}+ecc`
        } else {
          eccWarped.delete()
        }
      }
    }

    const { holes, heatmap } = detectNewHoles(
      cv,
      prevMat,
      alignedMat,
      stringIndex,
      existingHoles,
      options,
    )

    const alignedImage = matToImageData(cv, alignedMat)
    return {
      alignedImage,
      diffHeatmap: heatmap,
      newHoles: holes,
      alignmentMethod,
      rotationDeg: bestRotation,
      processingMs: Math.round(performance.now() - t0),
    }
  } finally {
    baseMat.delete()
    prevMat.delete()
    currSmall.delete()
    refNorm.delete()
    if (alignedMat) alignedMat.delete()
  }
}

/**
 * Re-run only the diffing step (fast, ~40ms) when the user adjusts the sensitivity slider or mode.
 */
export async function rediffAlignedPair(
  prevAligned: ImageData,
  currAligned: ImageData,
  stringIndex: number,
  existingHoles: DetectedHole[],
  options: DiffOptions = {},
): Promise<{ newHoles: DetectedHole[]; diffHeatmap: ImageData; processingMs: number }> {
  const t0 = performance.now()
  const cv = await loadOpenCV()
  const prevMat = imageDataToMat(cv, prevAligned)
  const currMat = imageDataToMat(cv, currAligned)
  try {
    const { holes, heatmap } = detectNewHoles(cv, prevMat, currMat, stringIndex, existingHoles, options)
    return { newHoles: holes, diffHeatmap: heatmap, processingMs: Math.round(performance.now() - t0) }
  } finally {
    prevMat.delete()
    currMat.delete()
  }
}

interface RawHoleCandidate {
  cx: number
  cy: number
  r: number
  area: number
  score: number
}

/**
 * Attempt to split a merged/touching cluster blob (area > ~220 px^2) into individual bullet-hole
 * peaks via Euclidean distance transform + local-maxima suppression.
 * Returns null if the blob has only 0-1 distinct peaks (e.g. a single torn or stacked hole).
 */
function splitMergedBlob(
  cv: CV,
  cleanBin: CV,
  contour: CV,
  rect: { x: number; y: number; width: number; height: number },
  area: number,
  diffF: CV,
): RawHoleCandidate[] | null {
  if (rect.width < 10 || rect.height < 10) return null

  const roiMask = new cv.Mat.zeros(rect.height + 2, rect.width + 2, cv.CV_8UC1)
  const srcRoi = cleanBin.roi(new cv.Rect(rect.x, rect.y, rect.width, rect.height))
  const dstRoi = roiMask.roi(new cv.Rect(1, 1, rect.width, rect.height))
  const distMat = new cv.Mat()
  const distSmooth = new cv.Mat()
  const distDil = new cv.Mat()
  const peakK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9))

  try {
    srcRoi.copyTo(dstRoi)
    cv.distanceTransform(roiMask, distMat, cv.DIST_L2, 3)
    cv.GaussianBlur(distMat, distSmooth, new cv.Size(3, 3), 0)
    cv.dilate(distSmooth, distDil, peakK)

    const peaks: Array<{ x: number; y: number; d: number }> = []
    for (let y = 1; y <= rect.height; y++) {
      for (let x = 1; x <= rect.width; x++) {
        const d = distSmooth.floatAt(y, x)
        if (d < 3.2) continue
        if (d < distDil.floatAt(y, x) - 1e-4) continue
        const gx = rect.x + x - 1
        const gy = rect.y + y - 1
        if (cv.pointPolygonTest(contour, new cv.Point(gx, gy), false) >= 0) {
          peaks.push({ x: gx, y: gy, d })
        }
      }
    }

    if (peaks.length < 2) return null

    // Greedily keep well-separated peaks (>= 11.5 px apart, ~1 bullet diameter) sorted strongest-first
    peaks.sort((a, b) => b.d - a.d)
    const kept: Array<{ x: number; y: number; d: number }> = []
    for (const p of peaks) {
      if (kept.every((k) => Math.hypot(p.x - k.x, p.y - k.y) >= 11.5)) {
        kept.push(p)
      }
    }
    if (kept.length < 2) return null

    const splitArea = area / kept.length
    const rows = diffF.rows
    const cols = diffF.cols
    return kept.map((p) => {
      const r = Math.max(5.5, p.d * 1.15)
      const rad = Math.max(4, Math.round(r))
      let maxVal = 0
      const y0 = Math.max(0, p.y - rad)
      const y1 = Math.min(rows - 1, p.y + rad)
      const x0 = Math.max(0, p.x - rad)
      const x1 = Math.min(cols - 1, p.x + rad)
      for (let yy = y0; yy <= y1; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          const val = diffF.floatAt(yy, xx)
          if (val > maxVal) maxVal = val
        }
      }
      return {
        cx: p.x,
        cy: p.y,
        r,
        area: splitArea,
        score: Math.min(1, maxVal / 0.5),
      }
    })
  } finally {
    srcRoi.delete()
    dstRoi.delete()
    roiMask.delete()
    distMat.delete()
    distSmooth.delete()
    distDil.delete()
    peakK.delete()
  }
}

function detectNewHoles(
  cv: CV,
  prevMat: CV,
  currMat: CV,
  stringIndex: number,
  existingHoles: DetectedHole[],
  options: DiffOptions,
): { holes: DetectedHole[]; heatmap: ImageData } {
  const sensitivity = options.sensitivity ?? 55
  const mode: DiffMode = options.mode ?? 'auto'
  const minDia = options.minDiameterPx ?? 7
  const maxDia = options.maxDiameterPx ?? 90
  const edgeGuardPx = Math.max(1, Math.min(8, Math.round(options.edgeGuardPx ?? 3)))

  const prevNorm = computeFlatFieldNorm(cv, prevMat, 61)
  const currNorm = computeFlatFieldNorm(cv, currMat, 61)

  // Slight blur on currNorm to suppress single-pixel sensor noise
  const currSmooth = new cv.Mat()
  cv.GaussianBlur(currNorm, currSmooth, new cv.Size(3, 3), 0)

  // Edge-jitter guard: erode prevNorm by (2*edgeGuardPx+1) ellipse so minor alignment shifts on printed/pencil lines
  // produce <= 0 difference, while a real bullet hole (surrounded by clean paper in prev) stays strongly positive.
  const kSize = edgeGuardPx * 2 + 1
  const erodeKernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(kSize, kSize))
  const prevMin = new cv.Mat()
  cv.erode(prevNorm, prevMin, erodeKernel)

  const diffF = new cv.Mat()
  cv.subtract(prevMin, currSmooth, diffF)

  if (mode === 'auto' || mode === 'splatter') {
    // Also detect bright holes punched through dark ink (black bullseyes, green silhouettes, splatter rings)
    // where lit range bays shine through the hole from behind.
    const prevMax = new cv.Mat()
    const brightDiff = new cv.Mat()
    cv.dilate(prevNorm, prevMax, erodeKernel)
    cv.subtract(currSmooth, prevMax, brightDiff)
    cv.max(diffF, brightDiff, diffF)
    prevMax.delete()
    brightDiff.delete()
  }

  // Clamp negative values to 0
  const zeroMat = new cv.Mat(diffF.rows, diffF.cols, cv.CV_32FC1, new cv.Scalar(0))
  cv.max(diffF, zeroMat, diffF)

  // Mask to union of Focus Areas (ROIs) if set, otherwise mask out outer paper-edge / top-clip margin
  const roiUnion = buildRoisMask(cv, diffF.rows, diffF.cols, options.rois, 0)
  const borderMask = roiUnion ?? (() => {
    const m = new cv.Mat.zeros(diffF.rows, diffF.cols, cv.CV_8UC1)
    const borderX = Math.round(diffF.cols * 0.04)
    const borderY = Math.round(diffF.rows * 0.045)
    cv.rectangle(
      m,
      new cv.Point(borderX, borderY),
      new cv.Point(diffF.cols - borderX, diffF.rows - borderY),
      new cv.Scalar(255),
      -1,
    )
    return m
  })()

  // Exclude blue painter's tape pixels (dilated slightly) so corner alignment tape never triggers false holes
  const bluePrev = buildBlueTapeMask(cv, prevMat)
  const blueCurr = buildBlueTapeMask(cv, currMat)
  const blueBoth = new cv.Mat()
  const blueDilK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(15, 15))
  cv.bitwise_or(bluePrev, blueCurr, blueBoth)
  cv.dilate(blueBoth, blueBoth, blueDilK)
  const notBlue = new cv.Mat()
  cv.bitwise_not(blueBoth, notBlue)
  cv.bitwise_and(borderMask, notBlue, borderMask)
  bluePrev.delete()
  blueCurr.delete()
  blueBoth.delete()
  blueDilK.delete()
  notBlue.delete()

  // Map sensitivity (0..100) to normalized darkening threshold:
  // sensitivity 100 -> 0.05 (very sensitive), sensitivity 55 -> 0.145, sensitivity 0 -> 0.28 (strict)
  const threshVal = 0.28 - (sensitivity / 100) * 0.23

  const diffU8 = new cv.Mat()
  // Scale 0..0.5 -> 0..255 for heatmap & thresholding
  diffF.convertTo(diffU8, cv.CV_8UC1, 510, 0)

  const maskedDiffU8 = new cv.Mat()
  cv.bitwise_and(diffU8, diffU8, maskedDiffU8, borderMask)

  const bin = new cv.Mat()
  cv.threshold(maskedDiffU8, bin, Math.round(threshVal * 510), 255, cv.THRESH_BINARY)

  // Open to remove tiny noise; gentle 3x3 close bridges single torn flaps without fusing nearby shots
  const openK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3))
  const closeK = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3))
  const clean = new cv.Mat()
  cv.morphologyEx(bin, clean, cv.MORPH_OPEN, openK)
  cv.morphologyEx(clean, clean, cv.MORPH_CLOSE, closeK)

  // Build visual heatmap (dark background + glowing cyan/amber diff intensity)
  const heatmapRgba = new cv.Mat(diffF.rows, diffF.cols, cv.CV_8UC4)
  const srcData = maskedDiffU8.data
  const dstData = heatmapRgba.data
  const threshU8 = Math.round(threshVal * 510)
  for (let i = 0; i < srcData.length; i++) {
    const v = srcData[i]
    const p = i * 4
    if (v >= threshU8) {
      // Above threshold: bright lime/yellow
      dstData[p] = 250
      dstData[p + 1] = Math.min(255, 160 + Math.round((v - threshU8) * 0.6))
      dstData[p + 2] = 40
      dstData[p + 3] = 255
    } else {
      // Below threshold: subtle blue/purple noise floor
      dstData[p] = Math.round(v * 0.35)
      dstData[p + 1] = Math.round(v * 0.55)
      dstData[p + 2] = Math.min(255, Math.round(v * 1.4))
      dstData[p + 3] = 255
    }
  }
  const heatmap = matToImageData(cv, heatmapRgba)

  // Extract candidate hole contours
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()
  cv.findContours(clean, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)

  const minArea = Math.PI * (minDia / 2) * (minDia / 2)
  const maxArea = Math.PI * (maxDia / 2) * (maxDia / 2)
  const w = currMat.cols
  const h = currMat.rows

  const rawCandidates: RawHoleCandidate[] = []

  for (let i = 0; i < contours.size(); i++) {
    const cnt = contours.get(i)
    const area = cv.contourArea(cnt)
    if (area < minArea || area > maxArea) {
      cnt.delete()
      continue
    }

    const rect = cv.boundingRect(cnt)
    const aspect = Math.max(rect.width, rect.height) / Math.max(1, Math.min(rect.width, rect.height))
    // Reject very thin slivers (e.g. crease or residual line shift)
    if (aspect > 4.5 && area < minArea * 6) {
      cnt.delete()
      continue
    }

    // Try splitting merged/touching cluster blobs into individual bullet-hole peaks
    const split = area > 250 ? splitMergedBlob(cv, clean, cnt, rect, area, diffF) : null
    if (split) {
      rawCandidates.push(...split)
      cnt.delete()
      continue
    }

    const M = cv.moments(cnt)
    const cx = M.m00 > 0 ? M.m10 / M.m00 : rect.x + rect.width / 2
    const cy = M.m00 > 0 ? M.m01 / M.m00 : rect.y + rect.height / 2
    const equivR = Math.sqrt(area / Math.PI)

    // Peak diff score inside bounding rect
    let maxVal = 0
    for (let yy = rect.y; yy < rect.y + rect.height; yy++) {
      for (let xx = rect.x; xx < rect.x + rect.width; xx++) {
        const val = diffF.floatAt(yy, xx)
        if (val > maxVal) maxVal = val
      }
    }

    rawCandidates.push({
      cx,
      cy,
      r: Math.max(6, equivR),
      area,
      score: Math.min(1, maxVal / 0.5),
    })
    cnt.delete()
  }

  // Pixel-level overlap suppression against already-detected holes:
  // Stops existing holes from re-firing when the background behind hanging paper changes,
  // while allowing tight new shots landing 10-16px next to earlier holes.
  const prevHolesMask = new cv.Mat.zeros(h, w, cv.CV_8UC1)
  for (const old of existingHoles) {
    const ox = Math.round(old.x * w)
    const oy = Math.round(old.y * h)
    const orad = Math.max(7, Math.round(old.r * w * 1.05))
    cv.circle(prevHolesMask, new cv.Point(ox, oy), orad, new cv.Scalar(255), -1)
  }

  const tightDedupePx = 9
  const filtered = rawCandidates.filter((cand) => {
    for (const old of existingHoles) {
      const ox = old.x * w
      const oy = old.y * h
      if (Math.hypot(cand.cx - ox, cand.cy - oy) < tightDedupePx) {
        return false
      }
    }
    if (existingHoles.length > 0) {
      const checkR = Math.max(5, Math.round(cand.r * 0.9))
      const y0 = Math.max(0, Math.round(cand.cy) - checkR)
      const y1 = Math.min(h - 1, Math.round(cand.cy) + checkR)
      const x0 = Math.max(0, Math.round(cand.cx) - checkR)
      const x1 = Math.min(w - 1, Math.round(cand.cx) + checkR)
      let totalDisk = 0
      let overlapPx = 0
      const r2 = checkR * checkR
      for (let yy = y0; yy <= y1; yy++) {
        const dy = yy - cand.cy
        for (let xx = x0; xx <= x1; xx++) {
          const dx = xx - cand.cx
          if (dx * dx + dy * dy <= r2) {
            totalDisk++
            if (prevHolesMask.ucharAt(yy, xx) > 0) overlapPx++
          }
        }
      }
      if (totalDisk > 0 && overlapPx / totalDisk > 0.55) {
        return false
      }
    }
    return true
  })
  prevHolesMask.delete()

  // Estimate median single-hole area to flag multi-hit / torn holes
  const areas = filtered.map((c) => c.area).sort((a, b) => a - b)
  const medianArea = areas.length > 0 ? areas[Math.floor(areas.length / 2)] : 120

  const holes: DetectedHole[] = filtered.map((c, idx) => ({
    id: `s${stringIndex}-h${idx}-${Math.round(c.cx)}-${Math.round(c.cy)}`,
    x: c.cx / w,
    y: c.cy / h,
    r: c.r / w,
    area: Math.round(c.area),
    score: Number(c.score.toFixed(2)),
    stringIndex,
    manual: false,
    multiHit: c.area > Math.max(240, medianArea * 2.2),
  }))

  // Cleanup
  prevNorm.delete()
  currNorm.delete()
  currSmooth.delete()
  erodeKernel.delete()
  prevMin.delete()
  diffF.delete()
  zeroMat.delete()
  borderMask.delete()
  diffU8.delete()
  maskedDiffU8.delete()
  bin.delete()
  openK.delete()
  closeK.delete()
  clean.delete()
  heatmapRgba.delete()
  contours.delete()
  hierarchy.delete()

  return { holes, heatmap }
}
