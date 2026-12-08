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

/**
 * A WebP picture's width and height, read from its header, so the page can hold its space before it loads (no
 * layout shift). Covers the three WebP kinds (lossy VP8, lossless VP8L, extended VP8X); anything else, or a file
 * that isn't there, is `undefined`.
 */
export function webpSize(publicPath: string): { width: number; height: number } | undefined {
  let b: Buffer
  try {
    b = readFileSync(join(PUBLIC, publicPath))
  } catch {
    return undefined
  }
  if (b.length < 30 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return undefined
  const kind = b.toString('ascii', 12, 16)
  if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
  if (kind === 'VP8L') {
    const bits = b.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 }
  return undefined
}
