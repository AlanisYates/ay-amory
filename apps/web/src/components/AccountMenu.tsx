import { useEffect, useRef, useState } from 'react'

export interface AccountMenuProps {
  email: string
  firstName?: string | null
  theme: 'light' | 'dark'
  backupActive?: boolean
  onToggleTheme: () => void
  onOpenBackup: () => void
  onLogout: () => void
}

export function AccountMenu({
  email,
  firstName,
  theme,
  backupActive = false,
  onToggleTheme,
  onOpenBackup,
  onLogout,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handleMouseDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const menuItemClass =
    'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm text-[var(--fg)] hover:bg-[var(--well)] transition-colors cursor-pointer'
  const pillClass =
    'font-mono text-[10px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)] border border-[var(--border)]'

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)] transition-colors cursor-pointer"
      >
        <svg
          className="h-4 w-4 sm:h-[18px] sm:w-[18px]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21v-1a8 8 0 0 1 16 0v1" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account menu"
          className="absolute right-0 z-50 mt-2 w-56 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-1.5 shadow-lg"
        >
          <div className="mb-1.5 border-b border-[var(--border)] px-3 pb-2.5 pt-2">
            {firstName ? (
              <p className="truncate text-sm font-semibold text-[var(--fg)]">{firstName}</p>
            ) : (
              <p className="recon-micro">Account</p>
            )}
            <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--muted)]">
              {email}
            </p>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onOpenBackup()
            }}
            className={
              backupActive
                ? `${menuItemClass} bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)]`
                : menuItemClass
            }
          >
            <span>Backup &amp; Restore</span>
            {backupActive && (
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                Active
              </span>
            )}
          </button>

          <button type="button" role="menuitem" onClick={onToggleTheme} className={menuItemClass}>
            <span>Appearance</span>
            <span className={pillClass}>{theme === 'dark' ? 'Dark' : 'Light'}</span>
          </button>

          <div className="my-1 border-t border-[var(--border)]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onLogout()
            }}
            className={`${menuItemClass} text-[var(--danger)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]`}
          >
            <span>Sign Out</span>
          </button>
        </div>
      )}
    </div>
  )
}
