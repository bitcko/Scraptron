import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import NotFound, { LOST_LINKS, metadata } from '../not-found'

describe('page not found', () => {
  const h = renderToStaticMarkup(<NotFound />)

  it('says the page is not here, with the site header and footer around it', () => {
    expect(h).toContain('404 · not found')
    expect(h).toMatch(/<h1>This page isn’t here<\/h1>/)
    expect(h).toContain('class="nav"')
    expect(h).toContain('class="footer"')
    expect(h).toContain('href="#main"')
  })

  it('offers a way home and to the docs first', () => {
    expect(h).toMatch(/class="btn btn-primary" href="\/">Back to home/)
    expect(h).toMatch(/class="btn btn-ghost" href="\/docs">Read the docs/)
  })

  it('links every main page, each with a line on what is there', () => {
    for (const href of ['/', '/how-it-works', '/install', '/docs', '/security', '/contact']) {
      expect(LOST_LINKS.some((l) => l.href === href)).toBe(true)
    }
    for (const l of LOST_LINKS) {
      expect(l.text.length).toBeGreaterThan(10)
      expect(h).toContain(l.text)
    }
  })

  it('has its own title', () => {
    expect(metadata.title).toEqual({ absolute: 'Page not found · Scraptron' })
  })
})
