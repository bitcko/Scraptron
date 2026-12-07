/**
 * The docs' Markdown, a small subset parsed into blocks that the page renders as React nodes (never HTML
 * strings): headings, paragraphs, lists, code, tables, notes, and two lines of our own for media:
 *
 *   ::shot board | The board with a card in each column      a screenshot (landing/public/docs/shots/board.webp)
 *   ::video sprint-flow | From issues to a merged pull request  a video (landing/public/docs/video/sprint-flow.mp4)
 *
 * Notes are quotes that start with **Note:**, **Tip:** or **Warning:**.
 */

export type Inline =
  | { k: 'text'; text: string }
  | { k: 'code'; text: string }
  | { k: 'strong'; children: Inline[] }
  | { k: 'em'; children: Inline[] }
  | { k: 'link'; href: string; children: Inline[] }

export type Block =
  | { k: 'h'; level: 2 | 3; text: string; id: string }
  | { k: 'p'; inline: Inline[] }
  | { k: 'list'; ordered: boolean; items: Inline[][] }
  | { k: 'code'; lang: string; body: string }
  | { k: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { k: 'note'; kind: 'note' | 'tip' | 'warning'; inline: Inline[] }
  | { k: 'shot'; name: string; alt: string }
  | { k: 'video'; name: string; title: string }

export interface Doc {
  /** The page's title, from its `# ` line. */
  title: string
  /** The first paragraph, as plain text: the page's summary in lists, search and its description. */
  summary: string
  blocks: Block[]
}

/** An anchor id from a heading: "What can go wrong" → "what-can-go-wrong". */
export const slugify = (s: string) => s.toLowerCase().replace(/`/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const LIST = /^(\s*)([-*]|\d+[.)])\s+(.*)$/
const MEDIA = /^::(shot|video)\s+([a-z0-9][a-z0-9-]*)\s*(?:\|\s*(.*))?$/
const NOTE = /^\*\*(Note|Tip|Warning):\*\*\s*/i
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

/** Parses one page. Throws on what it can't show, so a broken page fails its test rather than the reader. */
export function parseDoc(src: string): Doc {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  let title = ''
  const blocks: Block[] = []
  const ids = new Map<string, number>()
  let i = 0
  const uniqueId = (text: string) => {
    const base = slugify(text) || 'section'
    const n = ids.get(base) ?? 0
    ids.set(base, n + 1)
    return n ? `${base}-${n + 1}` : base
  }
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (!line.trim()) { i++; continue }
    const fence = line.match(/^```\s*([\w-]*)\s*$/)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) body.push(lines[i++] ?? '')
      if (i >= lines.length) throw new Error(`A code block that starts on line ${lines.indexOf(line) + 1} never ends.`)
      i++
      blocks.push({ k: 'code', lang: fence[1] ?? '', body: body.join('\n') })
      continue
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/)
    if (h) {
      const level = (h[1] ?? '').length
      const text = (h[2] ?? '').trim()
      if (level === 1) {
        if (title) throw new Error('A page has one title (one "# " line).')
        title = text
      } else {
        blocks.push({ k: 'h', level: level as 2 | 3, text, id: uniqueId(text) })
      }
      i++
      continue
    }
    const media = line.trim().match(MEDIA)
    if (media) {
      const name = media[2] ?? ''
      const text = (media[3] ?? '').trim()
      if (!text) throw new Error(`::${media[1]} ${name} needs a description after "|".`)
      blocks.push(media[1] === 'shot' ? { k: 'shot', name, alt: text } : { k: 'video', name, title: text })
      i++
      continue
    }
    if (line.startsWith('>')) {
      const body: string[] = []
      while (i < lines.length && (lines[i] ?? '').startsWith('>')) body.push((lines[i++] ?? '').replace(/^>\s?/, ''))
      const text = body.join(' ').trim()
      const kind = text.match(NOTE)?.[1]?.toLowerCase() as 'note' | 'tip' | 'warning' | undefined
      blocks.push({ k: 'note', kind: kind ?? 'note', inline: inline(text.replace(NOTE, '')) })
      continue
    }
    if (line.trim().startsWith('|') && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-')) {
      const head = cells(line).map(inline)
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) rows.push(cells(lines[i++] ?? '').map(inline))
      blocks.push({ k: 'table', head, rows })
      continue
    }
    const first = line.match(LIST)
    if (first) {
      const ordered = /\d/.test(first[2] ?? '')
      const items: string[] = []
      while (i < lines.length) {
        const l = lines[i] ?? ''
        const m = l.match(LIST)
        if (m && (m[1] ?? '').length === 0) { items.push(m[3] ?? ''); i++; continue }
        // A wrapped line of the item above (indented, not empty).
        if (l.trim() && /^\s+/.test(l) && items.length) { items[items.length - 1] += ` ${l.trim()}`; i++; continue }
        break
      }
      blocks.push({ k: 'list', ordered, items: items.map(inline) })
      continue
    }
    const para: string[] = []
    while (i < lines.length) {
      const l = lines[i] ?? ''
      if (!l.trim() || /^(#{1,3}\s|```|>|::)/.test(l) || LIST.test(l) || (l.trim().startsWith('|') && para.length === 0)) break
      para.push(l.trim())
      i++
    }
    blocks.push({ k: 'p', inline: inline(para.join(' ')) })
  }
  if (!title) throw new Error('A page needs a title: a first line that starts with "# ".')
  const firstPara = blocks.find((b): b is Extract<Block, { k: 'p' }> => b.k === 'p')
  return { title, summary: firstPara ? plain(firstPara.inline) : '', blocks }
}

/** `code`, **strong**, *em* and [links](/docs/x). Anything else stays text. */
export function inline(s: string): Inline[] {
  const out: Inline[] = []
  let rest = s
  const re = /`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\(([^)\s]+)\)/
  while (rest) {
    const m = rest.match(re)
    if (!m || m.index === undefined) { out.push({ k: 'text', text: rest }); break }
    if (m.index > 0) out.push({ k: 'text', text: rest.slice(0, m.index) })
    if (m[1] !== undefined) out.push({ k: 'code', text: m[1] })
    else if (m[2] !== undefined) out.push({ k: 'strong', children: inline(m[2]) })
    else if (m[3] !== undefined) out.push({ k: 'em', children: inline(m[3]) })
    else out.push({ k: 'link', href: safeHref(m[5] ?? ''), children: inline(m[4] ?? '') })
    rest = rest.slice(m.index + m[0].length)
  }
  return out
}

/** Links go to pages of this site, anchors, or https addresses; anything else (javascript:, data:) goes nowhere. */
export function safeHref(href: string): string {
  if (href.startsWith('/') && !href.startsWith('//')) return href
  if (href.startsWith('#') || href.startsWith('https://') || href.startsWith('mailto:')) return href
  return '#'
}

/** The text of inline nodes, without marks. */
export function plain(nodes: Inline[]): string {
  return nodes.map((n) => (n.k === 'text' || n.k === 'code' ? n.text : plain(n.children))).join('')
}
