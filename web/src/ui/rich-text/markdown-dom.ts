// Markdown ⇄ the editor's own DOM. Text is stored as markdown (agents read it as it is), edited as formatted text.
// The DOM is built node by node, never from an HTML string, so nothing in the text can become markup of its own.
import { mdBlocks, mdInline, type MdInline, type MdItem } from '../markdown-blocks'

const el = (tag: string, children: (Node | string)[] = []) => {
  const e = document.createElement(tag)
  e.append(...children)
  return e
}

function inlineNodes(toks: MdInline[]): Node[] {
  return toks.flatMap((t): Node[] => {
    switch (t.k) {
      case 'strong':
        return [el('strong', inlineNodes(t.children))]
      case 'em':
        return [el('em', inlineNodes(t.children))]
      case 'code':
        return [el('code', [t.text])]
      case 'link': {
        if (!/^https?:\/\//.test(t.href)) return [document.createTextNode(t.raw)]
        const a = el('a', [t.text])
        a.setAttribute('href', t.href)
        return [a]
      }
      // Kept as written, so nothing is loaded and nothing is lost.
      case 'image':
        return [document.createTextNode(t.raw)]
      default:
        return t.text.split('\n').flatMap((line, i) => [...(i ? [el('br')] : []), ...(line ? [document.createTextNode(line)] : [])])
    }
  })
}

const filled = (tag: string, text: string) => el(tag, text ? inlineNodes(mdInline(text)) : [el('br')])

/** Items with a depth → nested lists. */
function listNode(items: readonly MdItem[]): HTMLElement {
  const root = el(items[0]!.ordered ? 'ol' : 'ul')
  const open = [root]
  for (const it of items) {
    while (open.length - 1 > it.depth) open.pop()
    while (open.length - 1 < it.depth) {
      const inner = el(it.ordered ? 'ol' : 'ul')
      const holder = open.at(-1)!.lastElementChild ?? open.at(-1)!
      holder.append(inner)
      open.push(inner)
    }
    const li = filled('li', it.text)
    if (it.task !== null) li.dataset.task = String(it.task)
    open.at(-1)!.append(li)
  }
  return root
}

/** The editor's content for a markdown text. Tables, rules and images stay as their markdown. */
export function markdownToDom(text: string): DocumentFragment {
  const out = document.createDocumentFragment()
  for (const b of mdBlocks(text)) {
    switch (b.k) {
      case 'h':
        out.append(filled(`h${b.level}`, b.text))
        break
      case 'code': {
        const pre = el('pre', [b.body || el('br')])
        if (b.lang) pre.dataset.lang = b.lang
        out.append(pre)
        break
      }
      case 'list':
        out.append(listNode(b.items))
        break
      case 'quote':
        out.append(filled('blockquote', b.text))
        break
      case 'table':
        out.append(el('p', b.raw.split('\n').flatMap((l, i) => (i ? [el('br'), l] : [l]))))
        break
      case 'hr':
        out.append(el('p', ['---']))
        break
      default:
        out.append(filled('p', b.text))
    }
  }
  return out
}

/** Puts a mark around each line's words, leaving the spaces outside (`**` next to a space is not bold). */
const mark = (sign: string, s: string) => s.split('\n').map((l) => l.replace(/^(\s*)(.*?)(\s*)$/, (_, a: string, w: string, z: string) => (w ? `${a}${sign}${w}${sign}${z}` : a + z))).join('\n')

function inlineText(node: Node, on: { b?: boolean; i?: boolean } = {}): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '')
  if (!(node instanceof HTMLElement)) return ''
  const inside = (o = on) => [...node.childNodes].map((c) => inlineText(c, o)).join('')
  switch (node.tagName) {
    case 'BR':
      return '\n'
    case 'B':
    case 'STRONG':
      return on.b ? inside() : mark('**', inside({ ...on, b: true }))
    case 'I':
    case 'EM':
      return on.i ? inside() : mark('_', inside({ ...on, i: true }))
    case 'CODE':
      return node.textContent ? `\`${node.textContent}\`` : ''
    case 'A': {
      const href = node.getAttribute('href') ?? ''
      const words = (node.textContent ?? '').trim()
      return words && /^https?:\/\//.test(href) ? `[${words.replace(/[[\]]/g, '')}](${href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')})` : inside()
    }
    default:
      return inside()
  }
}

/** The end of a line that only holds the caret (`<br>` last in a block) is not a line of its own. */
const lineText = (nodes: Node[]) =>
  nodes.map((n) => inlineText(n)).join('').replace(/\*{4}/g, '').replace(/\n$/, '')

const BLOCK = /^(P|DIV|H[1-6]|UL|OL|PRE|BLOCKQUOTE)$/
const isBlock = (n: Node): n is HTMLElement => n instanceof HTMLElement && BLOCK.test(n.tagName)

function listLines(list: HTMLElement, depth: string): string[] {
  const out: string[] = []
  let n = 0
  let step = '  '
  for (const c of list.children) {
    // Browsers may put an inner list beside the items rather than inside one.
    if (c.tagName === 'UL' || c.tagName === 'OL') {
      out.push(...listLines(c as HTMLElement, depth + step))
      continue
    }
    const sign = list.tagName === 'OL' ? `${++n}. ` : '- '
    step = ' '.repeat(sign.length)
    const task = (c as HTMLElement).dataset.task
    const inner = [...c.childNodes].filter((x) => x instanceof HTMLElement && /^(UL|OL)$/.test(x.tagName)) as HTMLElement[]
    const own = [...c.childNodes].filter((x) => !inner.includes(x as HTMLElement))
    const text = lineText(own.flatMap((x) => (isBlock(x) ? [...x.childNodes] : [x]))).trim()
    if (text) out.push(`${depth}${sign}${task === undefined ? '' : `[${task === 'true' ? 'x' : ' '}] `}${text.replace(/\n+/g, `\n${depth}${step}`)}`)
    for (const l of inner) out.push(...listLines(l, depth + step))
  }
  return out
}

function blockTexts(root: Node): string[] {
  const out: string[] = []
  let line: Node[] = []
  const flush = () => {
    const t = lineText(line)
    if (t.trim()) out.push(t)
    line = []
  }
  for (const c of root.childNodes) {
    if (!isBlock(c)) {
      line.push(c)
      continue
    }
    flush()
    const tag = c.tagName
    if (tag === 'UL' || tag === 'OL') {
      const lines = listLines(c, '')
      if (lines.length) out.push(lines.join('\n'))
    } else if (tag === 'PRE') {
      const body = inlineTextOfCode(c).replace(/\n$/, '')
      if (body.trim()) out.push(`\`\`\`${c.dataset.lang ?? ''}\n${body}\n\`\`\``)
    } else if (tag === 'BLOCKQUOTE') {
      const t = blockTexts(c).join('\n\n')
      if (t) out.push(t.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n'))
    } else if (/^H/.test(tag)) {
      const t = lineText([...c.childNodes]).replace(/\n+/g, ' ').trim()
      if (t) out.push(`${'#'.repeat(Math.min(4, Number(tag[1])))} ${t}`)
    } else {
      out.push(...blockTexts(c))
    }
  }
  flush()
  return out
}

/** Code as typed: its text and line breaks, no marks. */
function inlineTextOfCode(n: Node): string {
  if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? '').replace(/\u00a0/g, ' ')
  if (n instanceof HTMLElement && n.tagName === 'BR') return '\n'
  return [...n.childNodes].map(inlineTextOfCode).join('')
}

/** The markdown of what the editor holds. */
export const domToMarkdown = (root: Node): string => blockTexts(root).join('\n\n').trim()
