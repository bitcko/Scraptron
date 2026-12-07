import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Doc, parseDoc } from './markdown'
import { DOC_SLUGS, docHref, sectionOf } from './pages'

/** Where the pages and their media are, from the landing app's folder (where `next` and `vitest` run). */
const ROOT = process.cwd()
const CONTENT = join(ROOT, 'content', 'docs')
const PUBLIC = join(ROOT, 'public')

/** A page, read and parsed. Unknown slugs are `undefined`, so the route answers 404. */
export function loadDoc(slug: string): Doc | undefined {
  if (!DOC_SLUGS.includes(slug)) return undefined
  return parseDoc(readFileSync(join(CONTENT, `${slug}.md`), 'utf8'))
}

/** What the search box looks through: each page's title, section, summary and headings. */
export interface SearchEntry {
  href: string
  title: string
  section: string
  summary: string
  headings: string[]
}

export function searchIndex(): SearchEntry[] {
  return DOC_SLUGS.map((slug) => {
    const d = loadDoc(slug)!
    return {
      href: docHref(slug),
      title: d.title,
      section: sectionOf(slug)?.title ?? '',
      summary: d.summary,
      headings: d.blocks.flatMap((b) => (b.k === 'h' ? [b.text] : [])),
    }
  })
}

/** The files a screenshot or video uses, and whether they exist yet (until then the page shows a placeholder). */
export const shotFile = (name: string) => `/docs/shots/${name}.webp`
export const videoFile = (name: string) => `/docs/video/${name}.mp4`
export const videoCaptions = (name: string) => `/docs/video/${name}.vtt`
export const videoPoster = (name: string) => `/docs/video/${name}.webp`
export const mediaExists = (publicPath: string) => existsSync(join(PUBLIC, publicPath))
