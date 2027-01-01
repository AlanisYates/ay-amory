import { useEffect, useMemo, useRef, useState } from 'react'
import { FoundationsView } from './FoundationsView'
import {
  buildPreviewUrl,
  SCREEN_CATALOG,
  SCREEN_CATEGORIES,
  type ScreenCategory,
  type ScreenSpec,
} from './scenarios'
import { buildColorwayCss, COLORWAY_PRESETS } from './tokens'

type GalleryTab = 'wall' | 'foundations'
type ThemeMode = 'dark' | 'light' | 'both'
type ViewportKey = 'phone' | 'ipad' | 'desktop'

const VIEWPORTS: Record<ViewportKey, { label: string; width: number; height: number; defaultScale: number }> = {
  phone: { label: 'Phone · 390×844', width: 390, height: 844, defaultScale: 0.72 },
  ipad: { label: 'iPad · 768×1024', width: 768, height: 1024, defaultScale: 0.5 },
  desktop: { label: 'Desktop · 1280×800', width: 1280, height: 800, defaultScale: 0.42 },
}

const SCALE_OPTIONS = [0.42, 0.5, 0.65, 0.72, 0.85, 1]

interface ArtboardFrameProps {
  spec: ScreenSpec
  theme: 'dark' | 'light'
  viewport: ViewportKey
  scale: number
  colorwayId: string
  customAccent: string | null
  reloadNonce: number
  eager?: boolean
  onRegisterIframe: (key: string, el: HTMLIFrameElement | null) => void
}

function ArtboardFrame({
  spec,
  theme,
  viewport,
  scale,
  colorwayId,
  customAccent,
  reloadNonce,
  eager = false,
  onRegisterIframe,
}: ArtboardFrameProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [mounted, setMounted] = useState(eager)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (eager || mounted) return
    const node = hostRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setMounted(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMounted(true)
          io.disconnect()
        }
      },
      { rootMargin: '500px 0px' },
    )
    io.observe(node)
    return () => io.disconnect()
  }, [eager, mounted])

  // Base preview URL excludes colorway so colorway changes broadcast live via postMessage (and onLoad) without reloading iframes
  const src = useMemo(() => {
    const base = buildPreviewUrl(spec, {
      theme,
      colorwayId: 'recon-green',
      customAccent: null,
    })
    return reloadNonce > 0 ? `${base}${base.includes('?') ? '&' : '?'}_r=${reloadNonce}` : base
  }, [spec, theme, reloadNonce])

  const vp = VIEWPORTS[viewport]
  const scaledW = Math.round(vp.width * scale)
  const scaledH = Math.round(vp.height * scale)
  const frameKey = `${spec.id}:${theme}:${reloadNonce}`

  return (
    <div
      ref={hostRef}
      className="relative overflow-hidden rounded-[22px] border border-[var(--border)] bg-black shadow-lg shrink-0"
      style={{ width: scaledW, height: scaledH }}
    >
      {!loaded && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--well)] text-[var(--muted)] z-10 pointer-events-none">
          <div className="h-5 w-5 rounded-full border-2 border-[var(--border)] border-t-[var(--accent)] animate-spin" />
          <span className="recon-micro">LOADING {theme.toUpperCase()}…</span>
        </div>
      )}
      {mounted && (
        <iframe
          key={frameKey}
          ref={(el) => onRegisterIframe(frameKey, el)}
          src={src}
          title={`${spec.title} (${theme})`}
          onLoad={(e) => {
            setLoaded(true)
            const win = e.currentTarget.contentWindow
            if (win) {
              win.postMessage(
                { type: 'ds:colorway', presetId: colorwayId, customAccent },
                window.location.origin,
              )
            }
          }}
          style={{
            width: vp.width,
            height: vp.height,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            border: 0,
          }}
          className="block bg-[var(--bg)]"
        />
      )}
    </div>
  )
}

export default function DesignSystemGallery() {
  const [tab, setTab] = useState<GalleryTab>('wall')
  const [themeMode, setThemeMode] = useState<ThemeMode>('dark')
  const [viewport, setViewport] = useState<ViewportKey>('phone')
  const [scale, setScale] = useState<number>(VIEWPORTS.phone.defaultScale)
  const [category, setCategory] = useState<'all' | ScreenCategory>('all')
  const [search, setSearch] = useState('')
  const [colorwayId, setColorwayId] = useState<string>('recon-green')
  const [customAccent, setCustomAccent] = useState<string | null>(null)
  const [reloadMap, setReloadMap] = useState<Record<string, number>>({})
  const [inspectSpec, setInspectSpec] = useState<ScreenSpec | null>(null)
  const [inspectTheme, setInspectTheme] = useState<'dark' | 'light'>('dark')
  const [inspectViewport, setInspectViewport] = useState<ViewportKey>('phone')

  const iframeMapRef = useRef<Map<string, HTMLIFrameElement>>(new Map())

  const registerIframe = (key: string, el: HTMLIFrameElement | null) => {
    if (el) iframeMapRef.current.set(key, el)
    else iframeMapRef.current.delete(key)
  }

  // Sync outer gallery chrome theme
  const shellTheme: 'dark' | 'light' = themeMode === 'light' ? 'light' : 'dark'
  useEffect(() => {
    document.documentElement.classList.toggle('dark', shellTheme === 'dark')
  }, [shellTheme])

  // Apply colorway override to outer gallery shell + broadcast to all mounted iframes
  useEffect(() => {
    const styleId = 'ds-gallery-colorway'
    let el = document.getElementById(styleId) as HTMLStyleElement | null
    const css = buildColorwayCss(colorwayId, customAccent)
    if (!css) {
      el?.remove()
    } else {
      if (!el) {
        el = document.createElement('style')
        el.id = styleId
        document.head.appendChild(el)
      }
      el.textContent = css
    }

    for (const iframe of iframeMapRef.current.values()) {
      iframe.contentWindow?.postMessage(
        { type: 'ds:colorway', presetId: colorwayId, customAccent },
        window.location.origin,
      )
    }
  }, [colorwayId, customAccent])

  // Escape closes inspect modal
  useEffect(() => {
    if (!inspectSpec) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectSpec(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inspectSpec])

  const filteredScreens = useMemo(() => {
    const q = search.trim().toLowerCase()
    return SCREEN_CATALOG.filter((s) => {
      if (category !== 'all' && s.category !== category) return false
      if (!q) return true
      const hay = `${s.title} ${s.subtitle} ${s.badges.join(' ')} ${s.scenario}`.toLowerCase()
      return hay.includes(q)
    })
  }, [category, search])

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: SCREEN_CATALOG.length }
    for (const s of SCREEN_CATALOG) {
      counts[s.category] = (counts[s.category] ?? 0) + 1
    }
    return counts
  }, [])

  const handleViewportChange = (next: ViewportKey) => {
    setViewport(next)
    setScale(VIEWPORTS[next].defaultScale)
  }

  const bumpReload = (id: string) => {
    setReloadMap((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }))
  }

  const openInspect = (spec: ScreenSpec) => {
    setInspectSpec(spec)
    setInspectTheme(themeMode === 'light' ? 'light' : 'dark')
    setInspectViewport(viewport)
  }

  const activePreset = COLORWAY_PRESETS.find((p) => p.id === colorwayId) ?? COLORWAY_PRESETS[0]
  const themesToRender: ('dark' | 'light')[] = themeMode === 'both' ? ['dark', 'light'] : [themeMode]

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      {/* Top Sticky Workbench Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/95 backdrop-blur">
        <div className="mx-auto max-w-[1680px] px-4 sm:px-6 py-3 space-y-3">
          {/* Row 1: Brand, Tabs, Back to App */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <a
                href="/"
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)] transition-colors"
              >
                ← App
              </a>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-bold tracking-tight">ay-armory · Design System &amp; QA Wall</h1>
                  <span className="px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold bg-[var(--accent-soft)] text-[var(--accent)]">
                    LIVE COMPONENTS
                  </span>
                </div>
                <p className="recon-micro mt-0.5">
                  {activePreset.name.toUpperCase()}
                  {customAccent ? ` · CUSTOM ${customAccent.toUpperCase()}` : ''} · ZERO-DRIFT MOCK HARNESS
                </p>
              </div>
            </div>

            {/* Primary View Tabs */}
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--well)] p-1">
              <button
                type="button"
                onClick={() => setTab('wall')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  tab === 'wall'
                    ? 'bg-[var(--card)] text-[var(--fg)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--fg)]'
                }`}
              >
                Screen Wall ({SCREEN_CATALOG.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('foundations')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  tab === 'foundations'
                    ? 'bg-[var(--card)] text-[var(--fg)] shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--fg)]'
                }`}
              >
                Foundations &amp; Tokens
              </button>
            </div>
          </div>

          {/* Row 2: Theme, Viewport, Scale & Live Colorway Tester */}
          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[var(--border)]">
            {/* Theme toggle */}
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--well)] p-0.5">
              {([
                { id: 'dark', label: 'Dark' },
                { id: 'light', label: 'Light' },
                ...(tab === 'wall' ? [{ id: 'both', label: 'Dark + Light' }] : []),
              ] as { id: ThemeMode; label: string }[]).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setThemeMode(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                    themeMode === opt.id
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {tab === 'wall' && (
              <>
                {/* Viewport selector */}
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--well)] p-0.5">
                  {(Object.keys(VIEWPORTS) as ViewportKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleViewportChange(key)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                        viewport === key
                          ? 'bg-[var(--card)] text-[var(--fg)] shadow-sm'
                          : 'text-[var(--muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {key === 'phone' ? 'Phone' : key === 'ipad' ? 'iPad' : 'Desktop'}
                    </button>
                  ))}
                </div>

                {/* Zoom scale */}
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] px-2.5 py-1 text-xs text-[var(--muted)]">
                  <span className="recon-micro">ZOOM</span>
                  <select
                    aria-label="Zoom scale"
                    value={String(scale)}
                    onChange={(e) => setScale(Number(e.target.value))}
                    className="bg-transparent text-xs font-mono font-semibold text-[var(--fg)] focus:outline-none cursor-pointer pr-5"
                  >
                    {SCALE_OPTIONS.map((s) => (
                      <option key={s} value={s} className="bg-[var(--card)] text-[var(--fg)]">
                        {Math.round(s * 100)}%
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {/* Live Colorway Swatch Tester */}
            <div className="flex flex-wrap items-center gap-1.5 ml-auto">
              <span className="recon-micro mr-1 hidden xl:inline">COLORWAY TESTER</span>
              {COLORWAY_PRESETS.map((preset) => {
                const active = colorwayId === preset.id && !customAccent
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => {
                      setColorwayId(preset.id)
                      setCustomAccent(null)
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium cursor-pointer transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]'
                        : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/20"
                      style={{ background: shellTheme === 'dark' ? preset.swatchDark : preset.swatchLight }}
                    />
                    <span className="hidden md:inline">{preset.name.replace('Recon ', '').replace('Anduril ', '')}</span>
                  </button>
                )
              })}

              {/* Custom Accent Hex Picker */}
              <label
                title="Test any custom accent hex live across every screen"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium cursor-pointer ${
                  customAccent
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]'
                    : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--fg)]'
                }`}
              >
                <input
                  type="color"
                  aria-label="Custom accent color"
                  value={customAccent ?? '#22C55E'}
                  onChange={(e) => setCustomAccent(e.target.value)}
                  className="w-3.5 h-3.5 rounded border-0 bg-transparent p-0 cursor-pointer"
                />
                <span className="font-mono text-[11px]">{customAccent ? customAccent.toUpperCase() : 'Custom'}</span>
              </label>
              {customAccent && (
                <button
                  type="button"
                  onClick={() => setCustomAccent(null)}
                  className="text-[11px] font-mono text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer px-1"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Row 3 (Wall only): Category pills & Search */}
          {tab === 'wall' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
              <div className="flex flex-wrap items-center gap-1.5">
                {SCREEN_CATEGORIES.map((cat) => {
                  const active = category === cat.id
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--fg)] text-[var(--bg)]'
                          : 'bg-[var(--well)] text-[var(--muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {cat.label}{' '}
                      <span className="font-mono text-[10px] opacity-70">{categoryCounts[cat.id] ?? 0}</span>
                    </button>
                  )
                })}
              </div>

              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter screens, states, tags…"
                className="w-full sm:w-60 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] text-xs text-[var(--fg)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1680px] px-4 sm:px-6 py-6">
        {tab === 'foundations' ? (
          <FoundationsView previewTheme={shellTheme} />
        ) : filteredScreens.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] p-12 text-center">
            <p className="text-sm text-[var(--muted)]">No screens match &ldquo;{search}&rdquo;.</p>
            <button
              type="button"
              onClick={() => {
                setCategory('all')
                setSearch('')
              }}
              className="mt-3 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)] cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-6 items-start">
            {filteredScreens.map((spec) => {
              const reloadNonce = reloadMap[spec.id] ?? 0
              const standaloneUrl = buildPreviewUrl(spec, {
                theme: shellTheme,
                colorwayId,
                customAccent,
              })
              return (
                <article
                  key={spec.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 flex flex-col gap-3 max-w-full"
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="text-sm font-bold text-[var(--fg)]">{spec.title}</h2>
                        {spec.badges.map((b) => (
                          <span
                            key={b}
                            className="font-mono text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--well)] text-[var(--muted)] border border-[var(--border)]"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs text-[var(--muted)] mt-0.5 max-w-[42ch]">{spec.subtitle}</p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => bumpReload(spec.id)}
                        title="Reset mocked state for this screen"
                        className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--well)] text-[11px] font-medium text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => openInspect(spec)}
                        className="px-2.5 py-1 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] text-[11px] font-semibold cursor-pointer hover:opacity-90"
                      >
                        Inspect
                      </button>
                      <a
                        href={standaloneUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open isolated preview in new tab"
                        className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--well)] text-[11px] font-medium text-[var(--muted)] hover:text-[var(--fg)]"
                      >
                        ↗
                      </a>
                    </div>
                  </div>

                  {/* Artboard Frame(s): Single or Dark+Light Side-by-Side */}
                  <div className="flex flex-wrap gap-3 items-start overflow-x-auto pb-1">
                    {themesToRender.map((t) => (
                      <div key={t} className="flex flex-col gap-1.5">
                        {themeMode === 'both' && (
                          <span className="recon-micro pl-1">
                            {t.toUpperCase()} · {VIEWPORTS[viewport].width}×{VIEWPORTS[viewport].height}
                          </span>
                        )}
                        <ArtboardFrame
                          spec={spec}
                          theme={t}
                          viewport={viewport}
                          scale={scale}
                          colorwayId={colorwayId}
                          customAccent={customAccent}
                          reloadNonce={reloadNonce}
                          onRegisterIframe={registerIframe}
                        />
                      </div>
                    ))}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </main>

      {/* Full-Size Interactive QA Inspect Modal */}
      {inspectSpec && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/80 backdrop-blur-sm p-3 sm:p-5 anim-backdrop"
          onClick={() => setInspectSpec(null)}
        >
          <div
            className="mx-auto flex flex-col w-full max-w-[1440px] max-h-full rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border)] bg-[var(--card)]">
              <div className="min-w-0">
                <p className="recon-micro">INTERACTIVE QA SANDBOX · LIVE MOCK API</p>
                <h3 className="text-sm font-bold text-[var(--fg)] truncate">
                  {inspectSpec.title} — <span className="font-normal text-[var(--muted)]">{inspectSpec.subtitle}</span>
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Modal Theme */}
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--well)] p-0.5">
                  {(['dark', 'light'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setInspectTheme(t)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        inspectTheme === t
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'text-[var(--muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {t === 'dark' ? 'Dark' : 'Light'}
                    </button>
                  ))}
                </div>

                {/* Modal Viewport */}
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--well)] p-0.5">
                  {(Object.keys(VIEWPORTS) as ViewportKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setInspectViewport(key)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        inspectViewport === key
                          ? 'bg-[var(--card)] text-[var(--fg)] shadow-sm'
                          : 'text-[var(--muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {key === 'phone' ? 'Phone' : key === 'ipad' ? 'iPad' : 'Desktop'}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => bumpReload(`inspect:${inspectSpec.id}`)}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)] cursor-pointer"
                >
                  Reset State
                </button>
                <a
                  href={buildPreviewUrl(inspectSpec, { theme: inspectTheme, colorwayId, customAccent })}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--well)] text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)]"
                >
                  Open Tab ↗
                </a>
                <button
                  type="button"
                  onClick={() => setInspectSpec(null)}
                  className="px-3 py-1.5 rounded-lg bg-[var(--fg)] text-[var(--bg)] text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            {/* Modal Canvas */}
            <div className="flex-1 overflow-auto bg-[var(--bg)] p-6 flex items-start justify-center">
              <ArtboardFrame
                spec={inspectSpec}
                theme={inspectTheme}
                viewport={inspectViewport}
                scale={inspectViewport === 'desktop' ? 0.9 : 1}
                colorwayId={colorwayId}
                customAccent={customAccent}
                reloadNonce={reloadMap[`inspect:${inspectSpec.id}`] ?? 0}
                eager
                onRegisterIframe={registerIframe}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
