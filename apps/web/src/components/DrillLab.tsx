import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import {
  type DrillDefinition,
  type DrillMode,
  type DrillSessionLog,
  type RepLog,
  type ShotEvent,
  formatStepChip,
  getParTimeSec,
  makeId,
} from '../lib/drillTypes'
import { BUILT_IN_DRILLS } from '../lib/drillPresets'
import {
  BEEP_PROFILES,
  type BeepProfileId,
  DrillAudioEngine,
} from '../lib/drillAudio'
import { DrillEditorModal } from './DrillEditorModal'
import { DrillImportExportModal } from './DrillImportExportModal'

const CUSTOM_DRILLS_KEY = 'ay_amory_custom_drills_v1'
const SESSION_LOGS_KEY = 'ay_amory_drill_sessions_v1'
const AUDIO_PREFS_KEY = 'ay_amory_drill_audio_v1'

interface AudioPrefs {
  profile: BeepProfileId
  volume: number
}

type RunPhase = 'idle' | 'running' | 'resting' | 'waiting-next' | 'complete'

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function modeBadgeStyle(mode: DrillMode): string {
  switch (mode) {
    case 'dry-fire':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
    case 'live-fire':
      return 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30'
    case 'both':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  }
}

function modeLabel(mode: DrillMode): string {
  if (mode === 'dry-fire') return 'Dry-Fire'
  if (mode === 'live-fire') return 'Live-Fire'
  return 'Dry & Live'
}

export default function DrillLab() {
  const [dark, setDark] = useState(true)
  const [customDrills, setCustomDrills] = useState<DrillDefinition[]>(() =>
    loadFromStorage<DrillDefinition[]>(CUSTOM_DRILLS_KEY, []),
  )
  const [sessionLogs, setSessionLogs] = useState<DrillSessionLog[]>(() =>
    loadFromStorage<DrillSessionLog[]>(SESSION_LOGS_KEY, []),
  )

  const allDrills = useMemo(
    () => [...customDrills, ...BUILT_IN_DRILLS],
    [customDrills],
  )

  // Navigation & filters
  const [filterMode, setFilterMode] = useState<'all' | 'dry-fire' | 'live-fire'>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string>(BUILT_IN_DRILLS[0].id)
  const [showHistory, setShowHistory] = useState(false)

  // Modals
  const [editorDrill, setEditorDrill] = useState<DrillDefinition | null | undefined>(
    undefined,
  ) // undefined = closed, null = new, DrillDefinition = edit
  const [showImportExport, setShowImportExport] = useState(false)

  // Audio controls
  const audioRef = useRef<DrillAudioEngine | null>(null)
  if (!audioRef.current) {
    audioRef.current = new DrillAudioEngine()
  }
  const [audioPrefs, setAudioPrefs] = useState<AudioPrefs>(() =>
    loadFromStorage<AudioPrefs>(AUDIO_PREFS_KEY, {
      profile: 'headphone',
      volume: 0.75,
    }),
  )
  const [showAudioMenu, setShowAudioMenu] = useState(false)
  const [muted, setMuted] = useState(false)
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [keepAliveOn, setKeepAliveOn] = useState(false)

  // Runner state
  const [phase, setPhase] = useState<RunPhase>('idle')
  const [runMode, setRunMode] = useState<'dry-fire' | 'live-fire'>('dry-fire')
  const [parDeltaSec, setParDeltaSec] = useState(0)
  const [manualAdvance, setManualAdvance] = useState(false)
  const [currentRep, setCurrentRep] = useState(0)
  const [activeStepIdx, setActiveStepIdx] = useState(-1)
  const [stageLabel, setStageLabel] = useState('READY')
  const [stageSubtext, setStageSubtext] = useState('Press Start to begin your set')
  const [activeCallout, setActiveCallout] = useState<string | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [restCountdownSec, setRestCountdownSec] = useState(0)
  const [parHit, setParHit] = useState(false)

  // Optional V2 Split Preview (Manual Tap / Spacebar simulator)
  const [showSplitSim, setShowSplitSim] = useState(false)
  const [currentRepShots, setCurrentRepShots] = useState<ShotEvent[]>([])
  const [completedRepLogs, setCompletedRepLogs] = useState<RepLog[]>([])

  // Refs for accurate async execution & RAF timer
  const runTokenRef = useRef(0)
  const timerStartRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)
  const nextRepResolverRef = useRef<(() => void) | null>(null)
  const currentRepShotsRef = useRef<ShotEvent[]>([])
  const sessionStartIsoRef = useRef<string>('')

  const selectedDrill = useMemo(
    () => allDrills.find((d) => d.id === selectedId) ?? allDrills[0],
    [allDrills, selectedId],
  )

  const baseParSec = useMemo(
    () => (selectedDrill ? getParTimeSec(selectedDrill) : null),
    [selectedDrill],
  )
  const effectiveParSec =
    baseParSec !== null ? Math.max(0.3, Math.round((baseParSec + parDeltaSec) * 10) / 10) : null

  const filteredDrills = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allDrills.filter((d) => {
      if (filterMode === 'dry-fire' && d.mode === 'live-fire') return false
      if (filterMode === 'live-fire' && d.mode === 'dry-fire') return false
      if (q) {
        const hay = `${d.name} ${d.description ?? ''} ${d.category}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allDrills, filterMode, search])

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement
    if (dark) root.classList.add('dark')
    else root.classList.remove('dark')
  }, [dark])

  // Persist custom drills & session logs
  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_DRILLS_KEY, JSON.stringify(customDrills))
    } catch {
      // ignore quota errors
    }
  }, [customDrills])

  useEffect(() => {
    try {
      localStorage.setItem(SESSION_LOGS_KEY, JSON.stringify(sessionLogs.slice(0, 40)))
    } catch {
      // ignore
    }
  }, [sessionLogs])

  // Sync audio flags & persist preferences
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.muted = muted
    audio.voiceEnabled = voiceEnabled
    audio.profile = audioPrefs.profile
    audio.volume = audioPrefs.volume
    try {
      localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(audioPrefs))
    } catch {
      // ignore
    }
  }, [muted, voiceEnabled, audioPrefs])

  // Cleanup on unmount
  useEffect(() => {
    const audio = audioRef.current
    return () => {
      runTokenRef.current += 1
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      audio?.dispose()
    }
  }, [])

  const stopTimerLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    timerStartRef.current = null
  }, [])

  const startTimerLoop = useCallback(() => {
    stopTimerLoop()
    timerStartRef.current = performance.now()
    const tick = () => {
      if (timerStartRef.current === null) return
      setElapsedMs(performance.now() - timerStartRef.current)
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [stopTimerLoop])

  const stopDrill = useCallback(
    (resetToIdle = true) => {
      runTokenRef.current += 1
      if (nextRepResolverRef.current) {
        nextRepResolverRef.current()
        nextRepResolverRef.current = null
      }
      stopTimerLoop()
      const audio = audioRef.current
      audio?.cancelSpeech()
      audio?.stopKeepAlive()
      void audio?.releaseWakeLock()
      setKeepAliveOn(false)

      if (resetToIdle) {
        setPhase('idle')
        setActiveStepIdx(-1)
        setStageLabel('READY')
        setStageSubtext('Press Start to begin your set')
        setActiveCallout(null)
        setElapsedMs(0)
        setRestCountdownSec(0)
        setParHit(false)
      }
    },
    [stopTimerLoop],
  )

  const handleSelectDrill = (drill: DrillDefinition) => {
    if (phase !== 'idle' && phase !== 'complete') {
      stopDrill(true)
    } else {
      setPhase('idle')
      setElapsedMs(0)
      setActiveCallout(null)
      setActiveStepIdx(-1)
      setStageLabel('READY')
      setStageSubtext('Press Start to begin your set')
      setParHit(false)
    }
    setSelectedId(drill.id)
    setParDeltaSec(0)
    setManualAdvance(drill.restSec === 0)
    setRunMode(drill.mode === 'live-fire' ? 'live-fire' : 'dry-fire')
    setCompletedRepLogs([])
    setCurrentRepShots([])
    currentRepShotsRef.current = []
  }

  // Record simulated shot (for testing split timing UI before V2 ESP32)
  const recordSimulatedShot = useCallback(() => {
    if (phase !== 'running' || timerStartRef.current === null) return
    const nowOffset = Math.round(performance.now() - timerStartRef.current)
    const prev = currentRepShotsRef.current
    const lastOffset = prev.length > 0 ? prev[prev.length - 1].offsetMs : 0
    const nextEvent: ShotEvent = {
      id: makeId('shot'),
      offsetMs: nowOffset,
      splitMs: prev.length > 0 ? nowOffset - lastOffset : nowOffset,
      source: 'manual-sim',
    }
    const updated = [...prev, nextEvent]
    currentRepShotsRef.current = updated
    setCurrentRepShots(updated)
  }, [phase])

  // Spacebar shortcut for simulated shot when split preview is enabled
  useEffect(() => {
    if (!showSplitSim || phase !== 'running') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
        e.preventDefault()
        recordSimulatedShot()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showSplitSim, phase, recordSimulatedShot])

  const sleepCancellable = (ms: number, token: number): Promise<boolean> =>
    new Promise((resolve) => {
      const id = window.setTimeout(() => {
        resolve(runTokenRef.current === token)
      }, ms)
      const checkInterval = window.setInterval(() => {
        if (runTokenRef.current !== token) {
          window.clearTimeout(id)
          window.clearInterval(checkInterval)
          resolve(false)
        }
      }, 60)
      window.setTimeout(() => window.clearInterval(checkInterval), ms + 100)
    })

  const startDrill = async () => {
    if (!selectedDrill) return
    stopDrill(false)
    const token = runTokenRef.current + 1
    runTokenRef.current = token

    const audio = audioRef.current!
    const ka = audio.startKeepAlive()
    setKeepAliveOn(ka)
    void audio.acquireWakeLock()

    sessionStartIsoRef.current = new Date().toISOString()
    setPhase('running')
    setCompletedRepLogs([])
    const collectedLogs: RepLog[] = []

    // Apply runtime par delta to the last wait step before par beep (if any)
    const startIdx = selectedDrill.steps.findIndex(
      (s) => s.type === 'beep' && s.tone === 'start',
    )
    const parIdx = selectedDrill.steps.findIndex(
      (s, i) => i > startIdx && s.type === 'beep' && s.tone === 'par',
    )
    let adjustWaitIdx = -1
    if (startIdx !== -1 && parIdx !== -1) {
      for (let i = parIdx - 1; i > startIdx; i--) {
        if (selectedDrill.steps[i].type === 'wait') {
          adjustWaitIdx = i
          break
        }
      }
    }

    const totalReps = selectedDrill.reps // 0 = endless
    let rep = 1

    while (runTokenRef.current === token && (totalReps === 0 || rep <= totalReps)) {
      setCurrentRep(rep)
      setActiveCallout(null)
      setParHit(false)
      setElapsedMs(0)
      setCurrentRepShots([])
      currentRepShotsRef.current = []
      stopTimerLoop()

      let pickedCallout: string | undefined

      for (let sIdx = 0; sIdx < selectedDrill.steps.length; sIdx++) {
        if (runTokenRef.current !== token) return
        const step = selectedDrill.steps[sIdx]
        setActiveStepIdx(sIdx)

        if (step.type === 'speak') {
          setStageLabel(step.text.toUpperCase())
          setStageSubtext('Voice cue')
          await audio.speak(step.text)
          if (runTokenRef.current !== token) return
        } else if (step.type === 'callout') {
          const pick =
            step.options[Math.floor(Math.random() * step.options.length)] ?? ''
          pickedCallout = pick
          setActiveCallout(pick)
          setStageLabel(pick.toUpperCase())
          setStageSubtext(step.label ?? 'Reactive target')
          await audio.speak(pick)
          if (runTokenRef.current !== token) return
        } else if (step.type === 'beep') {
          audio.playBeep(step.tone)
          if (step.tone === 'start') {
            startTimerLoop()
            setStageLabel(step.label ? step.label.toUpperCase() : 'GO!')
            setStageSubtext(
              effectiveParSec ? `Par target: ${effectiveParSec.toFixed(1)}s` : 'Active string',
            )
          } else if (step.tone === 'par') {
            stopTimerLoop()
            setParHit(true)
            if (effectiveParSec !== null) {
              setElapsedMs(effectiveParSec * 1000)
            }
            setStageLabel('PAR TIME')
            setStageSubtext(step.label ?? 'String complete')
          } else {
            setStageLabel(step.label ? step.label.toUpperCase() : 'TICK')
            setStageSubtext('Cadence beat')
          }
          const ok = await sleepCancellable(120, token)
          if (!ok) return
        } else if (step.type === 'wait') {
          let waitSec = step.minSec
          if (step.maxSec && step.maxSec > step.minSec) {
            waitSec = step.minSec + Math.random() * (step.maxSec - step.minSec)
          }
          if (sIdx === adjustWaitIdx && parDeltaSec !== 0) {
            waitSec = Math.max(0.25, waitSec + parDeltaSec)
          }
          if (timerStartRef.current === null) {
            setStageLabel('STANDBY…')
            setStageSubtext(
              step.maxSec && step.maxSec > step.minSec
                ? `Random delay (${step.minSec}–${step.maxSec}s)`
                : step.label ?? `Hold ${waitSec.toFixed(1)}s`,
            )
          }
          const ok = await sleepCancellable(Math.round(waitSec * 1000), token)
          if (!ok) return
        }
      }

      stopTimerLoop()
      const repLog: RepLog = {
        repNumber: rep,
        completedAt: new Date().toISOString(),
        calloutPicked: pickedCallout,
        parTargetSec: effectiveParSec ?? undefined,
        shots: [...currentRepShotsRef.current],
      }
      collectedLogs.push(repLog)
      setCompletedRepLogs([...collectedLogs])

      const hasMoreReps = totalReps === 0 || rep < totalReps
      if (!hasMoreReps) break

      // Rest or wait for manual advance
      if (manualAdvance || selectedDrill.restSec <= 0) {
        setPhase('waiting-next')
        setStageLabel('REP COMPLETE')
        setStageSubtext('Reset safely, then tap Next Rep when ready')
        await new Promise<void>((resolve) => {
          nextRepResolverRef.current = resolve
        })
        if (runTokenRef.current !== token) return
        setPhase('running')
      } else {
        setPhase('resting')
        audio.playRestChime()
        const restTotal = Math.max(1, Math.round(selectedDrill.restSec))
        for (let r = restTotal; r >= 1; r--) {
          if (runTokenRef.current !== token) return
          setRestCountdownSec(r)
          setStageLabel(`RESET · ${r}s`)
          setStageSubtext(`Next up: Rep ${rep + 1}${totalReps > 0 ? ` of ${totalReps}` : ''}`)
          const ok = await sleepCancellable(1000, token)
          if (!ok) return
        }
        setRestCountdownSec(0)
        setPhase('running')
      }

      rep += 1
    }

    if (runTokenRef.current !== token) return

    // Finish session
    audio.playRestChime()
    audio.stopKeepAlive()
    void audio.releaseWakeLock()
    setKeepAliveOn(false)
    setPhase('complete')
    setActiveStepIdx(-1)
    setStageLabel('SET COMPLETE')
    setStageSubtext(
      `Finished ${collectedLogs.length} ${collectedLogs.length === 1 ? 'rep' : 'reps'}`,
    )

    const sessionEntry: DrillSessionLog = {
      id: makeId('sess'),
      drillId: selectedDrill.id,
      drillName: selectedDrill.name,
      mode: runMode,
      startedAt: sessionStartIsoRef.current,
      completedAt: new Date().toISOString(),
      completedReps: collectedLogs.length,
      plannedReps: selectedDrill.reps,
      totalRounds:
        runMode === 'live-fire' ? collectedLogs.length * selectedDrill.roundsPerRep : 0,
      repLogs: collectedLogs,
    }
    setSessionLogs((prev) => [sessionEntry, ...prev])
  }

  const handleNextRep = () => {
    if (nextRepResolverRef.current) {
      const fn = nextRepResolverRef.current
      nextRepResolverRef.current = null
      fn()
    }
  }

  const handleSaveDrill = (drill: DrillDefinition) => {
    setCustomDrills((prev) => {
      const exists = prev.some((d) => d.id === drill.id)
      return exists ? prev.map((d) => (d.id === drill.id ? drill : d)) : [drill, ...prev]
    })
    setSelectedId(drill.id)
    setEditorDrill(undefined)
  }

  const handleDuplicateDrill = (drill: DrillDefinition) => {
    const copy: DrillDefinition = {
      ...drill,
      id: makeId('drill'),
      name: `${drill.name} (Copy)`,
      builtIn: false,
      createdAt: new Date().toISOString(),
      steps: drill.steps.map((s) => ({ ...s, id: makeId('s') })),
    }
    setCustomDrills((prev) => [copy, ...prev])
    setSelectedId(copy.id)
  }

  const handleDeleteDrill = (id: string) => {
    setCustomDrills((prev) => prev.filter((d) => d.id !== id))
    if (selectedId === id) {
      setSelectedId(BUILT_IN_DRILLS[0].id)
    }
  }

  const handleImportDrills = (imported: DrillDefinition[]) => {
    setCustomDrills((prev) => [...imported, ...prev])
    if (imported[0]) {
      setSelectedId(imported[0].id)
    }
  }

  const isActive = phase === 'running' || phase === 'resting' || phase === 'waiting-next'

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 transition-colors">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-stone-200 dark:border-stone-800 bg-white/90 dark:bg-stone-950/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <a
              href="/"
              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-900"
            >
              ← Armory
            </a>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500 text-stone-950">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="13" r="8" />
                  <path d="M12 9v4l2.5 1.5" />
                  <path d="M9 2h6" />
                </svg>
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-sm sm:text-base font-bold tracking-tight">
                    Drill &amp; Cue Lab
                  </h1>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                    Phase 1 MVP
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Audio & Theme Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {keepAliveOn && (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                title="Inaudible keep-alive prevents Bluetooth ear-pro beep clipping"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Audio Awake
              </span>
            )}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAudioMenu((o) => !o)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                  showAudioMenu
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900 hover:bg-stone-200 dark:hover:bg-stone-800'
                }`}
                title="Choose beep sound profile & volume"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
                <span>
                  Tone:{' '}
                  {BEEP_PROFILES.find((p) => p.id === audioPrefs.profile)?.label ??
                    'Warm Headphone'}
                </span>
              </button>

              {showAudioMenu && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950 shadow-2xl p-4 space-y-3 z-50">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                      Beep Sound Profile
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAudioMenu(false)}
                      className="text-xs text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                    >
                      Done
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {BEEP_PROFILES.map((p) => {
                      const active = audioPrefs.profile === p.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setAudioPrefs((prev) => ({ ...prev, profile: p.id }))
                            if (audioRef.current) {
                              audioRef.current.profile = p.id
                              audioRef.current.playBeep('start', p.id)
                            }
                          }}
                          className={`w-full text-left rounded-xl border px-3 py-2 transition cursor-pointer ${
                            active
                              ? 'border-amber-500 bg-amber-500/12'
                              : 'border-stone-200 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-900'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                              {p.label}
                            </span>
                            {active && (
                              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                            {p.description}
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  {/* Volume Slider */}
                  <div className="pt-2 border-t border-stone-200 dark:border-stone-800 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-stone-600 dark:text-stone-300 font-medium">
                        Beep Volume
                      </span>
                      <span className="font-mono text-stone-500 tabular-nums">
                        {Math.round(audioPrefs.volume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={audioPrefs.volume}
                      onChange={(e) => {
                        const vol = Number(e.target.value)
                        setAudioPrefs((prev) => ({ ...prev, volume: vol }))
                        if (audioRef.current) audioRef.current.volume = vol
                      }}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  {/* Individual Tone Preview Buttons */}
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => audioRef.current?.playBeep('start')}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                    >
                      Test Start
                    </button>
                    <button
                      type="button"
                      onClick={() => audioRef.current?.playBeep('par')}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                    >
                      Test Par
                    </button>
                    <button
                      type="button"
                      onClick={() => audioRef.current?.playBeep('tick')}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-stone-200/80 dark:bg-stone-800 text-stone-700 dark:text-stone-200 hover:bg-stone-300 dark:hover:bg-stone-700 cursor-pointer"
                    >
                      Test Tick
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                voiceEnabled
                  ? 'border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900 text-stone-800 dark:text-stone-200'
                  : 'border-stone-300 dark:border-stone-700 text-stone-400 line-through'
              }`}
              title="Toggle spoken voice cues"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" x2="12" y1="19" y2="22" />
              </svg>
              Voice
            </button>
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                muted
                  ? 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-300'
                  : 'border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900'
              }`}
            >
              {muted ? 'Muted' : 'Sound On'}
            </button>
            <button
              type="button"
              onClick={() => setShowHistory((h) => !h)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                showHistory
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900'
              }`}
            >
              History ({sessionLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900 cursor-pointer"
              title="Toggle dark/light theme"
            >
              {dark ? (
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              ) : (
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT COLUMN: Active Drill Runner Stage */}
        <section className="lg:col-span-7 space-y-4">
          {selectedDrill && (
            <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 shadow-sm overflow-hidden">
              {/* Drill Header */}
              <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-stone-900 dark:text-stone-100">
                      {selectedDrill.name}
                    </h2>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${modeBadgeStyle(
                        selectedDrill.mode,
                      )}`}
                    >
                      {modeLabel(selectedDrill.mode)}
                    </span>
                    {!selectedDrill.builtIn && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                        Custom
                      </span>
                    )}
                  </div>
                  {selectedDrill.description && (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {selectedDrill.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {selectedDrill.builtIn ? (
                    <button
                      type="button"
                      onClick={() => handleDuplicateDrill(selectedDrill)}
                      className="text-xs px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                    >
                      Duplicate &amp; Customize
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditorDrill(selectedDrill)}
                      className="text-xs px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                    >
                      Edit Drill
                    </button>
                  )}
                </div>
              </div>

              {/* Giant Glanceable Stage Display */}
              <div
                className={`px-6 py-8 text-center transition-colors ${
                  phase === 'running' && timerStartRef.current !== null
                    ? 'bg-emerald-500/10 dark:bg-emerald-500/15'
                    : parHit
                      ? 'bg-amber-500/15'
                      : phase === 'resting' || phase === 'waiting-next'
                        ? 'bg-sky-500/10'
                        : 'bg-stone-50/80 dark:bg-stone-950/60'
                }`}
              >
                <div className="flex items-center justify-center gap-3 text-xs font-semibold uppercase tracking-widest text-stone-500 dark:text-stone-400 mb-2">
                  <span>
                    Rep {currentRep > 0 ? currentRep : 1}
                    {selectedDrill.reps > 0 ? ` / ${selectedDrill.reps}` : ' / ∞'}
                  </span>
                  <span>·</span>
                  <span>{runMode === 'dry-fire' ? 'Dry-Fire' : 'Live-Fire'}</span>
                  {selectedDrill.distanceYards && (
                    <>
                      <span>·</span>
                      <span>{selectedDrill.distanceYards} yd</span>
                    </>
                  )}
                </div>

                {/* Big Status or Random Callout */}
                {activeCallout ? (
                  <div className="my-2">
                    <div className="text-[11px] font-bold uppercase tracking-widest text-purple-600 dark:text-purple-400">
                      TARGET CALLOUT
                    </div>
                    <div className="text-5xl sm:text-6xl font-black tracking-tight text-purple-600 dark:text-purple-300">
                      {activeCallout.toUpperCase()}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`text-2xl sm:text-3xl font-black tracking-tight ${
                      phase === 'running' && timerStartRef.current !== null
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : parHit
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-stone-800 dark:text-stone-100'
                    }`}
                  >
                    {stageLabel}
                  </div>
                )}

                {/* Big Tabular Timer */}
                <div className="mt-2 font-mono text-6xl sm:text-7xl font-black tracking-tighter tabular-nums text-stone-900 dark:text-white">
                  {phase === 'resting'
                    ? `${restCountdownSec}s`
                    : `${(elapsedMs / 1000).toFixed(2)}s`}
                </div>

                <div className="mt-2 text-xs text-stone-500 dark:text-stone-400 min-h-[1rem]">
                  {stageSubtext}
                </div>

                {/* Live Step Progress Strip */}
                <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5">
                  {selectedDrill.steps.map((step, idx) => {
                    const isCurrent = idx === activeStepIdx
                    const isDone = activeStepIdx > idx && phase === 'running'
                    return (
                      <span
                        key={step.id}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                          isCurrent
                            ? 'scale-105 bg-amber-500 text-stone-950 border-amber-400 font-bold shadow-sm'
                            : isDone
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                              : 'bg-white/70 dark:bg-stone-900 text-stone-600 dark:text-stone-400 border-stone-200 dark:border-stone-800'
                        }`}
                      >
                        {formatStepChip(step)}
                      </span>
                    )
                  })}
                </div>
              </div>

              {/* Quick Runtime Tweaks (No need to edit preset) */}
              <div className="px-5 py-3 border-t border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/40 flex flex-wrap items-center justify-between gap-3 text-xs">
                {/* Mode Toggle */}
                <div className="flex items-center gap-1 bg-stone-200/70 dark:bg-stone-800/80 p-0.5 rounded-lg">
                  <button
                    type="button"
                    disabled={isActive}
                    onClick={() => setRunMode('dry-fire')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer disabled:opacity-50 ${
                      runMode === 'dry-fire'
                        ? 'bg-white dark:bg-stone-950 text-sky-600 dark:text-sky-300 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    Dry-Fire
                  </button>
                  <button
                    type="button"
                    disabled={isActive}
                    onClick={() => setRunMode('live-fire')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer disabled:opacity-50 ${
                      runMode === 'live-fire'
                        ? 'bg-white dark:bg-stone-950 text-orange-600 dark:text-orange-300 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    Live-Fire
                  </button>
                </div>

                {/* Par Nudge */}
                {effectiveParSec !== null && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-stone-500 dark:text-stone-400">Par:</span>
                    <button
                      type="button"
                      disabled={isActive}
                      onClick={() =>
                        setParDeltaSec((d) => Math.round((d - 0.1) * 10) / 10)
                      }
                      className="w-7 h-7 rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-200 dark:hover:bg-stone-800 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      −
                    </button>
                    <span className="font-mono font-bold tabular-nums min-w-[3.2rem] text-center">
                      {effectiveParSec.toFixed(1)}s
                    </span>
                    <button
                      type="button"
                      disabled={isActive}
                      onClick={() =>
                        setParDeltaSec((d) => Math.round((d + 0.1) * 10) / 10)
                      }
                      className="w-7 h-7 rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-200 dark:hover:bg-stone-800 font-bold disabled:opacity-40 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                )}

                {/* Auto Rest vs Manual Tap */}
                <label className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={manualAdvance}
                    onChange={(e) => setManualAdvance(e.target.checked)}
                    className="rounded accent-amber-500"
                  />
                  <span>Manual Next Rep</span>
                </label>
              </div>

              {/* Glove-Friendly Primary Action Bar */}
              <div className="p-4 border-t border-stone-200 dark:border-stone-800 flex flex-wrap gap-3">
                {!isActive ? (
                  <button
                    type="button"
                    onClick={() => void startDrill()}
                    className="flex-1 min-w-[200px] py-4 rounded-xl text-base font-extrabold tracking-wide bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white shadow-lg shadow-emerald-600/20 transition cursor-pointer"
                  >
                    ▶ START DRILL
                  </button>
                ) : (
                  <>
                    {phase === 'waiting-next' && (
                      <button
                        type="button"
                        onClick={handleNextRep}
                        className="flex-1 min-w-[180px] py-4 rounded-xl text-base font-extrabold tracking-wide bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-lg transition cursor-pointer"
                      >
                        NEXT REP →
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => stopDrill(true)}
                      className="flex-1 min-w-[140px] py-4 rounded-xl text-base font-extrabold tracking-wide bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-600/20 transition cursor-pointer"
                    >
                      ■ STOP SET
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Optional V2 Shot Split Preview (Manual Tap / Spacebar Simulator) */}
          <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/50 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowSplitSim((s) => !s)}
              className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-stone-50 dark:hover:bg-stone-900/80 cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                  Shot Split Preview (Manual Tap Simulator)
                </span>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-stone-200/80 dark:bg-stone-800 text-stone-500 dark:text-stone-400">
                  V2: ESP32 Sensor Hook
                </span>
              </div>
              <span className="text-xs text-stone-400">{showSplitSim ? 'Hide' : 'Show'}</span>
            </button>

            {showSplitSim && (
              <div className="px-5 pb-4 pt-1 space-y-3 border-t border-stone-200 dark:border-stone-800">
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Preview how shot &amp; split times will appear once your V2 companion sensor is
                  connected. While a rep is live after the start beep, tap below or press{' '}
                  <kbd className="px-1.5 py-0.5 rounded bg-stone-200 dark:bg-stone-800 font-mono text-[11px]">
                    Space
                  </kbd>
                  .
                </p>

                <button
                  type="button"
                  disabled={phase !== 'running' || timerStartRef.current === null}
                  onClick={recordSimulatedShot}
                  className="w-full py-3 rounded-xl border-2 border-dashed border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  TAP / SPACEBAR TO SIMULATE SHOT ({currentRepShots.length})
                </button>

                {currentRepShots.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {currentRepShots.map((shot, idx) => (
                      <div
                        key={shot.id}
                        className="px-2.5 py-1.5 rounded-lg bg-stone-100 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-xs font-mono tabular-nums"
                      >
                        <span className="text-stone-400 mr-1.5">#{idx + 1}</span>
                        <span className="font-bold text-stone-900 dark:text-stone-100">
                          {(shot.offsetMs / 1000).toFixed(2)}s
                        </span>
                        <span className="text-stone-500 ml-1.5">
                          ({idx === 0 ? 'draw' : `+${(shot.splitMs / 1000).toFixed(2)}s`})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Current Set Rep Breakdown (shows once >= 1 rep completed) */}
          {completedRepLogs.length > 0 && (
            <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/50 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                  Current Set Progress ({completedRepLogs.length} reps)
                </h3>
                {runMode === 'live-fire' && selectedDrill && selectedDrill.roundsPerRep > 0 && (
                  <span className="text-xs font-medium text-orange-600 dark:text-orange-400">
                    {completedRepLogs.length * selectedDrill.roundsPerRep} rounds logged
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {completedRepLogs.map((r) => (
                  <span
                    key={r.repNumber}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-stone-100 dark:bg-stone-950 border border-stone-200 dark:border-stone-800"
                  >
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      ✓ R{r.repNumber}
                    </span>
                    {r.calloutPicked && (
                      <span className="text-purple-600 dark:text-purple-300 font-medium">
                        {r.calloutPicked}
                      </span>
                    )}
                    {r.shots.length > 0 && (
                      <span className="font-mono text-stone-500">
                        {(r.shots[r.shots.length - 1].offsetMs / 1000).toFixed(2)}s
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Drill Library & History */}
        <aside className="lg:col-span-5 space-y-4">
          {showHistory ? (
            <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Recent Drill Sessions</h2>
                <div className="flex items-center gap-2">
                  {sessionLogs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSessionLogs([])}
                      className="text-xs text-stone-400 hover:text-red-500 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowHistory(false)}
                    className="text-xs px-2 py-1 rounded-md bg-stone-100 dark:bg-stone-800 cursor-pointer"
                  >
                    Back to Drills
                  </button>
                </div>
              </div>

              {sessionLogs.length === 0 ? (
                <div className="py-10 text-center text-xs text-stone-500 dark:text-stone-400">
                  No completed sets yet. Finish a drill set to log it here.
                </div>
              ) : (
                <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                  {sessionLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950/60 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{log.drillName}</span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${modeBadgeStyle(
                            log.mode,
                          )}`}
                        >
                          {modeLabel(log.mode)}
                        </span>
                      </div>
                      <div className="text-xs text-stone-500 dark:text-stone-400 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>{log.completedReps} reps</span>
                        {log.totalRounds > 0 && <span>{log.totalRounds} rds</span>}
                        <span>{new Date(log.completedAt).toLocaleString()}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900/70 p-4 space-y-3">
              {/* Library Header + Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold">Drill Library ({filteredDrills.length})</h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowImportExport(true)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                  >
                    ⇅ Import / Export
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorDrill(null)}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-stone-950 cursor-pointer"
                  >
                    + New Drill
                  </button>
                </div>
              </div>

              {/* Filter Pills + Search */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-stone-100 dark:bg-stone-950 p-0.5 rounded-lg border border-stone-200 dark:border-stone-800">
                  {(['all', 'dry-fire', 'live-fire'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFilterMode(f)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                        filterMode === f
                          ? 'bg-white dark:bg-stone-800 text-stone-900 dark:text-white shadow-xs'
                          : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'
                      }`}
                    >
                      {f === 'all' ? 'All' : f === 'dry-fire' ? 'Dry-Fire' : 'Live-Fire'}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter drills…"
                  className="flex-1 min-w-[120px] rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              {/* Drill Cards List */}
              <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-0.5">
                {filteredDrills.map((drill) => {
                  const isSelected = selectedDrill?.id === drill.id
                  const par = getParTimeSec(drill)
                  return (
                    <div
                      key={drill.id}
                      onClick={() => handleSelectDrill(drill)}
                      className={`group rounded-xl border p-3.5 transition cursor-pointer ${
                        isSelected
                          ? 'border-amber-500 bg-amber-500/8 dark:bg-amber-500/10 shadow-xs'
                          : 'border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/50 hover:border-stone-300 dark:hover:border-stone-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-bold text-stone-900 dark:text-stone-100 truncate">
                              {drill.name}
                            </span>
                            {!drill.builtIn && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300">
                                Custom
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                            <span
                              className={`font-semibold px-1.5 py-0.2 rounded border ${modeBadgeStyle(
                                drill.mode,
                              )}`}
                            >
                              {modeLabel(drill.mode)}
                            </span>
                            <span>{drill.reps === 0 ? '∞ reps' : `${drill.reps} reps`}</span>
                            {par !== null && <span>Par {par.toFixed(1)}s</span>}
                            {drill.roundsPerRep > 0 && (
                              <span>{drill.roundsPerRep} rds/rep</span>
                            )}
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!drill.builtIn && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditorDrill(drill)}
                                className="text-[11px] px-2 py-1 rounded-md text-stone-500 hover:bg-stone-200 dark:hover:bg-stone-800 cursor-pointer"
                                title="Edit"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDrill(drill.id)}
                                className="text-[11px] px-1.5 py-1 rounded-md text-stone-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                                title="Delete"
                              >
                                ✕
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Mini Step Sequence Chips */}
                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {drill.steps.slice(0, 6).map((s) => (
                          <span
                            key={s.id}
                            className="px-1.5 py-0.5 rounded bg-stone-200/70 dark:bg-stone-800/90 text-[10px] font-medium text-stone-600 dark:text-stone-300"
                          >
                            {formatStepChip(s)}
                          </span>
                        ))}
                        {drill.steps.length > 6 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] text-stone-400">
                            +{drill.steps.length - 6} more
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </aside>
      </main>

      {/* Modals */}
      {editorDrill !== undefined && (
        <DrillEditorModal
          initialDrill={editorDrill}
          audio={audioRef.current!}
          onClose={() => setEditorDrill(undefined)}
          onSave={handleSaveDrill}
        />
      )}

      {showImportExport && (
        <DrillImportExportModal
          allDrills={allDrills}
          customDrills={customDrills}
          onImport={handleImportDrills}
          onClose={() => setShowImportExport(false)}
        />
      )}
    </div>
  )
}
