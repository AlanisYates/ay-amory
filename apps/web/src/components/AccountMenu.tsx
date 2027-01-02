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
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const menuItemBase =
    'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
  const pillClass =
    'font-mono text-[10px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded-full bg-[var(--well)] text-[var(--muted)] border border-[var(--border)]'

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--fg)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <svg
          aria-hidden="true"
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
          className="absolute right-0 z-50 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--border)] bg-[var(--card)] p-1.5 shadow-lg"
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
                ? `${menuItemBase} bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)]`
                : `${menuItemBase} text-[var(--fg)] hover:bg-[var(--well)]`
            }
          >
            <span>Backup &amp; Restore</span>
            {backupActive && (
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                Active
              </span>
            )}
          </button>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={theme === 'dark'}
            onClick={onToggleTheme}
            className={`${menuItemBase} text-[var(--fg)] hover:bg-[var(--well)]`}
          >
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
            className={`${menuItemBase} text-[var(--danger)] hover:bg-[var(--danger-soft)]`}
          >
            <span>Sign Out</span>
          </button>
        </div>
      )}
    </div>
  )
}
