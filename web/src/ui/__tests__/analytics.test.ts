import { describe, expect, it } from 'vitest'
import html from '../../../index.html?raw'
import loader from '../../../public/analytics.js?raw'

/** Runs the Google tag loader (`public/analytics.js`) as if the page were at `hostname`; returns what it loaded. */
function loadAt(hostname: string) {
  const added: string[] = []
  const win: { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void } = {}
  const doc = {
    createElement: () => ({ async: false, src: '' }),
    head: { appendChild: (el: { src: string }) => added.push(el.src) },
  }
  new Function('window', 'document', 'location', loader)(win, doc, { hostname })
  return { added, calls: win.dataLayer?.length ?? 0 }
}

describe('Google Analytics in the web app', () => {
  it('loads on the hosted app only', () => {
    for (const host of ['app.scraptron.com', 'demo.scraptron.com']) {
      const r = loadAt(host)
      expect(r.added).toEqual(['https://www.googletagmanager.com/gtag/js?id=G-3LQ39JH28V'])
      expect(r.calls).toBe(2)
    }
    for (const host of ['localhost', '127.0.0.1', 'scraptron.example.com', 'scraptron.com.evil.example', 'myscraptron.com']) {
      expect(loadAt(host)).toEqual({ added: [], calls: 0 })
    }
  })

  it('is a same-origin file, because the CSP blocks inline scripts', () => {
    expect(html).toContain('<script src="/analytics.js"></script>')
    // Every <script> in the page has a src and no code of its own.
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    expect(scripts.length).toBeGreaterThan(0)
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc=/)
      expect(body.trim()).toBe('')
    }
  })
})
