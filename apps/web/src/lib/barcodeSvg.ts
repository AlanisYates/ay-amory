export type BarcodeFormat = 'code39' | 'code128' | 'qr'

export type BarcodeSvgResult = {
  ok: true
  viewBox: string
  rects: { x: number; y: number; w: number; h: number }[]
  width: number
  height: number
  displayValue: string
} | {
  ok: false
  error: string
}

// ── Code 39 ──────────────────────────────────────────────────────────────────
// Standard 9-element encoding (alternating bar/space, 'w' = 3 units, 'n' = 1 unit).
const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
}

function encodeCode39(raw: string): BarcodeSvgResult {
  const cleaned = raw.trim().toUpperCase().replace(/^\*+|\*+$/g, '')
  if (!cleaned) return { ok: false, error: 'Enter a member ID or barcode value' }
  for (const ch of cleaned) {
    if (!CODE39_PATTERNS[ch] || ch === '*') {
      return { ok: false, error: `Code 39 does not support "${ch}" (use A-Z, 0-9, -, ., $, /, +, %, space)` }
    }
  }
  const full = `*${cleaned}*`
  const quiet = 12
  const barHeight = 64
  const rects: { x: number; y: number; w: number; h: number }[] = []
  let x = quiet

  for (let ci = 0; ci < full.length; ci++) {
    const pattern = CODE39_PATTERNS[full[ci]]
    for (let i = 0; i < pattern.length; i++) {
      const w = pattern[i] === 'w' ? 3 : 1
      if (i % 2 === 0) {
        rects.push({ x, y: 0, w, h: barHeight })
      }
      x += w
    }
    if (ci < full.length - 1) x += 1 // inter-character narrow space
  }
  const width = x + quiet
  return {
    ok: true,
    viewBox: `0 0 ${width} ${barHeight}`,
    rects,
    width,
    height: barHeight,
    displayValue: cleaned,
  }
}

// ── Code 128B ────────────────────────────────────────────────────────────────
// Standard ISO/IEC 15417 Code 128 patterns (11 modules per symbol; Stop has 13).
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]

function encodeCode128(raw: string): BarcodeSvgResult {
  const value = raw.trim()
  if (!value) return { ok: false, error: 'Enter a member ID or barcode value' }
  const codes: number[] = [104] // Start Code B
  let checksum = 104
  for (let i = 0; i < value.length; i++) {
    const cc = value.charCodeAt(i)
    if (cc < 32 || cc > 126) {
      return { ok: false, error: `Code 128B only supports standard printable ASCII characters` }
    }
    const sym = cc - 32
    codes.push(sym)
    checksum += sym * (i + 1)
  }
  codes.push(checksum % 103)
  codes.push(106) // Stop

  const quiet = 12
  const barHeight = 64
  const rects: { x: number; y: number; w: number; h: number }[] = []
  let x = quiet
  for (const code of codes) {
    const pat = CODE128_PATTERNS[code]
    for (let i = 0; i < pat.length; i++) {
      const w = Number(pat[i])
      if (i % 2 === 0) rects.push({ x, y: 0, w, h: barHeight })
      x += w
    }
  }
  const width = x + quiet
  return {
    ok: true,
    viewBox: `0 0 ${width} ${barHeight}`,
    rects,
    width,
    height: barHeight,
    displayValue: value,
  }
}

// ── QR Code (Byte mode, ECC Level M, Versions 1–6) ───────────────────────────
// Compact, standards-compliant ISO/IEC 18004 QR generator for membership IDs/URLs up to 106 bytes.
const QR_VERSIONS = [
  { version: 1, size: 21, dataCodewords: 16, ecCodewords: 10, blocks: 1, align: [] as number[] },
  { version: 2, size: 25, dataCodewords: 28, ecCodewords: 16, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, ecCodewords: 26, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, ecCodewords: 18, blocks: 2, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, ecCodewords: 24, blocks: 2, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, ecCodewords: 16, blocks: 4, align: [6, 34] },
]

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen)
  const rem = new Uint8Array(ecLen)
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0]
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1]
    rem[ecLen - 1] = 0
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor)
    }
  }
  return rem
}

function formatBitsForMask(mask: number): number {
  // ECC Level M = 00 (2 bits), mask = 3 bits
  const data = (0b00 << 3) | (mask & 0b111)
  let rem = data << 10
  const poly = 0b10100110111
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10)
  }
  return ((data << 10) | rem) ^ 0b101010000010010
}

function encodeQr(raw: string): BarcodeSvgResult {
  const value = raw.trim()
  if (!value) return { ok: false, error: 'Enter a member ID or barcode value' }
  const bytes = new TextEncoder().encode(value)
  const spec = QR_VERSIONS.find((v) => bytes.length + 2 <= v.dataCodewords)
  if (!spec) return { ok: false, error: 'QR value is too long (max 106 bytes)' }

  // Build bit stream: 0100 (byte mode), 8-bit length, payload, terminator, pad
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1)
  }
  pushBits(0b0100, 4)
  pushBits(bytes.length, 8)
  for (const b of bytes) pushBits(b, 8)
  const capBits = spec.dataCodewords * 8
  pushBits(0, Math.min(4, capBits - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const dataCw = new Uint8Array(spec.dataCodewords)
  let idx = 0
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b]
    dataCw[idx++] = byte
  }
  const padBytes = [0xec, 0x11]
  let pi = 0
  while (idx < spec.dataCodewords) {
    dataCw[idx++] = padBytes[pi % 2]
    pi++
  }

  // Split into blocks & interleave data + ECC
  const blockSize = Math.floor(spec.dataCodewords / spec.blocks)
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  for (let b = 0; b < spec.blocks; b++) {
    const slice = dataCw.subarray(b * blockSize, (b + 1) * blockSize)
    dataBlocks.push(slice)
    ecBlocks.push(rsRemainder(slice, spec.ecCodewords))
  }
  const codewords: number[] = []
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(dataBlocks[b][i])
  }
  for (let i = 0; i < spec.ecCodewords; i++) {
    for (let b = 0; b < spec.blocks; b++) codewords.push(ecBlocks[b][i])
  }

  const size = spec.size
  const modules: number[][] = Array.from({ length: size }, () => Array(size).fill(-1))
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false))

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return
    modules[r][c] = dark ? 1 : 0
    isFunc[r][c] = true
  }

  const drawFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r
        const cc = left + c
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6
        const dark =
          inOuter &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4))
        setFunc(rr, cc, dark)
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFunc(ar + dr, ac + dc, dist !== 1)
        }
      }
    }
  }

  // Dark module & reserve format info areas
  setFunc(size - 8, 8, true)
  for (let i = 0; i < 9; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false)
    if (!isFunc[i][8]) setFunc(i, 8, false)
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false)
    setFunc(size - 1 - i, 8, false)
  }

  // Place data bits in zigzag
  const allBits: number[] = []
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) allBits.push((cw >> b) & 1)
  }
  let bi = 0
  let up = true
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx
        if (!isFunc[row][c]) {
          const bit = bi < allBits.length ? allBits[bi++] : 0
          // Apply mask 0: (row + col) % 2 === 0
          const masked = (row + c) % 2 === 0 ? bit ^ 1 : bit
          modules[row][c] = masked
        }
      }
    }
    up = !up
  }

  // Write format info for mask 0
  const fmt = formatBitsForMask(0)
  for (let i = 0; i <= 5; i++) setFunc(8, i, Boolean((fmt >> (14 - i)) & 1))
  setFunc(8, 7, Boolean((fmt >> 8) & 1))
  setFunc(8, 8, Boolean((fmt >> 7) & 1))
  setFunc(7, 8, Boolean((fmt >> 6) & 1))
  for (let i = 0; i <= 5; i++) setFunc(5 - i, 8, Boolean((fmt >> (5 - i)) & 1))

  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, Boolean((fmt >> i) & 1))
  for (let i = 0; i < 7; i++) setFunc(size - 7 + i, 8, Boolean((fmt >> (14 - i)) & 1))

  const quiet = 4
  const total = size + quiet * 2
  const rects: { x: number; y: number; w: number; h: number }[] = []
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c] === 1) {
        rects.push({ x: c + quiet, y: r + quiet, w: 1, h: 1 })
      }
    }
  }
  return {
    ok: true,
    viewBox: `0 0 ${total} ${total}`,
    rects,
    width: total,
    height: total,
    displayValue: value,
  }
}

export function generateBarcodeSvg(value: string, format: BarcodeFormat): BarcodeSvgResult {
  if (format === 'code128') return encodeCode128(value)
  if (format === 'qr') return encodeQr(value)
  return encodeCode39(value)
}
