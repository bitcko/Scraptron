import { useState } from 'react'
import { ArrowLeftRight, Check, CheckCircle2, Copy, ChevronRight, Circle, Eye, FilePen, FileText, Globe, ListChecks, Loader2, MessageCircleQuestion, Search, Send, SquareTerminal, Users, Wrench } from 'lucide-react'
import { Markdown } from '@/ui/markdown'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button, Input } from '@/ui/atoms'

type ToolDetail = { name?: string; input?: Record<string, string>; picture?: string }

const ICONS: Record<string, typeof Wrench> = {
  Bash: SquareTerminal,
  Read: FileText,
  Edit: FilePen,
  MultiEdit: FilePen,
  Write: FilePen,
  NotebookEdit: FilePen,
  Grep: Search,
  Glob: Search,
  WebFetch: Globe,
  WebSearch: Globe,
  Task: Users,
  Agent: Users,
}

/** One step the agent took (a command, a file it read or changed…); click to see the details. */
export function ToolStep({ text, data, pictureUrl }: { text: string; data: unknown; pictureUrl?: (id: string) => string }) {
  const d = (data ?? {}) as ToolDetail
  const [open, setOpen] = useState(false)
  const Icon = ICONS[d.name ?? ''] ?? Wrench
  const input = d.input ?? {}
  const has = Object.keys(input).length > 0
  if (typeof d.picture === 'string' && pictureUrl) return <PictureStep text={text} url={pictureUrl(d.picture)} />
  return (
    <div className="self-stretch">
      <button
        type="button"
        disabled={!has}
        aria-expanded={has ? open : undefined}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left text-[12px] text-muted hover:text-fg disabled:cursor-default disabled:hover:text-muted"
      >
        <Icon size={13} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate font-mono">{text}</span>
        {has && <ChevronRight size={13} className={cn('shrink-0 transition-transform', open && 'rotate-90')} />}
      </button>
      {open && has && (
        <div className="mt-1 ml-5 flex flex-col gap-1.5 rounded-lg border border-line bg-surface-2 p-2 text-[12px]">
          {input.description && <p className="text-muted">{input.description}</p>}
          {input.command && <pre className="overflow-x-auto font-mono whitespace-pre-wrap">$ {input.command}</pre>}
          {(input.file_path || input.path) && <p className="font-mono break-all">{input.file_path || input.path}</p>}
          {(input.pattern || input.query || input.url) && <p className="font-mono break-all">{input.pattern || input.query || input.url}</p>}
          {input.old_string !== undefined && (
            <pre className="overflow-x-auto font-mono whitespace-pre-wrap">
              {input.old_string.split('\n').map((l, i) => <span key={`o${i}`} className="block bg-danger/10 text-danger">- {l}</span>)}
              {(input.new_string ?? '').split('\n').map((l, i) => <span key={`n${i}`} className="block bg-ok/10 text-ok">+ {l}</span>)}
            </pre>
          )}
          {input.content !== undefined && input.old_string === undefined && <pre className="max-h-48 overflow-auto font-mono whitespace-pre-wrap">{input.content}</pre>}
          {input.prompt && <p className="whitespace-pre-wrap">{input.prompt}</p>}
        </div>
      )}
    </div>
  )
}

/** A page or a phone the agent looked at, as it saw it; click for the full size. */
function PictureStep({ text, url }: { text: string; url: string }) {
  const t = useTranslations('Chat')
  const [gone, setGone] = useState(false)
  return (
    <figure className="self-start px-1 py-0.5">
      <figcaption className="flex items-center gap-2 text-[12px] text-muted"><Eye size={13} aria-hidden className="shrink-0 text-accent" /> {text}{gone && ` (${t('pictureGone')})`}</figcaption>
      {!gone && (
        <a href={url} target="_blank" rel="noopener noreferrer" title={t('openPicture')} className="mt-1 ml-5 block w-fit overflow-hidden rounded-lg border border-line">
          <img src={url} alt={text} loading="lazy" onError={() => setGone(true)} className="max-h-64 max-w-full object-contain" />
        </a>
      )}
    </figure>
  )
}

type Todo = { content?: string; activeForm?: string; status?: string }

/** The agent's to-do list (Claude's TodoWrite, Codex's plan). The latest one is shown in full. */
export function TodosCard({ data, latest }: { data: unknown; latest: boolean }) {
  const t = useTranslations('Chat')
  const items = (Array.isArray(data) ? data : []) as Todo[]
  const done = items.filter((x) => x.status === 'completed').length
  if (!latest) return <p className="self-start px-1 text-[12px] text-muted"><ListChecks size={13} className="mr-1 inline text-accent" />{t('todosUpdated', { done, n: items.length })}</p>
  return (
    <div className="max-w-[92%] self-start rounded-xl border border-line bg-surface p-3">
      <p className="mb-2 flex items-center gap-2 text-[12.5px] font-semibold">
        <ListChecks size={14} className="text-accent" /> {t('todos')}
        <span className="ml-auto font-normal text-muted">{t('todosProgress', { done, n: items.length })}</span>
      </p>
      <ul className="flex flex-col gap-1 text-[13px]">
        {items.map((x, i) => (
          <li key={i} className="flex items-start gap-2">
            {x.status === 'completed' ? (
              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" />
            ) : x.status === 'in_progress' ? (
              <Loader2 size={15} className="mt-0.5 shrink-0 animate-spin text-accent motion-reduce:animate-none" />
            ) : (
              <Circle size={15} className="mt-0.5 shrink-0 text-muted" />
            )}
            <span className={cn(x.status === 'completed' && 'text-muted line-through', x.status === 'in_progress' && 'font-medium')}>
              {x.status === 'in_progress' ? x.activeForm || x.content : x.content}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

type Question = { question?: string; header?: string; multiSelect?: boolean; options?: { label?: string; description?: string }[] }

/** Copies an agent's answer (its Markdown as written) to the clipboard. */
export function CopyButton({ text }: { text: string }) {
  const t = useTranslations('Chat')
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={copied ? t('copiedAnswer') : t('copyAnswer')}
      title={copied ? t('copiedAnswer') : t('copyAnswer')}
      className="mt-0.5 inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] text-muted opacity-70 transition-opacity group-hover:opacity-100 hover:bg-surface-2 hover:text-fg focus-visible:opacity-100"
      onClick={async () => {
        try {
          await navigator.clipboard?.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1400)
        } catch {
          // The browser refused (no permission, not a secure page): nothing to show.
        }
      }}
    >
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      {copied && <span>{t('copiedAnswer')}</span>}
    </button>
  )
}

/** An agent asks you to choose (ask_user): one option (radio), several (checkboxes), or your own words, then send. */
export function QuestionCard({ data, onAnswer, disabled, answered = false }: { data: unknown; onAnswer?: (reply: string) => void; disabled: boolean; answered?: boolean }) {
  const t = useTranslations('Chat')
  const qs = (Array.isArray(data) ? data : []) as Question[]
  const [picked, setPicked] = useState<Record<number, string[]>>({})
  const [other, setOther] = useState<Record<number, string>>({})
  const [justSent, setSent] = useState(false)
  // Answered in an earlier visit (a later message of yours exists) counts as sent too.
  const sent = justSent || answered
  const answerOf = (i: number) => [...(picked[i] ?? []), ...(other[i]?.trim() ? [other[i]!.trim()] : [])]
  const ready = qs.every((_, i) => answerOf(i).length > 0)
  const toggle = (i: number, label: string, multi: boolean) =>
    setPicked((p) => {
      const cur = p[i] ?? []
      return { ...p, [i]: multi ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : [label] }
    })
  return (
    <div className="max-w-[92%] self-start rounded-xl border border-accent/40 bg-accent-soft/40 p-3">
      <p className="mb-2 flex items-center gap-2 text-[12.5px] font-semibold text-accent"><MessageCircleQuestion size={15} /> {t('question')}</p>
      <div className="flex flex-col gap-3">
        {qs.map((q, i) => (
          <fieldset key={i} disabled={sent || disabled || !onAnswer}>
            <legend className="mb-1.5 text-[13.5px] font-medium">
              {q.header && <span className="mr-1.5 rounded bg-surface px-1.5 py-0.5 text-[11px] text-muted">{q.header}</span>}
              {q.question}
            </legend>
            <div className="flex flex-col gap-1">
              {(q.options ?? []).map((o, j) => (
                <label key={j} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] has-[:checked]:border-accent">
                  <input
                    type={q.multiSelect ? 'checkbox' : 'radio'}
                    name={`q${i}`}
                    className="mt-0.5 h-4 w-4 shrink-0"
                    checked={(picked[i] ?? []).includes(o.label ?? '')}
                    onChange={() => {
                      toggle(i, o.label ?? '', !!q.multiSelect)
                      if (!q.multiSelect) setOther({ ...other, [i]: '' })
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block font-medium">{o.label}</span>
                    {o.description && <span className="block text-[12px] text-muted">{o.description}</span>}
                  </span>
                </label>
              ))}
              <Input aria-label={t('otherAnswer')} placeholder={t('otherAnswer')} value={other[i] ?? ''} onChange={(e) => {
                  setOther({ ...other, [i]: e.target.value })
                  if (!q.multiSelect && e.target.value.trim()) setPicked({ ...picked, [i]: [] })
                }} className="h-8 text-[13px]" />
            </div>
          </fieldset>
        ))}
      </div>
      {onAnswer && !sent && (
        <Button
          size="sm"
          variant="primary"
          className="mt-3"
          disabled={!ready || disabled}
          onClick={() => {
            onAnswer(qs.map((q, i) => `${q.question}\n→ ${answerOf(i).join(', ')}`).join('\n\n'))
            setSent(true)
          }}
        >
          <Send size={13} /> {t('sendAnswers')}
        </Button>
      )}
      {sent && <p className="mt-2 text-[12px] text-muted">{t('answered')}</p>}
    </div>
  )
}

type AgentMsg = { from?: string; to?: string; direction?: 'in' | 'out'; reply?: boolean }

/** A message between agents (sent through Scraptron, Claude Code or Codex alike). */
export function AgentMessageCard({ text, data }: { text: string; data: unknown }) {
  const t = useTranslations('Chat')
  const d = (data ?? {}) as AgentMsg
  const out = d.direction === 'out'
  const title = out ? t('toTeammate', { name: d.to ?? '?' }) : d.reply ? t('replyFrom', { name: d.from ?? '?' }) : t('fromTeammate', { name: d.from ?? '?' })
  return (
    <div className={cn('max-w-[90%] rounded-xl border px-3 py-2', out ? 'self-end border-teal-500/40 bg-teal-500/8' : 'self-start border-teal-500/40 bg-surface')}>
      <p className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-teal-700 dark:text-teal-300">
        <ArrowLeftRight size={13} /> {title}
      </p>
      <div className="text-[13.5px]"><Markdown text={text} /></div>
    </div>
  )
}
