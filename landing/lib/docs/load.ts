import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Block, type Doc, type Inline, parseDoc } from './markdown'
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

/** A part of a page under one heading (the part before the first heading has no `id`), as plain text. */
export interface SearchSection {
  id: string
  heading: string
  text: string
}

/** What the search box looks through: each page's title, section, summary, headings and words. */
export interface SearchEntry {
  href: string
  title: string
  section: string
  summary: string
  headings: string[]
  parts: SearchSection[]
}

/** The words of some inline Markdown, without its marks. */
const plain = (xs: readonly Inline[]): string =>
  xs.map((x) => (x.k === 'text' || x.k === 'code' ? x.text : plain(x.children))).join('')

/** A block's words, as a reader sees them (media by their caption). */
function blockText(b: Block): string {
  switch (b.k) {
    case 'h': return b.text
    case 'p': case 'note': return plain(b.inline)
    case 'list': return b.items.map(plain).join(' ')
    case 'code': return b.body
    case 'table': return [...b.head, ...b.rows.flat()].map(plain).join(' ')
    case 'shot': return b.alt
    case 'video': return b.title
  }
}

export function searchIndex(): SearchEntry[] {
  return DOC_SLUGS.map((slug) => {
    const d = loadDoc(slug)!
    const parts: SearchSection[] = [{ id: '', heading: '', text: '' }]
    for (const b of d.blocks) {
      if (b.k === 'h') parts.push({ id: b.id, heading: b.text, text: '' })
      else parts[parts.length - 1]!.text += `${blockText(b)} `
    }
    return {
      href: docHref(slug),
      title: d.title,
      section: sectionOf(slug)?.title ?? '',
      summary: d.summary,
      headings: d.blocks.flatMap((b) => (b.k === 'h' ? [b.text] : [])),
      parts: parts.map((x) => ({ ...x, text: x.text.replace(/\s+/g, ' ').trim() })).filter((x) => x.id || x.text),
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
