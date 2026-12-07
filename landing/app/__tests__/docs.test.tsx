import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { parseDoc } from '@/lib/docs/markdown'
import { DocBlocks } from '../docs/doc-blocks'
import { SiteHeader } from '../site-chrome'

const render = (md: string) => renderToStaticMarkup(<DocBlocks blocks={parseDoc(`# T\n\n${md}`).blocks} />)

describe('docs pages render', () => {
  it('shows text as text, never as HTML', () => {
    const h = render('A <script>alert(1)</script> and <b>bold</b>.')
    expect(h).not.toContain('<script>')
    expect(h).toContain('&lt;script&gt;')
  })

  it('opens outside links in a new tab, safely, and keeps site links as they are', () => {
    const h = render('[Claude Code](https://example.com/claude) and [install](/docs/get-started/install).')
    expect(h).toContain('href="https://example.com/claude" rel="noopener noreferrer" target="_blank"')
    expect(h).toMatch(/href="\/docs\/get-started\/install">install/)
  })

  it('shows a placeholder for a screenshot or video not made yet, saying what it will show', () => {
    const h = render('::shot not-taken-yet | The board with a card in each column\n\n::video not-recorded | The hero')
    expect(h).toContain('aria-label="Screenshot coming: The board with a card in each column"')
    expect(h).toContain('aria-label="Video coming: The hero"')
    expect(h).not.toContain('<img')
    expect(h).not.toContain('<video')
  })

  it('gives sections an anchor, code a Copy button, notes their kind and tables their headers', () => {
    const h = render('## What can go wrong\n\n```bash\nmake dev\n```\n\n> **Warning:** careful.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |')
    expect(h).toContain('id="what-can-go-wrong"')
    expect(h).toContain('>Copy<')
    expect(h).toContain('doc-note-warning')
    expect(h).toContain('<th scope="col">A</th>')
  })

  it('has Docs in the header', () => {
    expect(renderToStaticMarkup(<SiteHeader current="/docs" />)).toMatch(/href="\/docs" aria-current="page">Docs/)
  })
})
