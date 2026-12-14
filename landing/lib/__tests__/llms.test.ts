import { describe, expect, it } from 'vitest'
import { DOC_META, DOC_SECTIONS, docHref } from '../docs/pages'
import { docForLlms, llmsFullTxt, llmsTxt } from '../llms'
import { PUBLIC_PAGES } from '../seo'

const SITE = 'https://scraptron.com'

describe('llms.txt', () => {
  const txt = llmsTxt(SITE)

  it('follows llmstxt.org: a title, a one-line summary, then sections of links', () => {
    const lines = txt.split('\n')
    expect(lines[0]).toBe('# Scraptron')
    expect(lines[2]).toMatch(/^> Run a company of AI coding agents/)
    expect(txt).toMatch(/^## Site$/m)
    expect(txt).toMatch(/^## Optional$/m)
    // Every list line is a link with a description, and every link is absolute.
    for (const l of lines.filter((x) => x.startsWith('- '))) expect(l).toMatch(/^- \[[^\]]+\]\(https:\/\/[^)]+\): \S/)
  })

  it('lists every public page and every docs page, in the sidebar order', () => {
    for (const p of PUBLIC_PAGES) expect(txt).toContain(`](${SITE}${p.path === '/' ? '/' : p.path}): ${p.description}`)
    const slugs = DOC_SECTIONS.flatMap((s) => s.pages)
    const at = slugs.map((s) => txt.indexOf(`(${SITE}${docHref(s)})`))
    expect(at.every((i) => i > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    for (const s of DOC_SECTIONS) expect(txt).toContain(`## Docs: ${s.title}`)
    for (const s of slugs) expect(txt).toContain(`[${DOC_META[s]!.name}]`)
  })

  it('points to the full docs and the source', () => {
    expect(txt).toContain(`(${SITE}/llms-full.txt)`)
    expect(txt).toContain('(https://github.com/bitcko/Scraptron)')
  })
})

describe('llms-full.txt', () => {
  it('turns screenshots into what they show and makes site links absolute', () => {
    const md = '# T\n\nSee [install](/docs/get-started/install) and [x](https://example.com).\n\n::shot board | The board with a card in each column\n'
    const out = docForLlms(md, SITE)
    expect(out).toContain(`[install](${SITE}/docs/get-started/install)`)
    expect(out).toContain('[x](https://example.com)')
    expect(out).toContain('*(Screenshot: The board with a card in each column)*')
    expect(out).not.toContain('::shot')
  })

  it('has every docs page, each under its address', () => {
    const full = llmsFullTxt(SITE)
    for (const slug of DOC_SECTIONS.flatMap((s) => s.pages)) expect(full).toContain(`Source: ${SITE}${docHref(slug)}`)
    expect(full).not.toMatch(/^::(shot|video)/m)
    expect(full).not.toMatch(/\]\(\/[^/]/)
  })
})
