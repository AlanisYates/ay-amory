interface ToolsHubProps {
  onOpenPpr: () => void
  onOpenBackup: () => void
  onOpenVault: () => void
  onOpenRanges: () => void
}

export function ToolsHub({ onOpenPpr, onOpenBackup, onOpenVault, onOpenRanges }: ToolsHubProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
          Tools
        </h2>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
          Utilities and training labs for dry-fire practice, range prep, and armory management.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Drill & Cue Lab */}
        <a
          href="/drill-lab"
          className="group rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-sm hover:border-amber-500/70 dark:hover:border-amber-500/60 transition flex flex-col justify-between gap-4"
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="13" r="8" />
                  <path d="M12 9v4l2.5 1.5" />
                  <path d="M9 2h6" />
                </svg>
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                New
              </span>
            </div>
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                Drill &amp; Cue Lab
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Audio drill timer for dry-fire and live-fire with random start delays, par times,
                voice cues, reactive callouts, custom builder, and JSON import/export.
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1">
            Open Drill Lab <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </div>
        </a>

        {/* Target Photo Lab */}
        <a
          href="/target-lab"
          className="group rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-sm hover:border-indigo-500/70 dark:hover:border-indigo-500/60 transition flex flex-col justify-between gap-4"
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="9" />
                  <circle cx="12" cy="12" r="5" />
                  <circle cx="12" cy="12" r="1.5" />
                </svg>
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                Beta
              </span>
            </div>
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                Target Photo Lab
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Auto-align target photos (supports 4-corner blue painter&apos;s tape lock) and diff
                new bullet holes per string with MPI &amp; group analysis.
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
            Open Target Lab <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </div>
        </a>

        {/* PPR Quick Calculator */}
        <button
          type="button"
          onClick={onOpenPpr}
          className="group text-left rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-sm hover:border-neutral-400 dark:hover:border-neutral-600 transition flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="space-y-2.5">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
              <svg
                className="w-5 h-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="4" y="2" width="16" height="20" rx="2" />
                <line x1="8" x2="16" y1="6" y2="6" />
                <line x1="8" x2="8.01" y1="12" y2="12" />
                <line x1="12" x2="12.01" y1="12" y2="12" />
                <line x1="16" x2="16.01" y1="12" y2="12" />
                <line x1="8" x2="8.01" y1="16" y2="16" />
                <line x1="12" x2="16" y1="16" y2="16" />
              </svg>
            </span>
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                PPR Calculator
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Quickly compare box or case pricing per round (including shipping &amp; tax) while
                shopping for ammo.
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1">
            Open Calculator <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </div>
        </button>

        {/* Saved Ranges & Passes */}
        <button
          type="button"
          onClick={onOpenRanges}
          className="group text-left rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-sm hover:border-amber-500/70 dark:hover:border-amber-500/60 transition flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="2" y="5" width="20" height="14" rx="2" />
                  <path d="M6 9v6" />
                  <path d="M9 9v6" />
                  <path d="M13 9v6" />
                  <path d="M16 9v6" />
                  <path d="M18 9v6" />
                </svg>
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                New
              </span>
            </div>
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                Saved Ranges &amp; Passes
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Digital membership barcodes with Scan Boost, range ammo rules, lane booking links,
                and renewal/waiver alerts.
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1">
            Open Ranges Hub <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </div>
        </button>

        {/* Documents & Vault */}
        <button
          type="button"
          onClick={onOpenVault}
          className="group text-left rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-sm hover:border-emerald-500/70 dark:hover:border-emerald-500/60 transition flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="M9 12l2 2 4-4" />
                </svg>
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                New
              </span>
            </div>
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                Documents &amp; Vault
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                NFA tax stamps &amp; trusts, permit expiration reminders, .EFT fingerprints, and
                1-click insurance inventory exports.
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
            Open Vault <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </div>
        </button>

        {/* Backup & Restore */}
        <button
          type="button"
          onClick={onOpenBackup}
          className="group text-left rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 shadow-sm hover:border-neutral-400 dark:hover:border-neutral-600 transition flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="space-y-2.5">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30">
              <svg
                className="w-5 h-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" x2="12" y1="15" y2="3" />
              </svg>
            </span>
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Backup &amp; Restore
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Export your weapons, ammo ledger, gear, and range-day history to JSON or restore
                from a previous backup.
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1">
            Open Backup <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </div>
        </button>
      </div>
    </div>
  )
}
