import { Fragment, useState, type ReactNode } from 'react'
import { Check, Copy, ImageIcon, Send } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { mdBlocks, mdInline, type MdBlock, type MdInline, type MdItem } from './markdown-blocks'

/**
 * Safe markdown for agent replies, built as React nodes (never HTML strings): headings, lists,
 * checklists (tick and send back with `onAnswer`), quotes, tables, code blocks with copy, links,
 * images (data: inline; web images only after a click, so nothing loads from other sites unasked).
 */
export function Markdown({ text, onAnswer }: { text: string; onAnswer?: (reply: string) => void }) {
  return <>{mdBlocks(text).map((b, i) => <Block key={i} b={b} onAnswer={onAnswer} />)}</>
}

function Block({ b, onAnswer }: { b: MdBlock; onAnswer?: (reply: string) => void }) {
  switch (b.k) {
    case 'code':
      return <CodeBlock lang={b.lang} body={b.body} />
    case 'h':
      return <p className={cn('mt-2.5 mb-1 font-semibold first:mt-0', b.level <= 2 ? 'text-[15px]' : 'text-[14px]')}>{inline(b.text)}</p>
    case 'hr':
      return <hr className="my-2 border-line" />
    case 'quote':
      return <blockquote className="my-1.5 border-l-2 border-accent/50 pl-3 whitespace-pre-wrap text-muted">{inline(b.text)}</blockquote>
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
        <ListTag ordered={b.ordered}>{b.items.map((x, i) => <li key={i} className="my-0.5" style={indent(x)}>{inline(x.text)}</li>)}</ListTag>
      )
    default:
      return <p className="my-1 whitespace-pre-wrap first:mt-0 last:mb-0">{inline(b.text)}</p>
  }
}

function ListTag({ ordered, children }: { ordered: boolean; children: ReactNode }) {
  return ordered ? <ol className="my-1 list-decimal pl-5">{children}</ol> : <ul className="my-1 list-disc pl-5">{children}</ul>
}

/** A checklist the person can tick and send back as their answer. */
function Checklist({ items, onAnswer }: { items: MdItem[]; onAnswer?: (reply: string) => void }) {
  const t = useTranslations('Markdown')
  const [checked, setChecked] = useState(() => items.map((x) => !!x.task))
  const [sent, setSent] = useState(false)
  const changed = checked.some((c, i) => c !== !!items[i]!.task)
  return (
    <div className="my-1.5">
      <ul className="flex flex-col gap-1">
        {items.map((x, i) => (
          <li key={i} style={indent(x)}>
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

/** An item of a list inside a list sits further in. */
const indent = (x: MdItem) => (x.depth ? { marginLeft: `${x.depth * 1.25}rem` } : undefined)

const inline = (s: string): ReactNode[] => nodes(mdInline(s))

function nodes(toks: MdInline[]): ReactNode[] {
  return toks.map((tok, i) => {
    switch (tok.k) {
      case 'image':
        return <Img key={i} alt={tok.text} src={tok.href} />
      case 'link':
        return /^https?:\/\//.test(tok.href) ? (
          <a key={i} href={tok.href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">{tok.text}</a>
        ) : (
          <span key={i} className="text-accent">{tok.text}</span>
        )
      case 'code':
        return <code key={i} className="rounded bg-surface-2 px-1 font-mono text-[12px]">{tok.text}</code>
      case 'strong':
        return <strong key={i}>{nodes(tok.children)}</strong>
      case 'em':
        return <em key={i}>{nodes(tok.children)}</em>
      default:
        return <Fragment key={i}>{tok.text}</Fragment>
    }
  })
}
