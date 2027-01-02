export interface AppsHubProps {
  onOpenPpr: () => void
  onOpenBackup: () => void
  onOpenVault: () => void
  onOpenRanges: () => void
}

export function AppsHub({ onOpenPpr, onOpenBackup, onOpenVault, onOpenRanges }: AppsHubProps) {
  const tileClass =
    'group text-left rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 hover:border-[var(--accent)]/60 transition-colors flex flex-col justify-between gap-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
  const iconBoxClass =
    'inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--well)] text-[var(--fg)] border border-[var(--border)] group-hover:bg-[var(--accent-soft)] group-hover:text-[var(--accent)] group-hover:border-[var(--accent)]/30 transition-colors'
  const accentBadgeClass =
    'font-mono text-[10px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]'
  const subtleBadgeClass =
    'font-mono text-[10px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)] border border-[var(--border)]'
  const ctaClass =
    'font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--muted)] group-hover:text-[var(--accent)] flex items-center gap-1 transition-colors'
  const titleClass = 'text-base font-semibold text-[var(--fg)] group-hover:text-[var(--accent)] transition-colors'
  const descClass = 'mt-1 text-xs text-[var(--muted)] leading-relaxed'

  return (
    <div className="space-y-6">
      <div>
        <p className="recon-micro mb-1">04 // APPS &amp; LABS</p>
        <h2 className="text-2xl font-bold tracking-tight text-[var(--fg)]">
          Apps
        </h2>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Training labs, calculators, and armory data modules for daily range work.
        </p>
      </div>

      {/* 01 // TRAINING LABS & CALCULATORS */}
      <div>
        <p className="recon-micro mb-2">01 // TRAINING LABS &amp; CALCULATORS</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Drill & Cue Lab */}
          <a href="/drill-lab" className={tileClass}>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={iconBoxClass}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="13" r="8" />
                    <path d="M12 9v4l2.5 1.5" />
                    <path d="M9 2h6" />
                  </svg>
                </span>
                <span className={accentBadgeClass}>Lab</span>
              </div>
              <div>
                <h3 className={titleClass}>
                  Drill &amp; Cue Lab
                </h3>
                <p className={descClass}>
                  Audio drill timer for dry-fire and live-fire with random start delays, par times,
                  voice cues, reactive callouts, custom builder, and JSON import/export.
                </p>
              </div>
            </div>
            <div className={ctaClass}>
              Open Drill Lab <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
            </div>
          </a>

          {/* Target Photo Lab */}
          <a href="/target-lab" className={tileClass}>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={iconBoxClass}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <circle cx="12" cy="12" r="5" />
                    <circle cx="12" cy="12" r="1.5" />
                  </svg>
                </span>
                <span className={subtleBadgeClass}>Beta</span>
              </div>
              <div>
                <h3 className={titleClass}>
                  Target Photo Lab
                </h3>
                <p className={descClass}>
                  Auto-align target photos (supports 4-corner blue painter&apos;s tape lock) and diff
                  new bullet holes per string with MPI &amp; group analysis.
                </p>
              </div>
            </div>
            <div className={ctaClass}>
              Open Target Lab <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
            </div>
          </a>

          {/* PPR Calculator */}
          <button type="button" onClick={onOpenPpr} className={tileClass}>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={iconBoxClass}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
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
                <span className={subtleBadgeClass}>Tool</span>
              </div>
              <div>
                <h3 className={titleClass}>
                  PPR Calculator
                </h3>
                <p className={descClass}>
                  Quickly compare box or case pricing per round (including shipping &amp; tax) while
                  shopping for ammo.
                </p>
              </div>
            </div>
            <div className={ctaClass}>
              Open Calculator <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
            </div>
          </button>
        </div>
      </div>

      {/* 02 // ARMORY & DATA MODULES */}
      <div>
        <p className="recon-micro mb-2">02 // ARMORY &amp; DATA MODULES</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Saved Ranges & Passes */}
          <button type="button" onClick={onOpenRanges} className={tileClass}>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={iconBoxClass}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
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
                <span className={accentBadgeClass}>Range Days</span>
              </div>
              <div>
                <h3 className={titleClass}>
                  Saved Ranges &amp; Passes
                </h3>
                <p className={descClass}>
                  Digital membership barcodes with Scan Boost, range ammo rules, lane booking links,
                  and renewal/waiver alerts.
                </p>
              </div>
            </div>
            <div className={ctaClass}>
              Open Ranges Hub <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
            </div>
          </button>

          {/* Documents & Vault */}
          <button type="button" onClick={onOpenVault} className={tileClass}>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={iconBoxClass}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <path d="M9 12l2 2 4-4" />
                  </svg>
                </span>
                <span className={accentBadgeClass}>Guns</span>
              </div>
              <div>
                <h3 className={titleClass}>
                  Documents &amp; Vault
                </h3>
                <p className={descClass}>
                  NFA tax stamps &amp; trusts, permit expiration reminders, .EFT fingerprints, and
                  1-click insurance inventory exports.
                </p>
              </div>
            </div>
            <div className={ctaClass}>
              Open Vault <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
            </div>
          </button>

          {/* Backup & Restore */}
          <button type="button" onClick={onOpenBackup} className={tileClass}>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className={iconBoxClass}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" x2="12" y1="15" y2="3" />
                  </svg>
                </span>
                <span className={subtleBadgeClass}>Account</span>
              </div>
              <div>
                <h3 className={titleClass}>
                  Backup &amp; Restore
                </h3>
                <p className={descClass}>
                  Export your weapons, ammo ledger, gear, and range-day history to JSON or restore
                  from a previous backup.
                </p>
              </div>
            </div>
            <div className={ctaClass}>
              Open Backup <span className="transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span>
            </div>
          </button>
        </div>
      </div>
    </div>
  )
}
