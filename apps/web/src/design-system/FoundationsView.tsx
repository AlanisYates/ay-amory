import { useState } from 'react'
import { DESIGN_TOKENS_JSON, RECON_TOKENS, type TokenCategory } from './tokens'

const CATEGORY_META: { id: TokenCategory; title: string; subtitle: string }[] = [
  { id: 'surface', title: 'Surfaces & Borders', subtitle: 'Pure neutral black/light bento layering with 1px hairlines' },
  { id: 'text', title: 'Typography Ink', subtitle: 'High-contrast hierarchy from KPI figures down to .recon-micro labels' },
  { id: 'semantic', title: 'Semantic & Status Accents', subtitle: 'Tactical green primary, amber warnings, and crimson live/overdue states' },
  { id: 'chart', title: 'Data Visualization', subtitle: 'Recharts palette for ammo burndown, weekly firing, and range activity' },
]

export function FoundationsView({ previewTheme }: { previewTheme: 'dark' | 'light' }) {
  const [copied, setCopied] = useState<string | null>(null)

  const copyToken = (text: string) => {
    void navigator.clipboard?.writeText(text)
    setCopied(text)
    window.setTimeout(() => setCopied((c) => (c === text ? null : c)), 1400)
  }

  const downloadTokensJson = () => {
    const blob = new Blob([JSON.stringify(DESIGN_TOKENS_JSON, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'ay-armory-recon-tokens.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-10 pb-16">
      {/* Intro & Export */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
        <div className="space-y-1">
          <p className="recon-micro">RECON BLACK/GREEN · FLAT BENTO DESIGN SYSTEM</p>
          <h2 className="text-xl font-bold tracking-tight text-[var(--fg)]">Foundations, Tokens &amp; Primitives</h2>
          <p className="text-sm text-[var(--muted)] max-w-2xl">
            Single source of truth synced directly with <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--well)] text-[var(--fg)]">apps/web/src/index.css</code>.
            Switch themes or live colorways in the top bar to test every token and primitive instantly.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadTokensJson}
          className="px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 transition-opacity"
        >
          Export tokens.json (W3C)
        </button>
      </div>

      {/* Color Token Matrix */}
      <section className="space-y-6">
        {CATEGORY_META.map((cat) => {
          const items = RECON_TOKENS.filter((t) => t.category === cat.id)
          return (
            <div key={cat.id} className="space-y-3">
              <div>
                <p className="recon-micro">{cat.title}</p>
                <p className="text-xs text-[var(--muted)] mt-0.5">{cat.subtitle}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {items.map((tok) => {
                  const activeVal = previewTheme === 'dark' ? tok.dark : tok.light
                  const varCall = `var(${tok.cssVar})`
                  return (
                    <button
                      key={tok.cssVar}
                      type="button"
                      onClick={() => copyToken(varCall)}
                      className="text-left rounded-xl border border-[var(--border)] bg-[var(--card)] p-3.5 hover:border-[var(--accent)] transition-colors cursor-pointer flex items-center gap-3.5"
                    >
                      <span
                        className="h-11 w-11 rounded-lg border border-[var(--border)] shrink-0 shadow-inner"
                        style={{ background: `var(${tok.cssVar})` }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--fg)] truncate">{tok.name}</span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--well)] text-[var(--muted)] shrink-0">
                            {copied === varCall ? 'Copied!' : tok.cssVar}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--muted)] truncate mt-0.5">{tok.usage}</p>
                        <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-[var(--subtle)]">
                          <span>Dark: {tok.dark}</span>
                          <span>·</span>
                          <span>Light: {tok.light}</span>
                          <span className="sr-only">Active: {activeVal}</span>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </section>

      {/* Surface Elevation + Typography */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 space-y-4">
          <p className="recon-micro">SURFACE HIERARCHY (FLAT BENTO)</p>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="recon-micro">--BG · CANVAS</span>
              <span className="font-mono text-[11px] text-[var(--muted)]">Level 0</span>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="recon-micro">--CARD · BENTO SURFACE</span>
                <span className="font-mono text-[11px] text-[var(--muted)]">Level 1 · 1px border</span>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--well)] p-3 flex items-center justify-between">
                <span className="recon-micro">--WELL · INSET CONTROL / TRACK</span>
                <span className="font-mono text-[11px] text-[var(--accent)] font-semibold">Level 2</span>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 space-y-4">
          <p className="recon-micro">TYPOGRAPHY &amp; ENGINEERED MONO SCALE</p>
          <div className="divide-y divide-[var(--border)]">
            <div className="py-2.5 flex items-baseline justify-between gap-4">
              <span className="text-3xl font-bold tracking-tight tabular-nums text-[var(--fg)]">2,310</span>
              <span className="font-mono text-[10px] text-[var(--subtle)]">KPI Figure · 30px Bold Tabular</span>
            </div>
            <div className="py-2.5 flex items-baseline justify-between gap-4">
              <span className="text-xl font-bold tracking-tight text-[var(--fg)]">MK18 Mod 1</span>
              <span className="font-mono text-[10px] text-[var(--subtle)]">Page / Card Title · 20px Bold</span>
            </div>
            <div className="py-2.5 flex items-baseline justify-between gap-4">
              <span className="text-sm text-[var(--muted)]">10.3&quot; SBR · Aimpoint T2 · SureFire RC2</span>
              <span className="font-mono text-[10px] text-[var(--subtle)]">Body Metadata · 14px Muted</span>
            </div>
            <div className="py-2.5 flex items-baseline justify-between gap-4">
              <span className="recon-micro">TOTAL ROUNDS ON HAND · 5.56 NATO</span>
              <span className="font-mono text-[10px] text-[var(--subtle)]">.recon-micro · 10px Mono 0.09em</span>
            </div>
          </div>
        </div>
      </section>

      {/* UI Primitives: Buttons, Bars, Badges, Inputs */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 space-y-6">
        <p className="recon-micro">CORE UI PRIMITIVES (CLEAN LINES &amp; BARS)</p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Buttons */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[var(--fg)]">Buttons</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-[var(--accent-fg)]">
                Primary Action
              </button>
              <button type="button" className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--fg)] text-[var(--bg)]">
                Contrast CTA
              </button>
              <button type="button" className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-[var(--border)] bg-[var(--card)] text-[var(--fg)]">
                Secondary
              </button>
              <button type="button" className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--danger)] text-white">
                Danger / End
              </button>
            </div>
          </div>

          {/* Status Chips */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[var(--fg)]">Status Chips</p>
            <div className="flex flex-wrap gap-2">
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[var(--accent-soft)] text-[var(--accent)]">
                NFA Approved
              </span>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[var(--warn-soft)] text-[var(--warn)]">
                Low Stock · 120 rds
              </span>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[var(--danger-soft)] text-[var(--danger)]">
                Cleaning Overdue
              </span>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[var(--well)] text-[var(--muted)] border border-[var(--border)]">
                Brass Only
              </span>
            </div>
          </div>

          {/* Progress Bars */}
          <div className="space-y-3">
            <p className="text-xs font-semibold text-[var(--fg)]">Clean Progress Bars</p>
            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[10px]">
                <span className="text-[var(--muted)]">9MM STOCK</span>
                <span className="text-[var(--accent)]">1,450 RDS</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--well)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: '78%' }} />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[10px]">
                <span className="text-[var(--muted)]">.300 BLK</span>
                <span className="text-[var(--warn)]">120 RDS · LOW</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--well)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--warn)]" style={{ width: '24%' }} />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[10px]">
                <span className="text-[var(--muted)]">STACCATO CLEAN</span>
                <span className="text-[var(--danger)]">720 / 500 OVERDUE</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--well)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--danger)]" style={{ width: '100%' }} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Adaptive Bottom Navigation States */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 space-y-5">
        <div>
          <p className="recon-micro">ADAPTIVE BOTTOM NAVIGATION (#TABBAR)</p>
          <p className="text-xs text-[var(--muted)] mt-1">
            Mobile (&lt; 768px) renders the inverted <strong>Dynamic Island</strong> pill; iPad &amp; Desktop (&ge; 768px) expands into the translucent <strong>Glass Split</strong> capsule + detached action orb.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {([
            { label: 'Default · Start', state: 'default' as const },
            { label: 'Staged Pack Ready', state: 'staged' as const },
            { label: 'Live Session · Rec', state: 'rec' as const },
          ]).map((navCase) => (
            <div key={navCase.state} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 space-y-4">
              <span className="recon-micro">{navCase.label}</span>

              {/* Mobile Dynamic Island Preview */}
              <div className="space-y-1.5">
                <p className="font-mono text-[10px] text-[var(--subtle)]">Mobile Dynamic Island</p>
                <div className="flex justify-center">
                  <div
                    className="inline-flex items-center gap-1 px-1.5 py-1.5 rounded-full shadow-lg"
                    style={{ background: 'var(--fg)', color: 'var(--bg)' }}
                  >
                    <span
                      className="px-3 py-1.5 rounded-full text-[11px] font-semibold"
                      style={{ background: 'color-mix(in srgb, var(--bg) 16%, transparent)' }}
                    >
                      Home
                    </span>
                    <span className="px-2 py-1.5 text-[11px] opacity-60">Range</span>
                    <span className="px-2 py-1.5 text-[11px] opacity-60">Ammo</span>
                    <span className="relative px-2 py-1.5 text-[11px] opacity-60">
                      Guns
                      <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--danger)]" />
                    </span>
                    <span className="w-px h-4 mx-0.5 opacity-25 bg-current" />
                    <span
                      className="px-3 py-1.5 rounded-full font-mono text-[11px] font-bold uppercase"
                      style={
                        navCase.state === 'rec'
                          ? { background: 'var(--danger)', color: '#fff' }
                          : navCase.state === 'staged'
                            ? { background: 'var(--accent)', color: 'var(--accent-fg)' }
                            : { background: 'var(--bg)', color: 'var(--fg)' }
                      }
                    >
                      {navCase.state === 'rec' ? 'LIVE' : navCase.state === 'staged' ? 'PACK' : 'START'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Desktop / iPad Glass Split Preview */}
              <div className="space-y-1.5">
                <p className="font-mono text-[10px] text-[var(--subtle)]">iPad / Desktop Glass Split</p>
                <div className="flex justify-center items-center gap-2.5">
                  <div
                    className="inline-flex items-center gap-1 p-1 rounded-full border border-[var(--border)]"
                    style={{ background: 'var(--glass)' }}
                  >
                    <span
                      className="px-3 py-1.5 rounded-full text-[11px] font-semibold"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      Home
                    </span>
                    <span className="px-2.5 py-1.5 text-[11px] text-[var(--muted)]">Range</span>
                    <span className="px-2.5 py-1.5 text-[11px] text-[var(--muted)]">Ammo</span>
                    <span className="px-2.5 py-1.5 text-[11px] text-[var(--muted)]">Guns</span>
                  </div>
                  <span
                    className="h-10 min-w-10 px-3 rounded-full font-mono text-[11px] font-bold inline-flex items-center justify-center border"
                    style={
                      navCase.state === 'rec'
                        ? { background: 'var(--danger)', color: '#fff', borderColor: 'transparent' }
                        : navCase.state === 'staged'
                          ? { background: 'var(--card)', color: 'var(--accent)', borderColor: 'var(--accent)' }
                          : { background: 'var(--accent)', color: 'var(--accent-fg)', borderColor: 'transparent' }
                    }
                  >
                    {navCase.state === 'rec' ? '38m' : navCase.state === 'staged' ? 'GO' : '▶'}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
