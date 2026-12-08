import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generateMetadata as layoutMetadata } from '../../app/layout'
import robots from '../../app/robots'
import sitemap from '../../app/sitemap'
import { shotFile, webpSize } from '../docs/load'
import { DOC_META, DOC_SLUGS, docHref } from '../docs/pages'
import { OG_LOCALE, SHARE, metadataFor } from '../meta'
import { PAGES } from '../nav'
import { PUBLIC_PAGES, breadcrumbs, homeGraph, jsonLdString, lastModified, pageGraph, publicPage } from '../seo'

const APP = join(import.meta.dirname, '../../app')
const SITE = 'https://scraptron.com'

/** Every page route the app has (`app/**​/page.tsx`), as an address; the docs' catch-all as `/docs/*`. */
function routes(dir = APP): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' || name === 'api' ? [] : routes(full)
    if (name !== 'page.tsx') return []
    const path = `/${relative(APP, dir)}`.replace(/\/$/, '') || '/'
    return [path.replace('/[...slug]', '/*')]
  })
}

describe('every public page has its own title, description, canonical and share card', () => {
  it('lists every page route and every docs page', () => {
    const listed = PUBLIC_PAGES.map((p) => p.path)
    for (const r of routes()) {
      if (r === '/docs/*') continue
      expect(listed, r).toContain(r)
    }
    for (const slug of DOC_SLUGS) expect(listed).toContain(docHref(slug))
    expect(Object.keys(DOC_META).sort()).toEqual([...DOC_SLUGS].sort())
    expect(new Set(listed).size).toBe(listed.length)
  })

  it('has titles of 60 characters at most and descriptions of 140 to 160, none the same', () => {
    for (const p of PUBLIC_PAGES) {
      expect(p.title.length, p.title).toBeLessThanOrEqual(60)
      expect(p.title.length, p.title).toBeGreaterThan(20)
      expect(p.description.length, p.description).toBeGreaterThanOrEqual(140)
      expect(p.description.length, p.description).toBeLessThanOrEqual(160)
      expect(p.title).toContain('Scraptron')
    }
    expect(new Set(PUBLIC_PAGES.map((p) => p.title)).size).toBe(PUBLIC_PAGES.length)
    expect(new Set(PUBLIC_PAGES.map((p) => p.description)).size).toBe(PUBLIC_PAGES.length)
  })

  it('gives each page its canonical address, Open Graph and Twitter card', () => {
    for (const p of PUBLIC_PAGES) {
      const m = metadataFor(p.path)
      expect(m.title).toEqual({ absolute: p.title })
      expect(m.description).toBe(p.description)
      expect(m.alternates?.canonical).toBe(p.path)
      expect(m.openGraph).toMatchObject({ url: p.path, title: p.title, description: p.description, siteName: 'Scraptron', locale: OG_LOCALE, images: [SHARE] })
      expect(m.openGraph).toMatchObject({ type: p.kind === 'doc' ? 'article' : 'website' })
      expect(m.twitter).toMatchObject({ card: 'summary_large_image', title: p.title, description: p.description })
    }
    expect(() => publicPage('/no-such-page')).toThrow()
  })

  it('is what each page file exports', async () => {
    const pages: Record<string, () => Promise<{ metadata?: unknown }>> = {
      [PAGES.home]: () => import('../../app/page'),
      [PAGES.how]: () => import('../../app/how-it-works/page'),
      [PAGES.security]: () => import('../../app/security/page'),
      [PAGES.install]: () => import('../../app/install/page'),
      [PAGES.selfHosted]: () => import('../../app/self-hosted/page'),
      [PAGES.enterprise]: () => import('../../app/enterprise/page'),
      [PAGES.docs]: () => import('../../app/docs/page'),
      [PAGES.contact]: () => import('../../app/contact/page'),
    }
    for (const [path, load] of Object.entries(pages)) expect((await load()).metadata, path).toEqual(metadataFor(path))
    const doc = await import('../../app/docs/[...slug]/page')
    for (const slug of DOC_SLUGS) {
      expect(await doc.generateMetadata({ params: Promise.resolve({ slug: slug.split('/') }) })).toEqual(metadataFor(docHref(slug)))
    }
    expect(await doc.generateMetadata({ params: Promise.resolve({ slug: ['nope'] }) })).toEqual({})
  })

  it('leaves no canonical in the layout, so the 404 page points nowhere', async () => {
    const m = await layoutMetadata()
    expect(m.alternates).toBeUndefined()
    expect(m.openGraph).not.toHaveProperty('url')
    expect(m.openGraph).toMatchObject({ locale: OG_LOCALE })
  })
})

describe('sitemap and robots', () => {
  const was = process.env.SCRAPTRON_SITE_URL
  beforeEach(() => { process.env.SCRAPTRON_SITE_URL = SITE })
  afterEach(() => { if (was === undefined) delete process.env.SCRAPTRON_SITE_URL; else process.env.SCRAPTRON_SITE_URL = was })

  it('lists every public page once, at its full address, with when it last changed', () => {
    const map = sitemap()
    expect(map.map((e) => e.url)).toEqual(PUBLIC_PAGES.map((p) => `${SITE}${p.path}`))
    expect(map[0]!.url).toBe(`${SITE}/`)
    for (const e of map) {
      expect(e.lastModified, e.url).toBeInstanceOf(Date)
      expect(e.priority).toBeGreaterThan(0)
    }
  })

  it('takes the newest of a page’s files, and none when they are missing', () => {
    const root = join(import.meta.dirname, '../..')
    const one = lastModified(['content/docs/guides/board.md'], root)!
    const both = lastModified(['content/docs/guides/board.md', 'lib/seo.ts'], root)!
    expect(both.getTime()).toBeGreaterThanOrEqual(one.getTime())
    expect(lastModified(['no/such/file.md'], root)).toBeUndefined()
  })

  it('lets everything be crawled but the API, and names the sitemap', () => {
    expect(robots()).toEqual({ rules: { userAgent: '*', allow: '/', disallow: '/api/' }, sitemap: `${SITE}/sitemap.xml` })
  })
})

describe('structured data', () => {
  /** Every `@id` a node points at is a node in the same graph. */
  const references = (graph: object[]) => {
    const ids = new Set(graph.map((n) => (n as { '@id'?: string })['@id']))
    const refs = [...JSON.stringify(graph).matchAll(/\{"@id":"([^"]+)"\}/g)].map((m) => m[1])
    return { ids, refs }
  }

  it('says on the home page who makes Scraptron, the site, and the software, free to install', () => {
    const g = homeGraph(SITE)
    expect(g['@context']).toBe('https://schema.org')
    expect(g['@graph'].map((n) => n['@type'])).toEqual(['Organization', 'WebSite', 'SoftwareApplication'])
    const [org, , app] = g['@graph'] as Record<string, unknown>[]
    expect(org).toMatchObject({ name: 'Scraptron', url: `${SITE}/`, sameAs: ['https://github.com/bitcko/Scraptron'] })
    expect(app).toMatchObject({ applicationCategory: 'DeveloperApplication', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } })
    expect(app).not.toHaveProperty('aggregateRating')
    const { ids, refs } = references(g['@graph'])
    for (const r of refs) expect(ids.has(r), r).toBe(true)
  })

  it('gives every other page breadcrumbs, and docs pages an article, with every reference resolved', () => {
    for (const p of PUBLIC_PAGES.filter((x) => x.path !== PAGES.home)) {
      const g = pageGraph(SITE, p.path)['@graph'] as Record<string, unknown>[]
      const types = g.map((n) => n['@type'])
      expect(types).toContain('BreadcrumbList')
      expect(types.includes('TechArticle'), p.path).toBe(p.kind === 'doc')
      const { ids, refs } = references(g)
      for (const r of refs) expect(ids.has(r), `${p.path} → ${r}`).toBe(true)
    }
  })

  it('walks from home through Docs to a docs page', () => {
    expect(breadcrumbs(SITE, docHref('guides/board')).itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Docs', item: `${SITE}/docs` },
      { '@type': 'ListItem', position: 3, name: 'The board', item: `${SITE}/docs/guides/board` },
    ])
    expect(breadcrumbs(SITE, PAGES.security).itemListElement.map((i) => i.name)).toEqual(['Home', 'Security'])
  })

  it('is valid JSON that can’t end its script early', () => {
    const s = jsonLdString({ name: '</script><script>alert(1)</script>' })
    expect(s).not.toContain('<')
    expect(JSON.parse(s)).toEqual({ name: '</script><script>alert(1)</script>' })
    for (const p of PUBLIC_PAGES) {
      const text = jsonLdString(p.path === PAGES.home ? homeGraph(SITE) : pageGraph(SITE, p.path))
      expect(() => JSON.parse(text)).not.toThrow()
    }
  })
})

describe('docs pictures hold their space', () => {
  it('reads a screenshot’s width and height from its file', () => {
    expect(webpSize(shotFile('board'))).toEqual({ width: expect.any(Number), height: expect.any(Number) })
    const { width, height } = webpSize(shotFile('board'))!
    expect(width).toBeGreaterThan(height)
    expect(webpSize('/docs/shots/not-there.webp')).toBeUndefined()
    expect(webpSize('/favicon.svg')).toBeUndefined()
  })
})
