import { describe, expect, it } from 'vitest'
import { DETAIL_PAGES, HOW_PARTS, detailPage } from '../details'
import { SITE_NAV } from '../nav'

describe('detail pages', () => {
  it('has one for each of the header’s Security, Install, Self-hosted and Enterprise', () => {
    expect(DETAIL_PAGES.map((p) => p.path)).toEqual(['/security', '/install', '/self-hosted', '/enterprise'])
    for (const p of DETAIL_PAGES) expect(SITE_NAV.some((l) => l.href === p.path)).toBe(true)
    expect(() => detailPage('/nope')).toThrow()
  })

  it('puts the board and your tools on How it works, at their own anchors', () => {
    expect(HOW_PARTS.map((p) => p.path)).toEqual(['/how-it-works#board', '/how-it-works#tools'])
    for (const p of HOW_PARTS) expect(SITE_NAV.some((l) => l.href === p.path)).toBe(false)
  })

  it('fills every page with sections of short, plain cards', () => {
    for (const p of [...DETAIL_PAGES, ...HOW_PARTS]) {
      expect(p.sections.length).toBeGreaterThan(1)
      expect(p.metaTitle.length).toBeLessThan(80)
      for (const s of p.sections) {
        expect(s.items.length).toBeGreaterThan(1)
        expect(new Set(s.items.map((i) => i.title)).size).toBe(s.items.length)
        for (const i of s.items) {
          expect(i.text).toMatch(/[.:]$/)
          expect(i.title).not.toMatch(/[A-Z].*\b[A-Z][a-z]+ [A-Z][a-z]+ [A-Z]/) // sentence case, not Title Case
        }
      }
    }
  })

  it('never shows a command that starts with a token or password', () => {
    const codes = [...DETAIL_PAGES, ...HOW_PARTS].flatMap((p) => p.sections.flatMap((s) => s.items.map((i) => i.code ?? '')))
    for (const c of codes) expect(c).not.toMatch(/TOKEN=|password|scr_/i)
  })
})
