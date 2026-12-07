import { Fragment, useState, type ReactNode } from 'react'
import { Check, Copy, ImageIcon, Send } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'

/**
 * Safe markdown for agent replies, built as React nodes (never HTML strings): headings, lists,
 * checklists (tick and send back with `onAnswer`), quotes, tables, code blocks with copy, links,
 * images (data: inline; web images only after a click, so nothing loads from other sites unasked).
 */
export function Markdown({ text, onAnswer }: { text: string; onAnswer?: (reply: string) => void }) {
  return <>{blocks(text).map((b, i) => <Block key={i} b={b} onAnswer={onAnswer} />)}</>
}

type B =
  | { k: 'code'; lang: string; body: string }
  | { k: 'h'; level: number; text: string }
  | { k: 'list'; ordered: boolean; items: { text: string; task: null | boolean }[] }
  | { k: 'quote'; text: string }
  | { k: 'table'; head: string[]; rows: string[][] }
  | { k: 'hr' }
  | { k: 'p'; text: string }

const LIST = /^\s*([-*+]|\d+[.)])\s+(.*)$/
const TASK = /^\[( |x|X)\]\s+(.*)$/
const ROW = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

function blocks(text: string): B[] {
  const out: B[] = []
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
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) rows.push(ROW(lines[i++]!))
      out.push({ k: 'table', head, rows })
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
      const items: { text: string; task: null | boolean }[] = []
      while (i < lines.length) {
        const m = lines[i]!.match(LIST)
        if (m) {
          const t = m[2]!.match(TASK)
          items.push(t ? { text: t[2]!, task: t[1] !== ' ' } : { text: m[2]!, task: null })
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

function Block({ b, onAnswer }: { b: B; onAnswer?: (reply: string) => void }) {
  switch (b.k) {
    case 'code':
      return <CodeBlock lang={b.lang} body={b.body} />
    case 'h':
      return <p className={cn('mt-2.5 mb-1 font-semibold first:mt-0', b.level <= 2 ? 'text-[15px]' : 'text-[14px]')}>{inline(b.text)}</p>
    case 'hr':
      return <hr className="my-2 border-line" />
    case 'quote':
      return <blockquote className="my-1.5 border-l-2 border-accent/50 pl-3 text-muted">{inline(b.text)}</blockquote>
    case 'table':
      return (
        <div className="my-1.5 overflow-x-auto rounded-lg border border-line">
          <table className="w-full border-collapse text-[12.5px]">
            <thead className="bg-surface-2">
              <tr>{b.head.map((c, i) => <th key={i} className="border-b border-line px-2.5 py-1.5 text-left font-semibold">{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i} className="border-b border-line last:border-0">{r.map((c, j) => <td key={j} className="px-2.5 py-1.5 align-top">{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'list':
      return b.items.some((x) => x.task !== null) ? <Checklist items={b.items} onAnswer={onAnswer} /> : (
        <ListTag ordered={b.ordered}>{b.items.map((x, i) => <li key={i} className="my-0.5">{inline(x.text)}</li>)}</ListTag>
      )
    default:
      return <p className="my-1 whitespace-pre-wrap first:mt-0 last:mb-0">{inline(b.text)}</p>
  }
}

function ListTag({ ordered, children }: { ordered: boolean; children: ReactNode }) {
  return ordered ? <ol className="my-1 list-decimal pl-5">{children}</ol> : <ul className="my-1 list-disc pl-5">{children}</ul>
}

/** A checklist the person can tick and send back as their answer. */
function Checklist({ items, onAnswer }: { items: { text: string; task: null | boolean }[]; onAnswer?: (reply: string) => void }) {
  const t = useTranslations('Markdown')
  const [checked, setChecked] = useState(() => items.map((x) => !!x.task))
  const [sent, setSent] = useState(false)
  const changed = checked.some((c, i) => c !== !!items[i]!.task)
  return (
    <div className="my-1.5">
      <ul className="flex flex-col gap-1">
        {items.map((x, i) => (
          <li key={i}>
            <label className={cn('flex items-start gap-2', onAnswer && !sent ? 'cursor-pointer' : '')}>
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0"
                checked={checked[i]}
                disabled={!onAnswer || sent}
                onChange={(e) => setChecked(checked.map((c, j) => (j === i ? e.target.checked : c)))}
              />
              <span className={cn(checked[i] && !onAnswer && 'text-muted line-through')}>{inline(x.text)}</span>
            </label>
          </li>
        ))}
      </ul>
      {onAnswer && changed && !sent && (
        <button
          type="button"
          onClick={() => {
            const picked = items.filter((_, i) => checked[i]).map((x) => `- [x] ${x.text}`)
            const left = items.filter((_, i) => !checked[i]).map((x) => `- [ ] ${x.text}`)
            onAnswer(['My answer:', ...picked, ...left].join('\n'))
            setSent(true)
          }}
          className="mt-2 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-fg hover:brightness-110"
        >
          <Send size={13} /> {t('sendChoices')}
        </button>
      )}
    </div>
  )
}

function CodeBlock({ lang, body }: { lang: string; body: string }) {
  const t = useTranslations('Markdown')
  const [copied, setCopied] = useState(false)
  return (
    <div className="group my-1.5 overflow-hidden rounded-lg border border-line bg-surface-2">
      <div className="flex items-center justify-between border-b border-line px-2.5 py-1 text-[11px] text-muted">
        <span className="font-mono">{lang || 'text'}</span>
        <button
          type="button"
          aria-label={t('copyCode')}
          className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface hover:text-fg"
          onClick={async () => {
            await navigator.clipboard?.writeText(body)
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? t('copied') : t('copy')}
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[12px] leading-relaxed">{body}</pre>
    </div>
  )
}

/** An image: data: URLs show at once; web images ask first (loading them tells that site you looked). */
function Img({ src, alt }: { src: string; alt: string }) {
  const t = useTranslations('Markdown')
  const [show, setShow] = useState(src.startsWith('data:image/'))
  if (!/^(data:image\/(png|jpe?g|gif|webp|svg\+xml);|https:\/\/)/.test(src)) return <span className="text-muted">[{alt || t('image')}]</span>
  if (!show) {
    let host = ''
    try {
      host = new URL(src).host
    } catch {
      host = t('theWeb')
    }
    return (
      <button type="button" onClick={() => setShow(true)} className="my-1 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[12px] text-muted hover:text-fg">
        <ImageIcon size={14} /> {alt ? t('showImageNamed', { alt, host }) : t('showImage', { host })}
      </button>
    )
  }
  return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" className="my-1.5 max-h-80 max-w-full rounded-lg border border-line" />
}

function inline(s: string): ReactNode[] {
  // images, links, code, bold, italic: tokenised left to right
  const re = /(!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|`[^`\n]+`|\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\n]+\*(?![\w*])|(?<![\w_])_[^_\n]+_(?![\w_]))/g
  return s.split(re).map((tok, i) => {
    if (!tok) return null
    let m = tok.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/)
    if (m) return <Img key={i} alt={m[1]!} src={m[2]!} />
    m = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)
    if (m) {
      const href = m[2]!
      return /^https?:\/\//.test(href) ? (
        <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">{m[1]}</a>
      ) : (
        <span key={i} className="text-accent">{m[1]}</span>
      )
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) return <code key={i} className="rounded bg-surface-2 px-1 font-mono text-[12px]">{tok.slice(1, -1)}</code>
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) return <strong key={i}>{tok.slice(2, -2)}</strong>
    if ((tok.startsWith('*') && tok.endsWith('*')) || (tok.startsWith('_') && tok.endsWith('_'))) return <em key={i}>{tok.slice(1, -1)}</em>
    return <Fragment key={i}>{tok}</Fragment>
  })
}
