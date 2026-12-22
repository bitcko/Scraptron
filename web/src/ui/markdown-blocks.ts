// Markdown as data, without React: the reader (`markdown.tsx`) and the editor (`rich-text/`) build on the same parser.

export interface MdItem {
  text: string
  /** Ticked or not for a checklist item; null for a plain one. */
  task: null | boolean
  /** 0 for the list itself, 1 for a list inside it, and so on. */
  depth: number
  ordered: boolean
}

export type MdBlock =
  | { k: 'code'; lang: string; body: string }
  | { k: 'h'; level: number; text: string }
  | { k: 'list'; ordered: boolean; items: MdItem[] }
  | { k: 'quote'; text: string }
  | { k: 'table'; head: string[]; rows: string[][]; raw: string }
  | { k: 'hr' }
  | { k: 'p'; text: string }

const LIST = /^\s*([-*+]|\d+[.)])\s+(.*)$/
const TASK = /^\[( |x|X)\]\s+(.*)$/
const ROW = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

export function mdBlocks(text: string): MdBlock[] {
  const out: MdBlock[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  let para: string[] = []
  const flush = () => {
    if (para.join('').trim()) out.push({ k: 'p', text: para.join('\n') })
    para = []
  }
  while (i < lines.length) {
    const l = lines[i]!
    const fence = l.match(/^\s*```\s*([\w+.-]*)\s*$/)
    if (fence) {
      flush()
      const body: string[] = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) body.push(lines[i++]!)
      out.push({ k: 'code', lang: fence[1] ?? '', body: body.join('\n') })
      i++
      continue
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      flush()
      out.push({ k: 'h', level: h[1]!.length, text: h[2]! })
      i++
      continue
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(l)) {
      flush()
      out.push({ k: 'hr' })
      i++
      continue
    }
    if (l.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1]!)) {
      flush()
      const head = ROW(l)
      const from = i
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) rows.push(ROW(lines[i++]!))
      out.push({ k: 'table', head, rows, raw: lines.slice(from, i).join('\n') })
      continue
    }
    if (/^\s*>/.test(l)) {
      flush()
      const q: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i]!)) q.push(lines[i++]!.replace(/^\s*>\s?/, ''))
      out.push({ k: 'quote', text: q.join('\n') })
      continue
    }
    const li = l.match(LIST)
    if (li) {
      flush()
      const ordered = /\d/.test(li[1]!)
      const items: MdItem[] = []
      // How far each open level is indented; a list inside a list is a deeper item of the same block.
      const levels: number[] = []
      while (i < lines.length) {
        const m = lines[i]!.match(LIST)
        if (m) {
          const indent = lines[i]!.search(/\S/)
          while (levels.length && indent < levels.at(-1)!) levels.pop()
          if (!levels.length || indent > levels.at(-1)! + 1) levels.push(indent)
          const t = m[2]!.match(TASK)
          const at = { depth: levels.length - 1, ordered: /\d/.test(m[1]!) }
          items.push(t ? { text: t[2]!, task: t[1] !== ' ', ...at } : { text: m[2]!, task: null, ...at })
          i++
        } else if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length) {
          items[items.length - 1]!.text += ' ' + lines[i++]!.trim()
        } else break
      }
      out.push({ k: 'list', ordered, items })
      continue
    }
    if (!l.trim()) flush()
    else para.push(l)
    i++
  }
  flush()
  return out
}

export type MdInline =
  | { k: 'text'; text: string }
  | { k: 'strong' | 'em'; children: MdInline[] }
  | { k: 'code'; text: string }
  | { k: 'link' | 'image'; text: string; href: string; raw: string }

const INLINE = /(!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\n]+\*(?![\w*])|(?<![\w_])_[^_\n]+_(?![\w_]))/g

/** Images, links, code, bold and italic (also one in the other), left to right. */
export function mdInline(s: string): MdInline[] {
  return s.split(INLINE).filter(Boolean).map((tok): MdInline => {
    let m = tok.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/)
    if (m) return { k: 'image', text: m[1]!, href: m[2]!, raw: tok }
    m = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)
    if (m) return { k: 'link', text: m[1]!, href: m[2]!, raw: tok }
    if (/^`[^`\n]+`$/.test(tok)) return { k: 'code', text: tok.slice(1, -1) }
    if (/^\*\*[^*\n]+\*\*$/.test(tok)) return { k: 'strong', children: mdInline(tok.slice(2, -2)) }
    if (/^\*[^*\n]+\*$/.test(tok) || /^_[^_\n]+_$/.test(tok)) return { k: 'em', children: mdInline(tok.slice(1, -1)) }
    return { k: 'text', text: tok }
  })
}
