import { useState, useMemo, type ChangeEvent } from 'react'
import {
  type DrillDefinition,
  exportDrillsToJson,
  formatStepChip,
  parseImportedDrills,
} from '../lib/drillTypes'
import { EXAMPLE_IMPORT_JSON } from '../lib/drillPresets'

interface DrillImportExportModalProps {
  allDrills: DrillDefinition[]
  customDrills: DrillDefinition[]
  onImport: (drills: DrillDefinition[]) => void
  onClose: () => void
}

export function DrillImportExportModal({
  allDrills,
  customDrills,
  onImport,
  onClose,
}: DrillImportExportModalProps) {
  const [tab, setTab] = useState<'import' | 'export'>('import')
  const [rawJson, setRawJson] = useState('')
  const [exportScope, setExportScope] = useState<'custom' | 'all'>(
    customDrills.length > 0 ? 'custom' : 'all',
  )
  const [copied, setCopied] = useState(false)

  const parsed = useMemo(() => {
    if (!rawJson.trim()) return { drills: [] as DrillDefinition[], error: undefined }
    return parseImportedDrills(rawJson)
  }, [rawJson])

  const exportText = useMemo(() => {
    const list = exportScope === 'custom' ? customDrills : allDrills
    return exportDrillsToJson(list)
  }, [exportScope, customDrills, allDrills])

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawJson(reader.result)
      }
    }
    reader.readAsText(file)
  }

  const handleCopyExport = async () => {
    try {
      await navigator.clipboard.writeText(exportText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore
    }
  }

  const handleDownloadExport = () => {
    const blob = new Blob([exportText], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `ay-amory-drills-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4 anim-backdrop">
      <div className="w-full max-w-2xl max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0 anim-sheet">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 dark:border-stone-800">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
              Import &amp; Export Drills
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Share drill packs as lightweight JSON or paste a single custom drill.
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

        {/* Tabs */}
        <div className="px-5 pt-3 pb-3 flex items-center gap-2 border-b border-stone-200 dark:border-stone-800">
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'import'
                ? 'bg-amber-500 text-stone-950'
                : 'bg-stone-100 dark:bg-stone-900 text-stone-600 dark:text-stone-300'
            }`}
          >
            ↓ Import JSON
          </button>
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'export'
                ? 'bg-amber-500 text-stone-950'
                : 'bg-stone-100 dark:bg-stone-900 text-stone-600 dark:text-stone-300'
            }`}
          >
            ↑ Export JSON
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {tab === 'import' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-stone-600 dark:text-stone-400">
                  Paste drill JSON (single drill, array, or bundle)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRawJson(EXAMPLE_IMPORT_JSON)}
                    className="text-xs px-2.5 py-1 rounded-md border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                  >
                    Load Example JSON
                  </button>
                  <label className="text-xs px-2.5 py-1 rounded-md bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-200 hover:bg-stone-200 dark:hover:bg-stone-700 cursor-pointer">
                    Upload .json
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <textarea
                rows={9}
                value={rawJson}
                onChange={(e) => setRawJson(e.target.value)}
                placeholder={'{\n  "name": "My Custom Drill",\n  "mode": "dry-fire",\n  "reps": 8,\n  "restSec": 4,\n  "steps": [\n    { "type": "speak", "text": "Standby" },\n    { "type": "wait", "minSec": 1.5, "maxSec": 3.0 },\n    { "type": "beep", "tone": "start" },\n    { "type": "wait", "minSec": 1.8 },\n    { "type": "beep", "tone": "par" }\n  ]\n}'}
                className="w-full font-mono text-xs rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 p-3 text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />

              {parsed.error && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
                  {parsed.error}
                </div>
              )}

              {parsed.drills.length > 0 && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2">
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    ✓ Ready to import {parsed.drills.length}{' '}
                    {parsed.drills.length === 1 ? 'drill' : 'drills'}
                  </div>
                  <div className="space-y-1.5">
                    {parsed.drills.map((d) => (
                      <div
                        key={d.id}
                        className="rounded-lg bg-white/70 dark:bg-stone-950/70 px-3 py-2 text-xs"
                      >
                        <div className="font-semibold text-stone-900 dark:text-stone-100">
                          {d.name}{' '}
                          <span className="font-normal text-stone-500">
                            ({d.mode} · {d.reps === 0 ? '∞' : `${d.reps} reps`})
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {d.steps.map((s) => (
                            <span
                              key={s.id}
                              className="px-1.5 py-0.5 rounded bg-stone-200/80 dark:bg-stone-800 text-[11px] text-stone-700 dark:text-stone-300"
                            >
                              {formatStepChip(s)}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setExportScope('custom')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      exportScope === 'custom'
                        ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900'
                        : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                    }`}
                  >
                    Custom Only ({customDrills.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportScope('all')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      exportScope === 'all'
                        ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900'
                        : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                    }`}
                  >
                    All Drills ({allDrills.length})
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyExport()}
                    className="px-3 py-1 rounded-md text-xs font-medium border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                  >
                    {copied ? '✓ Copied' : 'Copy JSON'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadExport}
                    className="px-3 py-1 rounded-md text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-stone-950 cursor-pointer"
                  >
                    Download .json
                  </button>
                </div>
              </div>

              <pre className="max-h-72 overflow-auto font-mono text-xs rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900 p-3 text-stone-700 dark:text-stone-300">
                {exportText}
              </pre>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/40">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-800 cursor-pointer"
          >
            Close
          </button>
          {tab === 'import' && (
            <button
              type="button"
              disabled={parsed.drills.length === 0}
              onClick={() => {
                onImport(parsed.drills)
                onClose()
              }}
              className="px-5 py-2 rounded-lg text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-stone-950 disabled:opacity-40 cursor-pointer"
            >
              Import {parsed.drills.length > 0 ? `(${parsed.drills.length})` : ''}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
