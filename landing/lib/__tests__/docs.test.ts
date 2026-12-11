import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadDoc, searchIndex, shotFile, videoCaptions, videoFile, videoPoster } from '../docs/load'
import { type Block, inline, parseDoc, plain, safeHref } from '../docs/markdown'
import { DOC_SECTIONS, DOC_SLUGS, docHref, neighbours } from '../docs/pages'
import { searchDocs } from '../docs/search'

describe('docs markdown', () => {
  const doc = parseDoc(`# A page

The first paragraph
goes on here.

## What can go wrong

- one \`code\` item
- two, with a [link](/docs/x)
  wrapped

1. first
2. second

\`\`\`bash
make dev
\`\`\`

| Column | Means |
| --- | --- |
| **To do** | ready |

> **Tip:** use a VPN.

::shot board | The board
::video hero | The hero

## What can go wrong
`)

  it('reads the title, the summary and each kind of block', () => {
    expect(doc.title).toBe('A page')
    expect(doc.summary).toBe('The first paragraph goes on here.')
    expect(doc.blocks.map((b) => b.k)).toEqual(['p', 'h', 'list', 'list', 'code', 'table', 'note', 'shot', 'video', 'h'])
    const list = doc.blocks[2] as Extract<Block, { k: 'list' }>
    expect(list.ordered).toBe(false)
    expect(plain(list.items[1]!)).toBe('two, with a link wrapped')
    expect((doc.blocks[3] as Extract<Block, { k: 'list' }>).ordered).toBe(true)
    expect(doc.blocks[4]).toEqual({ k: 'code', lang: 'bash', body: 'make dev' })
    expect(doc.blocks[6]).toMatchObject({ k: 'note', kind: 'tip' })
    expect(doc.blocks[7]).toEqual({ k: 'shot', name: 'board', alt: 'The board' })
  })

  it('gives headings unique anchors', () => {
    const ids = doc.blocks.flatMap((b) => (b.k === 'h' ? [b.id] : []))
    expect(ids).toEqual(['what-can-go-wrong', 'what-can-go-wrong-2'])
  })

  it('refuses a page it cannot show', () => {
    expect(() => parseDoc('No title here')).toThrow(/title/)
    expect(() => parseDoc('# A\n\n```\nnever ends')).toThrow(/never ends/)
    expect(() => parseDoc('# A\n\n::shot board')).toThrow(/description/)
  })

  it('keeps links to this site, anchors and https, and drops the rest', () => {
    expect(safeHref('/docs/x')).toBe('/docs/x')
    expect(safeHref('#a')).toBe('#a')
    expect(safeHref('https://example.com')).toBe('https://example.com')
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'http://plain.example']) expect(safeHref(bad)).toBe('#')
    expect(inline('[x](javascript:alert(1))')).toEqual([{ k: 'link', href: '#', children: [{ k: 'text', text: 'x' }] }, { k: 'text', text: ')' }])
  })
})

describe('docs pages', () => {
  it('has a file for every page, each with a title and a summary', () => {
    expect(DOC_SLUGS.length).toBeGreaterThanOrEqual(10)
    for (const slug of DOC_SLUGS) {
      const d = loadDoc(slug)
      expect(d, slug).toBeDefined()
      expect(d!.title.length, slug).toBeGreaterThan(3)
      expect(d!.summary.length, slug).toBeGreaterThan(20)
    }
    expect(new Set(DOC_SLUGS).size).toBe(DOC_SLUGS.length)
  })

  it('links only to pages that exist', () => {
    const known = new Set(DOC_SLUGS.map(docHref))
    const sitePages = ['/', '/install', '/security', '/self-hosted', '/contact', '/enterprise']
    for (const slug of DOC_SLUGS) {
      const hrefs = JSON.stringify(loadDoc(slug)!.blocks).match(/"href":"[^"]*"/g) ?? []
      for (const h of hrefs.map((x) => x.slice(8, -1))) {
        if (h.startsWith('https://') || h.startsWith('#') || h.startsWith('mailto:')) continue
        expect(h !== '#' && (known.has(h.split('#')[0]!) || sitePages.includes(h)), `${slug} links to ${h}`).toBe(true)
      }
    }
  })

  it('names media in a way the files can follow', () => {
    for (const slug of DOC_SLUGS) {
      for (const b of loadDoc(slug)!.blocks) {
        if (b.k === 'shot' || b.k === 'video') expect(b.name, slug).toMatch(/^[a-z0-9-]+$/)
      }
    }
  })

  it('has every screenshot and video a page shows (make docs-shots, make docs-videos)', () => {
    const missing: string[] = []
    const has = (p: string) => existsSync(join(process.cwd(), 'public', p)) || !missing.push(p)
    for (const slug of DOC_SLUGS) {
      for (const b of loadDoc(slug)!.blocks) {
        if (b.k === 'shot') has(shotFile(b.name))
        if (b.k === 'video') [videoFile(b.name), videoPoster(b.name), videoCaptions(b.name)].forEach(has)
      }
    }
    expect(missing).toEqual([])
  })

  it('answers unknown pages with nothing, so the route says 404', () => {
    expect(loadDoc('nope')).toBeUndefined()
    expect(loadDoc('../package')).toBeUndefined()
  })

  it('walks the pages in order', () => {
    const first = DOC_SECTIONS[0]!.pages[0]!
    expect(neighbours(first).prev).toBeUndefined()
    expect(neighbours(first).next).toBe(DOC_SECTIONS[0]!.pages[1])
    expect(neighbours(DOC_SLUGS[DOC_SLUGS.length - 1]!).next).toBeUndefined()
  })
})

describe('docs search', () => {
  const index = searchIndex()
  const hrefs = (q: string) => searchDocs(index, q).map((h) => h.entry.href)

  it('finds pages by title first, then by headings and summary', () => {
    expect(searchDocs(index, 'install')[0]!.entry.title).toBe('Install on your machine')
    expect(hrefs('sprint retrospective')).toContain(docHref('guides/sprints'))
    expect(searchDocs(index, 'reviewer agent')[0]!.entry.href).toBe(docHref('guides/review'))
  })

  it("finds words that are only in a page's text, and goes to their part", () => {
    expect(hrefs('gemini')).toContain(docHref('get-started/more-accounts'))
    expect(hrefs('API-key')).toContain(docHref('get-started/more-accounts'))
    const agy = searchDocs(index, 'antigravity account')[0]!
    expect(agy.entry.href).toBe(docHref('get-started/more-accounts'))
    expect(agy.snippet.toLowerCase()).toContain('antigravity')
    const deep = searchDocs(index, 'paste code')[0]!
    expect(deep.href).toMatch(/#/)
  })

  it('needs every word, and finds nothing for nothing', () => {
    expect(searchDocs(index, '')).toEqual([])
    expect(searchDocs(index, '  ?! ')).toEqual([])
    expect(searchDocs(index, 'install zebra')).toEqual([])
    expect(searchDocs(index, 'a').length).toBeLessThanOrEqual(8)
  })
})
