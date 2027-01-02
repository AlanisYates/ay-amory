import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AccountMenu } from './AccountMenu'
import { AppsHub } from './AppsHub'

const noop = () => {}

function unescapeHtml(html: string): string {
  return html
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
}

describe('nav-hub components', () => {
  it('AccountMenu renders a circular trigger with menu aria attributes and hides the email when closed', () => {
    const html = unescapeHtml(
      renderToStaticMarkup(
        createElement(AccountMenu, {
          email: 'alanis@yates.dev',
          theme: 'light',
          onToggleTheme: noop,
          onOpenBackup: noop,
          onLogout: noop,
        }),
      ),
    )
    expect(html).toContain('aria-label="Account menu"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('rounded-full')
    // Trigger button gets a visible focus ring for keyboard navigation.
    expect(html).toContain('focus-visible:ring-2')
    // Closed state: no dropdown, no menu role, and the email is not exposed.
    expect(html).not.toContain('role="menu"')
    expect(html).not.toContain('alanis@yates.dev')
  })

  it('AppsHub renders both labeled sections, all six tile titles, and the lab links', () => {
    const html = unescapeHtml(
      renderToStaticMarkup(
        createElement(AppsHub, {
          onOpenPpr: noop,
          onOpenBackup: noop,
          onOpenVault: noop,
          onOpenRanges: noop,
        }),
      ),
    )
    expect(html).toContain('01 // TRAINING LABS & CALCULATORS')
    expect(html).toContain('02 // ARMORY & DATA MODULES')
    const titles = [
      'Drill & Cue Lab',
      'Target Photo Lab',
      'PPR Calculator',
      'Saved Ranges & Passes',
      'Documents & Vault',
      'Backup & Restore',
    ]
    for (const title of titles) {
      expect(html).toContain(title)
    }
    expect(html).toContain('href="/drill-lab"')
    expect(html).toContain('href="/target-lab"')
    // Decorative SVG icons and CTA arrows are hidden from assistive tech.
    expect(html).toContain('aria-hidden="true"')
    const ariaHiddenCount = html.split('aria-hidden="true"').length - 1
    expect(ariaHiddenCount).toBe(12) // 6 tile icons + 6 arrow spans
  })
})
