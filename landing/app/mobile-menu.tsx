'use client'

import { useEffect, useId, useState } from 'react'
import { MENU_GROUPS, PAGES } from '@/lib/nav'

/**
 * The menu on narrow screens: a button that opens a full-height sheet under the bar, with the pages in two groups
 * (side by side when there is room) and Install pinned at the bottom. It closes on a link, on Escape, and when the window grows wide enough for the bar's
 * own links; the page behind doesn't scroll while it is open.
 */
export function MobileMenu({ current }: { current?: string }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const wide = window.matchMedia('(min-width: 960px)')
    const onWide = () => wide.matches && setOpen(false)
    document.addEventListener('keydown', onKey)
    wide.addEventListener('change', onWide)
    document.documentElement.classList.add('menu-open')
    return () => {
      document.removeEventListener('keydown', onKey)
      wide.removeEventListener('change', onWide)
      document.documentElement.classList.remove('menu-open')
    }
  }, [open])
  return (
    <div className="menu" data-open={open || undefined}>
      <button type="button" className="menu-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="menu-icon" aria-hidden="true"><i /><i /><i /></span>
        {open ? 'Close' : 'Menu'}
      </button>
      <nav id={id} className="menu-sheet" aria-label="Menu" hidden={!open}>
        <div className="menu-groups">
          {MENU_GROUPS.map((g) => (
            <div key={g.title} className="menu-group">
              <p>{g.title}</p>
              {g.links.map(({ href, label }) => (
                <a key={href} href={href} aria-current={href === current ? 'page' : undefined} onClick={() => setOpen(false)}>
                  {label}
                  <span aria-hidden="true">→</span>
                </a>
              ))}
            </div>
          ))}
        </div>
        {/* Pinned to the bottom, so Install shows even when a short screen has to scroll the links. */}
        <div className="menu-foot">
          <a className="btn btn-primary menu-cta" href={PAGES.install} onClick={() => setOpen(false)}>Install Scraptron</a>
        </div>
      </nav>
    </div>
  )
}
