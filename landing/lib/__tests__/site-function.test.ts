import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** The CloudFront Function in front of the S3 site, loaded as CloudFront runs it (a plain script with `handler`). */
const src = readFileSync(join(import.meta.dirname, '../../cloudfront/site-function.js'), 'utf8')
const handler = new Function(`${src}; return handler`)() as (e: unknown) => {
  uri?: string
  statusCode?: number
  headers: Record<string, { value: string }>
}

const run = (uri: string, host = 'scraptron.com', querystring: Record<string, unknown> = {}) =>
  handler({ request: { uri, querystring, headers: { host: { value: host } } } })

describe('the CloudFront site function', () => {
  it('maps clean addresses to the exported files', () => {
    expect(run('/').uri).toBe('/index.html')
    expect(run('/contact').uri).toBe('/contact.html')
    expect(run('/docs').uri).toBe('/docs.html')
    expect(run('/docs/get-started/install').uri).toBe('/docs/get-started/install.html')
  })

  it('leaves files alone', () => {
    for (const uri of ['/.well-known/landing-rev', '/favicon.svg', '/robots.txt', '/sitemap.xml', '/_next/static/chunks/a.js', '/contact.txt', '/og.jpg']) {
      expect(run(uri).uri).toBe(uri)
    }
  })

  it('sends www. to the bare domain in one hop, keeping the path and query', () => {
    const r = run('/contact', 'www.scraptron.com', { reason: { value: 'demo' } })
    expect(r.statusCode).toBe(301)
    expect(r.headers.location?.value).toBe('https://scraptron.com/contact?reason=demo')
  })

  it('sends the old addresses where their content lives now', () => {
    expect(run('/board')).toMatchObject({ statusCode: 301, headers: { location: { value: '/how-it-works#board' } } })
    expect(run('/tools/')).toMatchObject({ statusCode: 301, headers: { location: { value: '/how-it-works#tools' } } })
    expect(run('/status')).toMatchObject({ statusCode: 302, headers: { location: { value: '/' } } })
  })

  it('drops a trailing slash with a redirect, so each page has one address', () => {
    const r = run('/contact/', 'scraptron.com', { reason: { value: 'install' } })
    expect(r.statusCode).toBe(301)
    expect(r.headers.location?.value).toBe('/contact?reason=install')
  })
})
