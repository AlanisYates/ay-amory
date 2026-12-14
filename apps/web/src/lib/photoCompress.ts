export type CompressedPhoto = {
  file: Blob
  thumb: Blob
  width: number
  height: number
  mimeType: string
}

const MAIN_MAX_DIM = 1600
const THUMB_MAX_DIM = 320
const MAIN_QUALITY = 0.82
const THUMB_QUALITY = 0.78

function scaleDimensions(srcW: number, srcH: number, maxDim: number): { width: number; height: number } {
  if (srcW <= maxDim && srcH <= maxDim) {
    return { width: srcW, height: srcH }
  }
  const ratio = Math.min(maxDim / srcW, maxDim / srcH)
  return {
    width: Math.max(1, Math.round(srcW * ratio)),
    height: Math.max(1, Math.round(srcH * ratio)),
  }
}

async function loadImageSource(file: File | Blob): Promise<{
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      }
    } catch {
      // Fall back to HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(url),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not decode image'))
    }
    img.src = url
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality)
  })
}

async function renderScaled(
  source: CanvasImageSource,
  targetW: number,
  targetH: number,
  preferredMime: string,
  quality: number,
): Promise<{ blob: Blob; mimeType: string }> {
  const canvas = document.createElement('canvas')
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, targetW, targetH)

  const webpBlob = await canvasToBlob(canvas, preferredMime, quality)
  if (webpBlob && webpBlob.type === preferredMime) {
    return { blob: webpBlob, mimeType: preferredMime }
  }
  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality)
  if (!jpegBlob) throw new Error('Failed to encode image')
  return { blob: jpegBlob, mimeType: 'image/jpeg' }
}

/**
 * Resizes and compresses an image file client-side via <canvas>, producing
 * a 1600px max main WebP (~80-120 KB) and a 320px max thumbnail WebP (~15 KB).
 * Re-encoding through <canvas> automatically strips all EXIF metadata (GPS, device info).
 */
export async function compressPhoto(file: File | Blob): Promise<CompressedPhoto> {
  const loaded = await loadImageSource(file)
  try {
    const mainDims = scaleDimensions(loaded.width, loaded.height, MAIN_MAX_DIM)
    const thumbDims = scaleDimensions(loaded.width, loaded.height, THUMB_MAX_DIM)

    const main = await renderScaled(loaded.source, mainDims.width, mainDims.height, 'image/webp', MAIN_QUALITY)
    const thumb = await renderScaled(loaded.source, thumbDims.width, thumbDims.height, main.mimeType, THUMB_QUALITY)

    return {
      file: main.blob,
      thumb: thumb.blob,
      width: mainDims.width,
      height: mainDims.height,
      mimeType: main.mimeType,
    }
  } finally {
    loaded.cleanup()
  }
}
