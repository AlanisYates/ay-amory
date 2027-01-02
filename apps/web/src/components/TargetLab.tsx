import { useState, useEffect, useRef, useCallback } from 'react'
import {
  loadOpenCV,
  prepareBaseline,
  alignAndDiffString,
  rediffAlignedPair,
  type DetectedHole,
  type DiffMode,
  type NormalizedROI,
} from '../lib/targetDiff'
import { parseRoundsFromCaption } from '../lib/targetGrouping'

const STRING_COLORS = [
  { name: 'Cyan', hex: '#06b6d4', bg: 'bg-cyan-500/15', text: 'text-cyan-400', border: 'border-cyan-500/40' },
  { name: 'Emerald', hex: '#10b981', bg: 'bg-emerald-500/15', text: 'text-emerald-400', border: 'border-emerald-500/40' },
  { name: 'Amber', hex: '#f59e0b', bg: 'bg-amber-500/15', text: 'text-amber-400', border: 'border-amber-500/40' },
  { name: 'Rose', hex: '#f43f5e', bg: 'bg-rose-500/15', text: 'text-rose-400', border: 'border-rose-500/40' },
  { name: 'Violet', hex: '#8b5cf6', bg: 'bg-violet-500/15', text: 'text-violet-400', border: 'border-violet-500/40' },
  { name: 'Sky', hex: '#38bdf8', bg: 'bg-sky-500/15', text: 'text-sky-400', border: 'border-sky-500/40' },
]

function getStringColor(stringIndex: number) {
  return STRING_COLORS[(stringIndex - 1) % STRING_COLORS.length]
}

interface StringCapture {
  index: number
  fileName: string
  alignedImage: ImageData
  diffHeatmap: ImageData
  holes: DetectedHole[]
  alignmentMethod: string
  rotationDeg: number
  processingMs: number
  expectedRounds: number | null
}

type ViewMode = 'overlay' | 'aligned' | 'heatmap'

async function fileToImageData(file: File): Promise<ImageData> {
  // createImageBitmap respects EXIF orientation in modern browsers
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

function imageDataToDataUrl(img: ImageData): string {
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export default function TargetLab() {
  const [cvStatus, setCvStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [cvError, setCvError] = useState<string | null>(null)

  const [baseline, setBaseline] = useState<{
    fileName: string
    image: ImageData
    usedPaperQuad: boolean
    usedBlueTape?: boolean
    processingMs: number
  } | null>(null)
  const [strings, setStrings] = useState<StringCapture[]>([])
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'baseline' | number>('all')
  const [viewMode, setViewMode] = useState<ViewMode>('overlay')

  const [sensitivity, setSensitivity] = useState(55)
  const [edgeGuardPx, setEdgeGuardPx] = useState(3)
  const [diffMode, setDiffMode] = useState<DiffMode>('auto')
  const [rois, setRois] = useState<NormalizedROI[]>([])
  const [drawingRoi, setDrawingRoi] = useState(false)
  const [dragBox, setDragBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [expectedRoundsInput, setExpectedRoundsInput] = useState<string>('')
  const [busyMessage, setBusyMessage] = useState<string | null>(null)

  // Live Ghost Camera state
  const [cameraOpen, setCameraOpen] = useState(false)
  const [ghostOpacity, setGhostOpacity] = useState(0.35)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const batchInputRef = useRef<HTMLInputElement | null>(null)
  const preloadedRef = useRef(false)

  useEffect(() => {
    let mounted = true
    loadOpenCV()
      .then(() => {
        if (mounted) setCvStatus('ready')
      })
      .catch((err) => {
        if (mounted) {
          setCvStatus('error')
          setCvError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      mounted = false
    }
  }, [])

  // Stop camera stream on unmount or close
  const closeCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    setCameraOpen(false)
  }, [])

  useEffect(() => () => closeCamera(), [closeCamera])

  const openCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      })
      streamRef.current = stream
      setCameraOpen(true)
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          videoRef.current.play().catch(() => {})
        }
      })
    } catch (err) {
      alert(`Could not open camera: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const processSingleImage = useCallback(
    async (
      rawImg: ImageData,
      fileName: string,
      currentBaseline: typeof baseline,
      currentStrings: StringCapture[],
      sens: number,
      mode: DiffMode,
      expectedRds: number | null,
      activeRois: NormalizedROI[],
      guardPx: number,
    ) => {
      if (!currentBaseline) {
        setBusyMessage(`Preparing baseline (${fileName})…`)
        const res = await prepareBaseline(rawImg, 850)
        const nextBaseline = {
          fileName,
          image: res.canonicalImage,
          usedPaperQuad: res.usedPaperQuad,
          usedBlueTape: res.usedBlueTape,
          processingMs: res.processingMs,
        }
        return { nextBaseline, nextStrings: [] as StringCapture[] }
      }

      const nextIndex = currentStrings.length + 1
      setBusyMessage(`Aligning & diffing String ${nextIndex} (${fileName})…`)
      const prevImg = currentStrings.length > 0
        ? currentStrings[currentStrings.length - 1].alignedImage
        : currentBaseline.image
      const existingHoles = currentStrings.flatMap((s) => s.holes)

      const res = await alignAndDiffString(
        currentBaseline.image,
        prevImg,
        rawImg,
        nextIndex,
        existingHoles,
        { sensitivity: sens, mode, rois: activeRois, edgeGuardPx: guardPx },
      )

      const capture: StringCapture = {
        index: nextIndex,
        fileName,
        alignedImage: res.alignedImage,
        diffHeatmap: res.diffHeatmap,
        holes: res.newHoles,
        alignmentMethod: res.alignmentMethod,
        rotationDeg: res.rotationDeg,
        processingMs: res.processingMs,
        expectedRounds: expectedRds,
      }
      return {
        nextBaseline: currentBaseline,
        nextStrings: [...currentStrings, capture],
      }
    },
    [],
  )

  // Auto-load a target sequence when opened from Range Day Detail (?rangeDayId=...&photoIds=...)
  useEffect(() => {
    if (cvStatus !== 'ready' || preloadedRef.current) return
    const params = new URLSearchParams(window.location.search)
    const rawIds = params.get('photoIds')
    if (!rawIds) return

    const photoIds = rawIds
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
    if (photoIds.length === 0) return

    preloadedRef.current = true
    const rangeDayId = Number(params.get('rangeDayId'))
    const targetLabel = params.get('label') || 'Range Day Target'
    const token = localStorage.getItem('ay-armory-token')
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

    let cancelled = false
    void (async () => {
      try {
        setBusyMessage(`Loading ${targetLabel} (${photoIds.length} photos)…`)
        const captionById = new Map<number, string | null>()
        if (Number.isInteger(rangeDayId) && rangeDayId > 0) {
          const metaRes = await fetch(`/photos?entityType=range_day&entityId=${rangeDayId}`, { headers })
          if (metaRes.ok) {
            const metaRows = (await metaRes.json()) as Array<{ id: number; caption: string | null }>
            for (const row of metaRows) captionById.set(row.id, row.caption)
          }
        }

        let curBase: typeof baseline = null
        let curStrings: StringCapture[] = []

        for (let i = 0; i < photoIds.length; i++) {
          if (cancelled) return
          const id = photoIds[i]
          const caption = captionById.get(id) ?? null
          const label = caption || `${targetLabel} #${i + 1}`
          setBusyMessage(`Downloading ${label} (${i + 1}/${photoIds.length})…`)
          const res = await fetch(`/photos/${id}`, { headers })
          if (!res.ok) continue
          const blob = await res.blob()
          const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
          const canvas = document.createElement('canvas')
          canvas.width = bitmap.width
          canvas.height = bitmap.height
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(bitmap, 0, 0)
          bitmap.close()
          const rawImg = ctx.getImageData(0, 0, canvas.width, canvas.height)

          const expectedRds = curBase ? parseRoundsFromCaption(caption) : null
          const out = await processSingleImage(
            rawImg,
            label,
            curBase,
            curStrings,
            sensitivity,
            diffMode,
            expectedRds,
            rois,
            edgeGuardPx,
          )
          if (cancelled) return
          curBase = out.nextBaseline
          curStrings = out.nextStrings
          setBaseline(curBase)
          setStrings(curStrings)
          setSelectedFilter(curStrings.length > 0 ? 'all' : 'baseline')
        }
      } catch (err) {
        if (!cancelled) {
          alert(`Failed to load target sequence: ${err instanceof Error ? err.message : String(err)}`)
        }
      } finally {
        if (!cancelled) setBusyMessage(null)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [cvStatus, processSingleImage])

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0 || cvStatus !== 'ready') return
    // Sort by filename (Pixel/iPhone timestamps sort chronologically by name)
    const sorted = Array.from(files).sort((a, b) => a.name.localeCompare(b.name))
    const parsedExpected = expectedRoundsInput.trim() ? Number.parseInt(expectedRoundsInput, 10) : null
    const expectedVal = parsedExpected && Number.isFinite(parsedExpected) && parsedExpected > 0 ? parsedExpected : null

    let curBase = baseline
    let curStrings = strings

    try {
      for (const file of sorted) {
        setBusyMessage(`Decoding ${file.name}…`)
        const rawImg = await fileToImageData(file)
        const out = await processSingleImage(
          rawImg,
          file.name,
          curBase,
          curStrings,
          sensitivity,
          diffMode,
          sorted.length === 1 ? (expectedVal ?? parseRoundsFromCaption(file.name)) : parseRoundsFromCaption(file.name),
          rois,
          edgeGuardPx,
        )
        curBase = out.nextBaseline
        curStrings = out.nextStrings
        setBaseline(curBase)
        setStrings(curStrings)
        if (curStrings.length === 0) {
          setSelectedFilter('baseline')
        } else if (sorted.length === 1) {
          setSelectedFilter(curStrings[curStrings.length - 1].index)
        } else {
          setSelectedFilter('all')
        }
      }
    } catch (err) {
      alert(`Processing failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusyMessage(null)
    }
  }

  const captureFromCamera = async () => {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, 0)
    const rawImg = ctx.getImageData(0, 0, canvas.width, canvas.height)
    closeCamera()

    const parsedExpected = expectedRoundsInput.trim() ? Number.parseInt(expectedRoundsInput, 10) : null
    const expectedVal = parsedExpected && Number.isFinite(parsedExpected) && parsedExpected > 0 ? parsedExpected : null

    try {
      const label = baseline ? `camera-str-${strings.length + 1}.jpg` : 'camera-baseline.jpg'
      const out = await processSingleImage(
        rawImg,
        label,
        baseline,
        strings,
        sensitivity,
        diffMode,
        expectedVal,
        rois,
        edgeGuardPx,
      )
      setBaseline(out.nextBaseline)
      setStrings(out.nextStrings)
      setSelectedFilter(out.nextStrings.length > 0 ? out.nextStrings[out.nextStrings.length - 1].index : 'baseline')
    } catch (err) {
      alert(`Processing failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusyMessage(null)
    }
  }

  // Re-run diffing quickly whenever sensitivity, movement guard, diffMode, or Focus Areas change (without re-aligning!)
  const rerunAllDiffs = useCallback(
    async (
      newSens: number,
      newMode: DiffMode,
      activeRois: NormalizedROI[] = rois,
      guardPx: number = edgeGuardPx,
    ) => {
      if (!baseline || strings.length === 0 || cvStatus !== 'ready') return
      setBusyMessage('Updating diff…')
      try {
        const updated: StringCapture[] = []
        let prevImg = baseline.image
        let accumulatedHoles: DetectedHole[] = []

        for (const s of strings) {
          const manualHoles = s.holes.filter((h) => h.manual)
          const res = await rediffAlignedPair(prevImg, s.alignedImage, s.index, accumulatedHoles, {
            sensitivity: newSens,
            mode: newMode,
            rois: activeRois,
            edgeGuardPx: guardPx,
          })
          const merged = [...res.newHoles, ...manualHoles]
          updated.push({
            ...s,
            diffHeatmap: res.diffHeatmap,
            holes: merged,
            processingMs: res.processingMs,
          })
          prevImg = s.alignedImage
          accumulatedHoles = [...accumulatedHoles, ...merged]
        }
        setStrings(updated)
      } finally {
        setBusyMessage(null)
      }
    },
    [baseline, strings, cvStatus, rois, edgeGuardPx],
  )

  // Determine which image to display on the main canvas
  const activeStringObj =
    typeof selectedFilter === 'number'
      ? strings.find((s) => s.index === selectedFilter) ?? null
      : strings.length > 0
        ? strings[strings.length - 1]
        : null

  const displayImage: ImageData | null = (() => {
    if (!baseline) return null
    if (selectedFilter === 'baseline' || strings.length === 0) return baseline.image
    if (viewMode === 'heatmap' && activeStringObj) return activeStringObj.diffHeatmap
    return activeStringObj ? activeStringObj.alignedImage : baseline.image
  })()

  // Render canvas + Focus Area + hole overlays
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !displayImage) return
    canvas.width = displayImage.width
    canvas.height = displayImage.height
    const ctx = canvas.getContext('2d')!
    ctx.putImageData(displayImage, 0, 0)

    const w = displayImage.width
    const h = displayImage.height

    // Draw all saved Focus Areas + in-progress drag box
    const allBoxes: NormalizedROI[] = [
      ...rois,
      ...(dragBox
        ? [
            {
              x: Math.min(dragBox.x0, dragBox.x1),
              y: Math.min(dragBox.y0, dragBox.y1),
              w: Math.abs(dragBox.x1 - dragBox.x0),
              h: Math.abs(dragBox.y1 - dragBox.y0),
            },
          ]
        : []),
    ].filter((b) => b.w > 0.01 && b.h > 0.01)

    if (allBoxes.length > 0) {
      ctx.save()
      // Dim everything outside the union of Focus Areas using even-odd fill
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      for (const box of allBoxes) {
        ctx.rect(box.x * w, box.y * h, box.w * w, box.h * h)
      }
      ctx.fill('evenodd')

      // Dashed amber border + zone label (Z1, Z2, ...)
      allBoxes.forEach((box, idx) => {
        const rx = box.x * w
        const ry = box.y * h
        const rw = box.w * w
        const rh = box.h * h
        ctx.strokeStyle = '#f59e0b'
        ctx.lineWidth = 2.5
        ctx.setLineDash([8, 6])
        ctx.strokeRect(rx, ry, rw, rh)
        ctx.setLineDash([])

        const tag = `Z${idx + 1}`
        ctx.font = 'bold 11px ui-sans-serif, system-ui, sans-serif'
        const tw = ctx.measureText(tag).width
        ctx.fillStyle = '#f59e0b'
        ctx.beginPath()
        ctx.roundRect(rx + 4, ry + 4, tw + 8, 16, 4)
        ctx.fill()
        ctx.fillStyle = '#09090b'
        ctx.fillText(tag, rx + 8, ry + 15)
      })
      ctx.restore()
    }

    if (viewMode === 'aligned' || selectedFilter === 'baseline') return

    for (const s of strings) {
      const isFocused = selectedFilter === 'all' || selectedFilter === s.index
      const isEarlier = typeof selectedFilter === 'number' && s.index < selectedFilter
      const isLater = typeof selectedFilter === 'number' && s.index > selectedFilter
      if (isLater) continue

      const color = getStringColor(s.index)

      for (const hole of s.holes) {
        const cx = hole.x * w
        const cy = hole.y * h
        const r = Math.max(11, hole.r * w + 5)

        ctx.save()
        if (isEarlier) {
          // Earlier strings shown dimmed so the current string pops
          ctx.globalAlpha = 0.35
          ctx.strokeStyle = '#94a3b8'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(cx, cy, r, 0, Math.PI * 2)
          ctx.stroke()
        } else if (isFocused) {
          // Subtle dark halo for contrast against white paper
          ctx.strokeStyle = 'rgba(0,0,0,0.7)'
          ctx.lineWidth = 5
          ctx.beginPath()
          ctx.arc(cx, cy, r, 0, Math.PI * 2)
          ctx.stroke()

          // Colored ring
          ctx.strokeStyle = color.hex
          ctx.lineWidth = 2.8
          ctx.beginPath()
          ctx.arc(cx, cy, r, 0, Math.PI * 2)
          ctx.stroke()

          // Multi-hit indicator ring
          if (hole.multiHit) {
            ctx.setLineDash([4, 4])
            ctx.strokeStyle = '#ffffff'
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.arc(cx, cy, r + 5, 0, Math.PI * 2)
            ctx.stroke()
            ctx.setLineDash([])
          }

          // String number pill
          const label = hole.multiHit ? `S${s.index}+` : `S${s.index}`
          ctx.font = 'bold 11px ui-sans-serif, system-ui, sans-serif'
          const tw = ctx.measureText(label).width
          const bx = cx + r * 0.72
          const by = cy - r * 0.72
          ctx.fillStyle = color.hex
          ctx.beginPath()
          ctx.roundRect(bx - 3, by - 10, tw + 6, 14, 4)
          ctx.fill()
          ctx.fillStyle = '#09090b'
          ctx.fillText(label, bx, by + 1)
        }
        ctx.restore()
      }
    }
  }, [displayImage, strings, selectedFilter, viewMode, rois, dragBox])

  const getNormPoint = (e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRoi || !canvasRef.current) return
    e.preventDefault()
    canvasRef.current.setPointerCapture(e.pointerId)
    const pt = getNormPoint(e)
    setDragBox({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRoi || !dragBox) return
    e.preventDefault()
    const pt = getNormPoint(e)
    setDragBox((prev) => (prev ? { ...prev, x1: pt.x, y1: pt.y } : null))
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRoi || !dragBox) return
    e.preventDefault()
    const pt = getNormPoint(e)
    const x = Math.min(dragBox.x0, pt.x)
    const y = Math.min(dragBox.y0, pt.y)
    const w = Math.abs(pt.x - dragBox.x0)
    const h = Math.abs(pt.y - dragBox.y0)
    setDragBox(null)
    setDrawingRoi(false)
    if (w > 0.03 && h > 0.03) {
      const nextRois = [...rois, { x, y, w, h }]
      setRois(nextRois)
      rerunAllDiffs(sensitivity, diffMode, nextRois, edgeGuardPx)
    }
  }

  // Tap/click on canvas to remove an existing hole or manually add one to the active string
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (drawingRoi) return
    const canvas = canvasRef.current
    if (!canvas || !displayImage || strings.length === 0 || selectedFilter === 'baseline') return

    const rect = canvas.getBoundingClientRect()
    const nx = (e.clientX - rect.left) / rect.width
    const ny = (e.clientY - rect.top) / rect.height

    const targetStringIndex =
      typeof selectedFilter === 'number' ? selectedFilter : strings[strings.length - 1].index

    // Check if user tapped an existing hole in the active string (or any string if 'all')
    const hitRadiusNorm = 22 / displayImage.width
    let removedId: string | null = null
    let removedFromString: number | null = null

    for (const s of strings) {
      if (selectedFilter !== 'all' && s.index !== targetStringIndex) continue
      for (const h of s.holes) {
        const d = Math.hypot(h.x - nx, (h.y - ny) * (displayImage.height / displayImage.width))
        if (d <= Math.max(hitRadiusNorm, h.r + 0.012)) {
          removedId = h.id
          removedFromString = s.index
          break
        }
      }
      if (removedId) break
    }

    if (removedId && removedFromString !== null) {
      setStrings((prev) =>
        prev.map((s) =>
          s.index === removedFromString ? { ...s, holes: s.holes.filter((h) => h.id !== removedId) } : s,
        ),
      )
      return
    }

    // Otherwise add a manual hole to the active string
    const manualHole: DetectedHole = {
      id: `manual-s${targetStringIndex}-${Date.now()}`,
      x: nx,
      y: ny,
      r: 10 / displayImage.width,
      area: 314,
      score: 1,
      stringIndex: targetStringIndex,
      manual: true,
      multiHit: false,
    }
    setStrings((prev) =>
      prev.map((s) => (s.index === targetStringIndex ? { ...s, holes: [...s.holes, manualHole] } : s)),
    )
  }

  const removeLastString = () => {
    if (strings.length === 0) return
    const next = strings.slice(0, -1)
    setStrings(next)
    setSelectedFilter(next.length > 0 ? next[next.length - 1].index : 'baseline')
  }

  const resetAll = () => {
    setBaseline(null)
    setStrings([])
    setRois([])
    setDrawingRoi(false)
    setDragBox(null)
    setSelectedFilter('all')
    setViewMode('overlay')
  }

  const totalHoles = strings.reduce((acc, s) => acc + s.holes.length, 0)
  const ghostUrl = (() => {
    if (!cameraOpen || !baseline) return null
    const prevImg = strings.length > 0 ? strings[strings.length - 1].alignedImage : baseline.image
    return imageDataToDataUrl(prevImg)
  })()

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-neutral-800 bg-neutral-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <a
              href="/#/tools"
              className="rounded-lg border border-neutral-800 px-2.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-900"
            >
              ← Armory
            </a>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight">Target Lab</h1>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                  MVP Sandbox · On-Device
                </span>
              </div>
              <p className="text-xs text-neutral-400">
                Auto-align &amp; diff target photos across strings — zero server compute, no DB writes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {cvStatus === 'loading' && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300">
                Loading OpenCV…
              </span>
            )}
            {cvStatus === 'ready' && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300">
                OpenCV Ready
              </span>
            )}
            {cvStatus === 'error' && (
              <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-xs text-red-300">
                OpenCV Error
              </span>
            )}
            {baseline && (
              <button
                type="button"
                onClick={resetAll}
                className="rounded-lg border border-neutral-700 px-2.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-800 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </header>

      {cvError && (
        <div className="mx-auto max-w-6xl px-4 pt-4">
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
            Failed to load OpenCV.js: {cvError}
          </div>
        </div>
      )}

      <main className="mx-auto grid max-w-6xl gap-5 px-4 py-5 lg:grid-cols-[1fr_320px]">
        {/* Left: Target Viewer */}
        <section className="flex flex-col gap-3">
          {/* Action / Upload Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900/60 p-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files)
                e.target.value = ''
              }}
            />
            <input
              ref={batchInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFilesSelected(e.target.files)
                e.target.value = ''
              }}
            />

            <button
              type="button"
              disabled={cvStatus !== 'ready' || !!busyMessage}
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-40 cursor-pointer"
            >
              {!baseline ? '+ Upload Baseline Photo' : `+ Add String ${strings.length + 1} Photo`}
            </button>

            <button
              type="button"
              disabled={cvStatus !== 'ready' || !!busyMessage}
              onClick={() => batchInputRef.current?.click()}
              className="rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-xs font-medium text-neutral-100 hover:bg-neutral-700 disabled:opacity-40 cursor-pointer"
            >
              Batch Load Photos
            </button>

            <button
              type="button"
              disabled={cvStatus !== 'ready' || !!busyMessage}
              onClick={openCamera}
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40 cursor-pointer"
            >
              {baseline ? 'Snap w/ Ghost Overlay' : 'Open Camera'}
            </button>

            {baseline && (
              <div className="ml-auto flex items-center gap-1.5">
                <label className="text-[11px] text-neutral-400" htmlFor="expected-rds">
                  Next string rds:
                </label>
                <input
                  id="expected-rds"
                  type="number"
                  min={1}
                  max={100}
                  placeholder="opt"
                  value={expectedRoundsInput}
                  onChange={(e) => setExpectedRoundsInput(e.target.value)}
                  className="w-16 rounded-md border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100 placeholder:text-neutral-600"
                />
              </div>
            )}
          </div>

          {/* String Filter Pills + View Mode Toggle */}
          {baseline && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedFilter('all')}
                  className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition ${
                    selectedFilter === 'all'
                      ? 'bg-white text-neutral-950'
                      : 'border border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                  }`}
                >
                  All ({totalHoles})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFilter('baseline')}
                  className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition ${
                    selectedFilter === 'baseline'
                      ? 'bg-neutral-200 text-neutral-950'
                      : 'border border-neutral-700 text-neutral-400 hover:bg-neutral-800'
                  }`}
                >
                  Baseline
                </button>
                {strings.map((s) => {
                  const color = getStringColor(s.index)
                  const active = selectedFilter === s.index
                  return (
                    <button
                      key={s.index}
                      type="button"
                      onClick={() => setSelectedFilter(s.index)}
                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition ${
                        active
                          ? `${color.bg} ${color.text} ${color.border} ring-1 ring-current`
                          : 'border-neutral-800 bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
                      }`}
                    >
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: color.hex }}
                      />
                      Str {s.index} ({s.holes.length})
                    </button>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDrawingRoi((v) => !v)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer transition ${
                    drawingRoi
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : rois.length > 0
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                        : 'border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
                  }`}
                >
                  {drawingRoi ? 'Drag box on target…' : `+ Focus Area${rois.length > 0 ? ` (${rois.length})` : ''}`}
                </button>
                {rois.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    title={`Remove Zone ${idx + 1}`}
                    onClick={() => {
                      const next = rois.filter((__, i) => i !== idx)
                      setRois(next)
                      rerunAllDiffs(sensitivity, diffMode, next, edgeGuardPx)
                    }}
                    className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-300 hover:bg-red-500/20 hover:text-red-300 cursor-pointer"
                  >
                    Z{idx + 1} ×
                  </button>
                ))}
                {rois.length > 1 && !drawingRoi && (
                  <button
                    type="button"
                    onClick={() => {
                      setRois([])
                      rerunAllDiffs(sensitivity, diffMode, [], edgeGuardPx)
                    }}
                    className="rounded-lg border border-neutral-700 px-2 py-1 text-xs text-neutral-400 hover:text-neutral-200 cursor-pointer"
                  >
                    Clear All
                  </button>
                )}

                <div className="flex rounded-lg border border-neutral-800 bg-neutral-900 p-0.5 text-xs">
                  {(['overlay', 'aligned', 'heatmap'] as ViewMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setViewMode(m)}
                      className={`rounded-md px-2.5 py-1 capitalize cursor-pointer ${
                        viewMode === m
                          ? 'bg-neutral-700 font-medium text-white'
                          : 'text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      {m === 'heatmap' ? 'Diff Heatmap' : m}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Canvas Frame */}
          <div className="relative flex min-h-[420px] items-center justify-center overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/40 p-3">
            {busyMessage && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-neutral-950/75 backdrop-blur-xs">
                <div className="rounded-xl border border-neutral-700 bg-neutral-900 px-4 py-3 text-xs font-medium text-neutral-100 shadow-lg">
                  {busyMessage}
                </div>
              </div>
            )}

            {!baseline ? (
              <div className="max-w-md text-center py-12">
                <p className="text-sm font-medium text-neutral-200">
                  Drop or select your target photos to start
                </p>
                <p className="mt-1.5 text-xs text-neutral-400">
                  Use <strong>Batch Load Photos</strong> to select your baseline + string photos all at once
                  (they’ll sort by filename/timestamp), or add them one by one after each string.
                </p>
                <p className="mt-3 text-[11px] text-neutral-500">
                  Handles portrait ↔ landscape flips and moving shadows automatically.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <canvas
                  ref={canvasRef}
                  onClick={handleCanvasClick}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className={`max-h-[72vh] w-auto max-w-full rounded-lg border shadow-xl touch-none ${
                    drawingRoi ? 'border-amber-400 cursor-crosshair' : 'border-neutral-800 cursor-crosshair'
                  }`}
                />
                {drawingRoi ? (
                  <p className="text-[11px] text-amber-300">
                    Click and drag a box over the target area to ignore moving background/edges.
                  </p>
                ) : (
                  strings.length > 0 && selectedFilter !== 'baseline' && (
                    <p className="text-[11px] text-neutral-500">
                      Tip: Tap any ring to remove a false positive, or tap an empty spot to manually add a hole to{' '}
                      <span className="text-neutral-300">
                        String {typeof selectedFilter === 'number' ? selectedFilter : strings[strings.length - 1].index}
                      </span>
                      .
                    </p>
                  )
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Controls & Diagnostics */}
        <aside className="flex flex-col gap-4">
          {/* Tuning Card */}
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Diff Tuning
            </h2>

            <div className="mt-3 space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-neutral-300">Sensitivity</span>
                  <span className="font-mono text-neutral-400">{sensitivity}</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={95}
                  value={sensitivity}
                  onChange={(e) => setSensitivity(Number(e.target.value))}
                  onMouseUp={() => rerunAllDiffs(sensitivity, diffMode)}
                  onTouchEnd={() => rerunAllDiffs(sensitivity, diffMode)}
                  className="mt-1.5 w-full accent-white cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-neutral-500">
                  <span>Strict (fewer false hits)</span>
                  <span>Sensitive (tiny/faint)</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-neutral-300">Movement Tolerance</span>
                  <span className="font-mono text-neutral-400">{edgeGuardPx} px</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={7}
                  step={1}
                  value={edgeGuardPx}
                  onChange={(e) => setEdgeGuardPx(Number(e.target.value))}
                  onMouseUp={() => rerunAllDiffs(sensitivity, diffMode, rois, edgeGuardPx)}
                  onTouchEnd={() => rerunAllDiffs(sensitivity, diffMode, rois, edgeGuardPx)}
                  className="mt-1.5 w-full accent-white cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-neutral-500">
                  <span>Tight (1px)</span>
                  <span>Forgiving (7px wobble)</span>
                </div>
              </div>

              <div>
                <span className="text-xs text-neutral-300">Target Type</span>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'auto', label: 'Auto (Bright + Dark)' },
                      { id: 'paper', label: 'Dark Only' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDiffMode(opt.id)
                        rerunAllDiffs(sensitivity, opt.id)
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                        diffMode === opt.id
                          ? 'border-white bg-white text-neutral-950'
                          : 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {strings.length > 0 && (
                <button
                  type="button"
                  disabled={!!busyMessage}
                  onClick={() => rerunAllDiffs(sensitivity, diffMode)}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-800 py-1.5 text-xs font-medium text-neutral-200 hover:bg-neutral-700 cursor-pointer"
                >
                  Re-run Diff Now
                </button>
              )}
            </div>
          </div>

          {/* Session Log / Telemetry */}
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                Captures ({strings.length} {strings.length === 1 ? 'string' : 'strings'})
              </h2>
              {strings.length > 0 && (
                <button
                  type="button"
                  onClick={removeLastString}
                  className="text-[11px] text-neutral-400 hover:text-red-400 cursor-pointer"
                >
                  Undo last
                </button>
              )}
            </div>

            {!baseline ? (
              <p className="mt-3 text-xs text-neutral-500">No photos loaded yet.</p>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-neutral-200">Baseline</span>
                    <span className="font-mono text-[10px] text-neutral-500">
                      {baseline.processingMs} ms
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-neutral-400">{baseline.fileName}</div>
                  <div className="mt-1 text-[10px] text-neutral-500">
                    {baseline.usedBlueTape
                      ? 'Blue tape locked & deskewed'
                      : baseline.usedPaperQuad
                        ? 'Paper quad detected & deskewed'
                        : 'Full-frame canonical'}
                  </div>
                </div>

                {strings.map((s) => {
                  const color = getStringColor(s.index)
                  const multiCount = s.holes.filter((h) => h.multiHit).length
                  const manualCount = s.holes.filter((h) => h.manual).length
                  return (
                    <button
                      key={s.index}
                      type="button"
                      onClick={() => setSelectedFilter(s.index)}
                      className={`w-full rounded-lg border p-2.5 text-left text-xs transition cursor-pointer ${
                        selectedFilter === s.index
                          ? `${color.border} ${color.bg}`
                          : 'border-neutral-800 bg-neutral-950/60 hover:bg-neutral-900'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 font-semibold text-neutral-100">
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: color.hex }}
                          />
                          String {s.index}
                        </span>
                        <span className="font-mono text-[11px] text-neutral-200">
                          {s.holes.length} new
                          {s.expectedRounds ? ` / ${s.expectedRounds} rds` : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-neutral-400">{s.fileName}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-neutral-500">
                        <span>{s.alignmentMethod}</span>
                        {s.rotationDeg !== 0 && <span>· rot {s.rotationDeg}°</span>}
                        <span>· {s.processingMs} ms</span>
                        {multiCount > 0 && <span className="text-amber-400">· {multiCount} large/torn</span>}
                        {manualCount > 0 && <span className="text-cyan-400">· {manualCount} manual</span>}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </aside>
      </main>

      {/* Ghost-Overlay Camera Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black anim-backdrop">
          <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
            <span className="text-xs font-semibold text-white">
              {baseline ? `Align Target — String ${strings.length + 1}` : 'Snap Baseline Target'}
            </span>
            <button
              type="button"
              onClick={closeCamera}
              className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-300 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="relative flex-1 overflow-hidden">
            <video
              ref={videoRef}
              playsInline
              muted
              className="h-full w-full object-contain"
            />
            {ghostUrl && (
              <img
                src={ghostUrl}
                alt="Previous target ghost"
                style={{ opacity: ghostOpacity }}
                className="pointer-events-none absolute inset-0 h-full w-full object-contain"
              />
            )}
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-neutral-800 bg-neutral-950 px-4 py-4">
            {ghostUrl ? (
              <label className="flex items-center gap-2 text-xs text-neutral-400">
                Ghost
                <input
                  type="range"
                  min={0}
                  max={0.7}
                  step={0.05}
                  value={ghostOpacity}
                  onChange={(e) => setGhostOpacity(Number(e.target.value))}
                  className="w-24 accent-cyan-400"
                />
              </label>
            ) : (
              <span className="text-xs text-neutral-500">Fill frame with target</span>
            )}
            <button
              type="button"
              onClick={captureFromCamera}
              className="rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-neutral-200 cursor-pointer"
            >
              Capture
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
