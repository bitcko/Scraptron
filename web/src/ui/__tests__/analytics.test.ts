import { describe, expect, it } from 'vitest'
import html from '../../../index.html?raw'

/** Runs index.html's inline Google tag loader as if the page were at `hostname`; returns what it loaded. */
function loadAt(hostname: string) {
  const code = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ''
  const added: string[] = []
  const win: { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void } = {}
  const doc = {
    createElement: () => ({ async: false, src: '' }),
    head: { appendChild: (el: { src: string }) => added.push(el.src) },
  }
  new Function('window', 'document', 'location', code)(win, doc, { hostname })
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
})
