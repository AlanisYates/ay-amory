export type ScannerEngine = 'native' | 'zxing'

export interface ScannedBarcodeEvent {
  code: string
  format: string
  engine: ScannerEngine
}

export interface CameraDeviceInfo {
  deviceId: string
  label: string
}

interface NativeBarcodeResult {
  rawValue?: string
  format?: string
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeResult[]>
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector
  getSupportedFormats?: () => Promise<string[]>
}

const TARGET_FORMATS = ['upc_a', 'upc_e', 'ean_13', 'ean_8', 'code_128'] as const

function getNativeDetectorCtor(): NativeBarcodeDetectorConstructor | null {
  if (typeof window === 'undefined') return null
  const ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }).BarcodeDetector
  return typeof ctor === 'function' ? ctor : null
}

/**
 * Returns the preferred scanning engine supported by the current browser.
 */
export async function detectScannerEngine(): Promise<{
  engine: ScannerEngine
  formats: string[]
}> {
  const ctor = getNativeDetectorCtor()
  if (ctor) {
    try {
      if (typeof ctor.getSupportedFormats === 'function') {
        const supported = await ctor.getSupportedFormats()
        const usable = TARGET_FORMATS.filter((f) => supported.includes(f))
        if (usable.length > 0) {
          return { engine: 'native', formats: usable }
        }
      } else {
        return { engine: 'native', formats: [...TARGET_FORMATS] }
      }
    } catch {
      // Fall through to ZXing fallback
    }
  }
  return { engine: 'zxing', formats: [...TARGET_FORMATS] }
}

/**
 * Enumerate available video input devices (labels are populated once camera permission is granted).
 */
export async function listVideoDevices(): Promise<CameraDeviceInfo[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return []
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${idx + 1}`,
      }))
  } catch {
    return []
  }
}

export interface StartScannerOptions {
  videoEl: HTMLVideoElement
  deviceId?: string
  sameCodeCooldownMs?: number
  anyCodeCooldownMs?: number
  onDetect: (event: ScannedBarcodeEvent) => void
  onError?: (error: string) => void
}

export interface ActiveScannerHandle {
  engine: ScannerEngine
  stop: () => void
}

/**
 * Start live barcode scanning against a <video> element.
 * Uses native BarcodeDetector when available, otherwise lazy-loads @zxing/browser.
 */
export async function startBarcodeScanner(
  options: StartScannerOptions,
): Promise<ActiveScannerHandle> {
  const {
    videoEl,
    deviceId,
    sameCodeCooldownMs = 1600,
    anyCodeCooldownMs = 450,
    onDetect,
    onError,
  } = options

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera access is not available in this browser or context (HTTPS required).')
  }

  const { engine, formats } = await detectScannerEngine()

  let lastCode = ''
  let lastCodeAt = 0
  let lastAnyAt = 0

  const emitIfNotDebounced = (rawValue: string, format: string, usedEngine: ScannerEngine) => {
    const cleaned = rawValue.trim().replace(/[\s-]+/g, '')
    if (!cleaned) return
    const now = Date.now()
    if (cleaned === lastCode && now - lastCodeAt < sameCodeCooldownMs) return
    if (now - lastAnyAt < anyCodeCooldownMs) return
    lastCode = cleaned
    lastCodeAt = now
    lastAnyAt = now
    onDetect({ code: cleaned, format, engine: usedEngine })
  }

  if (engine === 'native') {
    const ctor = getNativeDetectorCtor()!
    const detector = new ctor({ formats })

    const constraints: MediaStreamConstraints = {
      audio: false,
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    }

    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    videoEl.srcObject = stream
    videoEl.setAttribute('playsinline', 'true')
    await videoEl.play()

    let stopped = false
    let timerId: number | null = null

    const scanTick = async () => {
      if (stopped) return
      try {
        if (videoEl.readyState >= 2) {
          const results = await detector.detect(videoEl)
          for (const r of results) {
            if (r.rawValue) {
              emitIfNotDebounced(r.rawValue, r.format || 'barcode', 'native')
              break
            }
          }
        }
      } catch (err) {
        if (!stopped && onError) {
          onError(err instanceof Error ? err.message : 'Barcode detection error')
        }
      }
      if (!stopped) {
        timerId = window.setTimeout(scanTick, 140)
      }
    }

    timerId = window.setTimeout(scanTick, 140)

    return {
      engine: 'native',
      stop: () => {
        stopped = true
        if (timerId !== null) {
          window.clearTimeout(timerId)
          timerId = null
        }
        for (const track of stream.getTracks()) {
          track.stop()
        }
        videoEl.srcObject = null
      },
    }
  }

  // Fallback: dynamically import @zxing/browser (Safari / Firefox)
  const { BrowserMultiFormatReader } = await import('@zxing/browser')
  const reader = new BrowserMultiFormatReader()
  const constraints: MediaStreamConstraints = {
    audio: false,
    video: deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  }

  let stopped = false
  const controls = await reader.decodeFromConstraints(constraints, videoEl, (result) => {
    if (stopped || !result) return
    const text = result.getText()
    const format = String(result.getBarcodeFormat?.() ?? 'barcode')
    if (text) {
      emitIfNotDebounced(text, format, 'zxing')
    }
  })

  return {
    engine: 'zxing',
    stop: () => {
      stopped = true
      try {
        controls.stop()
      } catch {
        // Ignore cleanup errors
      }
      if (videoEl.srcObject instanceof MediaStream) {
        for (const track of videoEl.srcObject.getTracks()) {
          track.stop()
        }
        videoEl.srcObject = null
      }
    },
  }
}

let sharedAudioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor()
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {})
  }
  return sharedAudioCtx
}

/**
 * Play a short Web Audio API scanner beep.
 */
export function playScanBeep(kind: 'match' | 'unknown' | 'error' = 'match'): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const playTone = (freq: number, startOffset: number, durationSec: number, gainPeak: number) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = kind === 'error' ? 'sawtooth' : 'sine'
      osc.frequency.setValueAtTime(freq, now + startOffset)
      gain.gain.setValueAtTime(0.0001, now + startOffset)
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + durationSec)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + startOffset)
      osc.stop(now + startOffset + durationSec + 0.02)
    }

    if (kind === 'match') {
      // Crisp double-chirp for Tier 1 local match
      playTone(1320, 0, 0.075, 0.18)
      playTone(1760, 0.085, 0.095, 0.18)
    } else if (kind === 'unknown') {
      // Single mid-tone for Tier 2/3
      playTone(880, 0, 0.11, 0.15)
    } else {
      // Low buzz for error
      playTone(260, 0, 0.18, 0.14)
    }
  } catch {
    // Ignore audio errors
  }
}
