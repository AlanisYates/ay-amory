import { useState, useMemo } from 'react'
import {
  type BeepTone,
  type DrillCategory,
  type DrillDefinition,
  type DrillMode,
  type DrillStep,
  formatStepChip,
  getParTimeSec,
  makeId,
} from '../lib/drillTypes'
import type { DrillAudioEngine } from '../lib/drillAudio'

interface DrillEditorModalProps {
  initialDrill: DrillDefinition | null
  audio: DrillAudioEngine
  onClose: () => void
  onSave: (drill: DrillDefinition) => void
}

function buildQuickSteps(params: {
  standbyText: string
  delayMin: number
  delayMax: number
  parSec: number
  midCueText: string
  midCueAtSec: number
  calloutOptions: string
}): DrillStep[] {
  const steps: DrillStep[] = []
  if (params.standbyText.trim()) {
    steps.push({ id: makeId('s'), type: 'speak', text: params.standbyText.trim() })
  }
  const minD = Math.max(0.2, Math.round(params.delayMin * 10) / 10)
  const maxD = Math.max(minD, Math.round(params.delayMax * 10) / 10)
  steps.push({
    id: makeId('s'),
    type: 'wait',
    minSec: minD,
    maxSec: maxD > minD ? maxD : undefined,
    label: maxD > minD ? 'Random delay' : 'Fixed delay',
  })

  const calloutList = params.calloutOptions
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (calloutList.length >= 2) {
    steps.push({
      id: makeId('s'),
      type: 'callout',
      label: 'Random cue',
      options: calloutList,
    })
  }

  steps.push({ id: makeId('s'), type: 'beep', tone: 'start', label: 'Start' })

  const par = Math.max(0, Math.round(params.parSec * 10) / 10)
  if (par > 0) {
    const midText = params.midCueText.trim()
    const midAt = Math.max(0.2, Math.min(par - 0.2, Math.round(params.midCueAtSec * 10) / 10))
    if (midText && par >= 0.6) {
      steps.push({ id: makeId('s'), type: 'wait', minSec: midAt, label: 'Window 1' })
      steps.push({ id: makeId('s'), type: 'speak', text: midText })
      const rem = Math.max(0.2, Math.round((par - midAt) * 10) / 10)
      steps.push({ id: makeId('s'), type: 'wait', minSec: rem, label: 'Window 2' })
    } else {
      steps.push({ id: makeId('s'), type: 'wait', minSec: par, label: 'Par window' })
    }
    steps.push({ id: makeId('s'), type: 'beep', tone: 'par', label: 'Par time' })
  }

  return steps
}

export function DrillEditorModal({
  initialDrill,
  audio,
  onClose,
  onSave,
}: DrillEditorModalProps) {
  const isEditing = Boolean(initialDrill && !initialDrill.builtIn)
  const [tab, setTab] = useState<'quick' | 'steps'>(initialDrill ? 'steps' : 'quick')

  // Shared metadata
  const [name, setName] = useState(initialDrill?.name ?? '')
  const [description, setDescription] = useState(initialDrill?.description ?? '')
  const [mode, setMode] = useState<DrillMode>(initialDrill?.mode ?? 'dry-fire')
  const [category, setCategory] = useState<DrillCategory>(
    initialDrill?.category ?? 'custom',
  )
  const [roundsPerRep, setRoundsPerRep] = useState(initialDrill?.roundsPerRep ?? 0)
  const [distanceYards, setDistanceYards] = useState<string>(
    initialDrill?.distanceYards ? String(initialDrill.distanceYards) : '7',
  )
  const [reps, setReps] = useState(initialDrill?.reps ?? 10)
  const [restSec, setRestSec] = useState(initialDrill?.restSec ?? 4)

  // Quick builder fields
  const [standbyText, setStandbyText] = useState('Standby')
  const [delayMin, setDelayMin] = useState(1.5)
  const [delayMax, setDelayMax] = useState(3.5)
  const [parSec, setParSec] = useState(getParTimeSec(initialDrill ?? {
    id: '',
    name: '',
    mode: 'dry-fire',
    category: 'custom',
    roundsPerRep: 0,
    reps: 10,
    restSec: 4,
    steps: [],
  }) ?? 2.0)
  const [midCueText, setMidCueText] = useState('')
  const [midCueAtSec, setMidCueAtSec] = useState(1.0)
  const [calloutOptions, setCalloutOptions] = useState('')

  // Step builder state
  const [steps, setSteps] = useState<DrillStep[]>(
    initialDrill?.steps.map((s) => ({ ...s, id: makeId('s') })) ??
      buildQuickSteps({
        standbyText: 'Standby',
        delayMin: 1.5,
        delayMax: 3.5,
        parSec: 2.0,
        midCueText: '',
        midCueAtSec: 1.0,
        calloutOptions: '',
      }),
  )
  const [error, setError] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)

  const quickPreviewSteps = useMemo(
    () =>
      buildQuickSteps({
        standbyText,
        delayMin,
        delayMax,
        parSec,
        midCueText,
        midCueAtSec,
        calloutOptions,
      }),
    [standbyText, delayMin, delayMax, parSec, midCueText, midCueAtSec, calloutOptions],
  )

  const activeSteps = tab === 'quick' ? quickPreviewSteps : steps

  const switchToSteps = () => {
    if (tab === 'quick') {
      setSteps(quickPreviewSteps)
    }
    setTab('steps')
  }

  const addStep = (type: DrillStep['type']) => {
    let next: DrillStep
    switch (type) {
      case 'speak':
        next = { id: makeId('s'), type: 'speak', text: 'Reload' }
        break
      case 'callout':
        next = {
          id: makeId('s'),
          type: 'callout',
          label: 'Target',
          options: ['Left', 'Center', 'Right'],
        }
        break
      case 'wait':
        next = { id: makeId('s'), type: 'wait', minSec: 1.5, label: 'Wait' }
        break
      case 'beep':
        next = { id: makeId('s'), type: 'beep', tone: 'par', label: 'Beep' }
        break
    }
    setSteps((prev) => [...prev, next])
  }

  const updateStep = (id: string, patch: Partial<DrillStep>) => {
    setSteps((prev) =>
      prev.map((s) => (s.id === id ? ({ ...s, ...patch } as DrillStep) : s)),
    )
  }

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= steps.length) return
    setSteps((prev) => {
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  const removeStep = (id: string) => {
    setSteps((prev) => prev.filter((s) => s.id !== id))
  }

  const handlePreviewAudio = async () => {
    if (previewing) return
    setPreviewing(true)
    audio.startKeepAlive()
    try {
      for (const step of activeSteps) {
        if (step.type === 'speak') {
          await audio.speak(step.text)
        } else if (step.type === 'callout') {
          const pick =
            step.options[Math.floor(Math.random() * step.options.length)] ?? ''
          if (pick) await audio.speak(pick)
        } else if (step.type === 'beep') {
          audio.playBeep(step.tone)
          await new Promise((r) => setTimeout(r, 260))
        } else if (step.type === 'wait') {
          // Cap preview wait at 1.2s so preview stays snappy
          const waitMs = Math.min(1200, Math.max(250, step.minSec * 1000))
          await new Promise((r) => setTimeout(r, waitMs))
        }
      }
    } finally {
      audio.stopKeepAlive()
      setPreviewing(false)
    }
  }

  const handleSubmit = () => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Give your drill a name first.')
      return
    }
    if (activeSteps.length === 0) {
      setError('Add at least one step to the drill timeline.')
      return
    }
    for (let i = 0; i < activeSteps.length; i++) {
      const s = activeSteps[i]
      if (s.type === 'speak' && !s.text.trim()) {
        setError(`Step #${i + 1} (Speak) needs text.`)
        return
      }
      if (s.type === 'callout' && s.options.filter(Boolean).length < 2) {
        setError(`Step #${i + 1} (Random Callout) needs at least 2 options.`)
        return
      }
    }

    const dist = Number(distanceYards)
    const saved: DrillDefinition = {
      id: isEditing && initialDrill ? initialDrill.id : makeId('drill'),
      name: trimmedName,
      description: description.trim() || undefined,
      mode,
      category,
      roundsPerRep: mode === 'dry-fire' ? 0 : Math.max(0, Math.round(roundsPerRep)),
      distanceYards: Number.isFinite(dist) && dist > 0 ? Math.round(dist) : undefined,
      reps: Math.max(0, Math.round(reps)),
      restSec: Math.max(0, Math.round(restSec * 10) / 10),
      steps: activeSteps,
      builtIn: false,
      createdAt: initialDrill?.createdAt ?? new Date().toISOString(),
    }
    onSave(saved)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4 anim-backdrop">
      <div className="w-full max-w-2xl max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 dark:border-stone-800">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
              {isEditing ? 'Edit Custom Drill' : 'Create Custom Drill'}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Use Quick Builder for standard par drills or Step Builder for multi-cue sequences.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1.5 text-sm text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-3 flex items-center gap-2 border-b border-stone-200 dark:border-stone-800 pb-3">
          <button
            type="button"
            onClick={() => setTab('quick')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'quick'
                ? 'bg-amber-500 text-stone-950'
                : 'bg-stone-100 dark:bg-stone-900 text-stone-600 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-800'
            }`}
          >
            Quick Builder
          </button>
          <button
            type="button"
            onClick={switchToSteps}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'steps'
                ? 'bg-amber-500 text-stone-950'
                : 'bg-stone-100 dark:bg-stone-900 text-stone-600 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-800'
            }`}
          >
            Step Timeline ({activeSteps.length})
          </button>
          <div className="flex-1" />
          <button
            type="button"
            disabled={previewing}
            onClick={() => void handlePreviewAudio()}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-50 cursor-pointer"
          >
            {previewing ? 'Playing…' : 'Preview Audio'}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Common Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                Drill Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setError(null)
                }}
                placeholder="e.g., Low-Ready Double Tap or 1R1 Dry-Fire"
                className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                Mode
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as DrillMode)}
                className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100"
              >
                <option value="dry-fire">Dry-Fire</option>
                <option value="live-fire">Live-Fire</option>
                <option value="both">Both (Dry &amp; Live)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DrillCategory)}
                className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100"
              >
                <option value="draw">Draw / Presentation</option>
                <option value="reload">Reload</option>
                <option value="speed">Speed / Multi-Shot</option>
                <option value="cadence">Cadence / Rhythm</option>
                <option value="reactive">Reactive Callout</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:col-span-2">
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                  Reps (0 = ∞)
                </label>
                <input
                  type="number"
                  min={0}
                  max={99}
                  value={reps}
                  onChange={(e) => setReps(Number(e.target.value) || 0)}
                  className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                  Rest (s, 0=Tap)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  step={0.5}
                  value={restSec}
                  onChange={(e) => setRestSec(Number(e.target.value) || 0)}
                  className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                  {mode === 'dry-fire' ? 'Distance (yd)' : 'Rounds / Rep'}
                </label>
                {mode === 'dry-fire' ? (
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={distanceYards}
                    onChange={(e) => setDistanceYards(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 tabular-nums"
                  />
                ) : (
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={roundsPerRep}
                    onChange={(e) => setRoundsPerRep(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 tabular-nums"
                  />
                )}
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1">
                Notes / Focus (optional)
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Eyes on target, crisp dot acquisition, no trigger slap"
                className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 px-3 py-2 text-sm text-stone-900 dark:text-stone-100"
              />
            </div>
          </div>

          {/* Quick Builder vs Step Builder */}
          {tab === 'quick' ? (
            <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/50 p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                Timing &amp; Cues
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-stone-600 dark:text-stone-400 mb-1">
                    Standby Voice Cue
                  </label>
                  <input
                    type="text"
                    value={standbyText}
                    onChange={(e) => setStandbyText(e.target.value)}
                    placeholder="Standby"
                    className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-stone-600 dark:text-stone-400 mb-1">
                    Start Delay Min–Max (s)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0.2}
                      max={15}
                      step={0.1}
                      value={delayMin}
                      onChange={(e) => setDelayMin(Number(e.target.value) || 0.5)}
                      className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1.5 text-sm tabular-nums"
                    />
                    <span className="text-stone-400 text-xs">–</span>
                    <input
                      type="number"
                      min={0.2}
                      max={15}
                      step={0.1}
                      value={delayMax}
                      onChange={(e) => setDelayMax(Number(e.target.value) || 1.5)}
                      className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1.5 text-sm tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-stone-600 dark:text-stone-400 mb-1">
                    Par Time (s, 0 = none)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={0.1}
                    value={parSec}
                    onChange={(e) => setParSec(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1.5 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs text-stone-600 dark:text-stone-400 mb-1">
                    Optional Mid-Drill Cue (e.g., &ldquo;Reload&rdquo;)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={midCueText}
                      onChange={(e) => setMidCueText(e.target.value)}
                      placeholder="Leave blank if none"
                      className="flex-1 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1.5 text-sm"
                    />
                    {midCueText.trim() && (
                      <input
                        type="number"
                        min={0.2}
                        max={Math.max(0.5, parSec - 0.2)}
                        step={0.1}
                        value={midCueAtSec}
                        onChange={(e) => setMidCueAtSec(Number(e.target.value) || 1)}
                        title="Seconds after Start Beep"
                        className="w-20 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1.5 text-sm tabular-nums"
                      />
                    )}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-stone-600 dark:text-stone-400 mb-1">
                    Optional Random Callout (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={calloutOptions}
                    onChange={(e) => setCalloutOptions(e.target.value)}
                    placeholder="e.g., Left, Center, Right, Head"
                    className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              {/* Live Generated Sequence Preview */}
              <div className="pt-2 border-t border-stone-200 dark:border-stone-800">
                <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400 mb-1.5">
                  Generated Cue Sequence:
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickPreviewSteps.map((s, idx) => (
                    <span
                      key={s.id}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium ${
                        s.type === 'beep' && s.tone === 'start'
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                          : s.type === 'beep' && s.tone === 'par'
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                            : 'bg-stone-200/80 dark:bg-stone-800 text-stone-700 dark:text-stone-300'
                      }`}
                    >
                      {idx > 0 && <span className="opacity-40 mr-0.5">→</span>}
                      {formatStepChip(s)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                  Cue Timeline Steps
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => addStep('speak')}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 cursor-pointer"
                  >
                    + Speak
                  </button>
                  <button
                    type="button"
                    onClick={() => addStep('callout')}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-purple-500/15 text-purple-700 dark:text-purple-300 hover:bg-purple-500/25 cursor-pointer"
                  >
                    + Random Callout
                  </button>
                  <button
                    type="button"
                    onClick={() => addStep('wait')}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                  >
                    + Wait / Delay
                  </button>
                  <button
                    type="button"
                    onClick={() => addStep('beep')}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    + Beep
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {steps.map((step, idx) => (
                  <div
                    key={step.id}
                    className="flex items-start gap-2 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/60 p-3"
                  >
                    <div className="flex flex-col gap-0.5 pt-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveStep(idx, -1)}
                        className="text-xs px-1.5 py-0.5 rounded bg-stone-200/70 dark:bg-stone-800 disabled:opacity-30 cursor-pointer"
                        title="Move up"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === steps.length - 1}
                        onClick={() => moveStep(idx, 1)}
                        className="text-xs px-1.5 py-0.5 rounded bg-stone-200/70 dark:bg-stone-800 disabled:opacity-30 cursor-pointer"
                        title="Move down"
                      >
                        ↓
                      </button>
                    </div>

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-300">
                          {idx + 1}. {step.type}
                        </span>
                      </div>

                      {step.type === 'speak' && (
                        <input
                          type="text"
                          value={step.text}
                          onChange={(e) => updateStep(step.id, { text: e.target.value })}
                          placeholder="Spoken phrase (e.g., Standby, Reload)"
                          className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1.5 text-sm"
                        />
                      )}

                      {step.type === 'callout' && (
                        <input
                          type="text"
                          value={step.options.join(', ')}
                          onChange={(e) =>
                            updateStep(step.id, {
                              options: e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter((s, i, arr) => s.length > 0 || i === arr.length - 1),
                            })
                          }
                          placeholder="Comma-separated options: Left, Center, Right, Head"
                          className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1.5 text-sm"
                        />
                      )}

                      {step.type === 'wait' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="text-xs text-stone-500">Min (s)</label>
                          <input
                            type="number"
                            min={0.1}
                            max={60}
                            step={0.1}
                            value={step.minSec}
                            onChange={(e) =>
                              updateStep(step.id, {
                                minSec: Math.max(0.1, Number(e.target.value) || 0.5),
                              })
                            }
                            className="w-20 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1 text-sm tabular-nums"
                          />
                          <label className="text-xs text-stone-500">Max (opt)</label>
                          <input
                            type="number"
                            min={0}
                            max={60}
                            step={0.1}
                            value={step.maxSec ?? ''}
                            placeholder="Fixed"
                            onChange={(e) => {
                              const val = e.target.value ? Number(e.target.value) : undefined
                              updateStep(step.id, {
                                maxSec:
                                  val && val > step.minSec ? val : undefined,
                              })
                            }}
                            className="w-20 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1 text-sm tabular-nums"
                          />
                          <input
                            type="text"
                            value={step.label ?? ''}
                            placeholder="Label (e.g. Par window)"
                            onChange={(e) =>
                              updateStep(step.id, { label: e.target.value })
                            }
                            className="flex-1 min-w-[120px] rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1 text-sm"
                          />
                        </div>
                      )}

                      {step.type === 'beep' && (
                        <div className="flex items-center gap-2">
                          <select
                            value={step.tone}
                            onChange={(e) =>
                              updateStep(step.id, { tone: e.target.value as BeepTone })
                            }
                            className="rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2.5 py-1 text-sm"
                          >
                            <option value="start">Start Beep (High)</option>
                            <option value="par">Par Beep (Double)</option>
                            <option value="tick">Cadence Tick</option>
                          </select>
                          <input
                            type="text"
                            value={step.label ?? ''}
                            placeholder="Label (e.g., Draw & fire)"
                            onChange={(e) =>
                              updateStep(step.id, { label: e.target.value })
                            }
                            className="flex-1 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 px-2 py-1 text-sm"
                          />
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeStep(step.id)}
                      className="text-xs px-2 py-1 rounded-md text-stone-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                      title="Delete step"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/40">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="px-5 py-2 rounded-lg text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-sm cursor-pointer"
          >
            {isEditing ? 'Save Changes' : 'Save Drill'}
          </button>
        </div>
      </div>
    </div>
  )
}
