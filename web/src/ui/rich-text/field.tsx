import { Pencil } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button } from '../atoms'
import { Markdown } from '../markdown'
import { RichTextEditor } from './editor'

/** Taller than this, a text is cut with "Show more". */
const TALL = 360

/** Markdown to read. A long one is cut short, with a button to see all of it. */
export function RichTextView({ text, className }: { text: string; className?: string }) {
  const t = useTranslations('RichText')
  const body = useRef<HTMLDivElement>(null)
  const [tall, setTall] = useState(false)
  const [all, setAll] = useState(false)
  /* oxlint-disable react/set-state-in-effect -- measures the text once it is laid out */
  useLayoutEffect(() => {
    setTall((body.current?.scrollHeight ?? 0) > TALL * 1.25)
  }, [text])
  /* oxlint-enable react/set-state-in-effect */
  const cut = tall && !all
  return (
    <div className={cn('text-[13.5px]', className)}>
      <div ref={body} className={cn('overflow-hidden break-words', cut && '[mask-image:linear-gradient(to_bottom,black_80%,transparent)]')} style={cut ? { maxHeight: TALL } : undefined}>
        <Markdown text={text} />
      </div>
      {tall && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="mt-1 cursor-pointer text-[12.5px] font-medium text-accent hover:underline">{all ? t('less') : t('more')}</button>}
    </div>
  )
}

/**
 * A text that reads as formatted text and turns into an editor when you click it, with its own Save and Cancel.
 * Without `onSave` (something new, not written yet) it is the editor from the start.
 */
export function RichTextField({ label, hint, value, onChange, onSave, saving, placeholder, empty, list }: {
  label: string
  hint?: string
  /** Markdown. */
  value: string
  onChange: (markdown: string) => void
  /** Keeps the text; true when it worked. */
  onSave?: () => Promise<boolean>
  saving?: boolean
  placeholder?: string
  /** What to show for an empty text, to click on. */
  empty?: string
  list?: boolean
}) {
  const t = useTranslations('RichText')
  /** The text before this edit, while editing. */
  const [before, setBefore] = useState<string | null>(null)
  const edit = useRef<HTMLButtonElement>(null)
  const editing = !onSave || before !== null

  const close = () => {
    setBefore(null)
    // The editor is gone after this render: the focus goes back to where it was opened from.
    requestAnimationFrame(() => edit.current?.focus())
  }
  const save = async () => {
    if (onSave && (value === before || (await onSave()))) close()
  }
  const cancel = () => {
    onChange(before ?? '')
    close()
  }
  const open = (e: MouseEvent) => {
    // A link, a button or a text selection is not a click on the text.
    if ((e.target as HTMLElement).closest('a,button,input,label') || !document.getSelection()?.isCollapsed) return
    setBefore(value)
  }

  return (
    <div className="flex flex-col gap-1.5" data-editing={(onSave && editing) || undefined}>
      <div className="flex h-6 items-center gap-1.5">
        <h3 className="text-[12.5px] font-medium">{label}</h3>
        {!editing && (
          <button ref={edit} type="button" aria-label={t('edit', { label })} title={t('edit', { label })} onClick={() => setBefore(value)} className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg">
            <Pencil size={13} />
          </button>
        )}
      </div>
      {editing ? (
        <>
          <RichTextEditor
            label={label}
            value={value}
            onChange={onChange}
            placeholder={placeholder}
            list={list}
            autoFocus={!!onSave}
            onSubmit={onSave && (() => void save())}
            // Escape never throws away what you typed.
            onCancel={onSave && (() => value === before && close())}
          />
          {hint && <p className="text-[12px] leading-snug text-muted">{hint}</p>}
          {onSave && (
            <div className="flex gap-2">
              <Button size="sm" variant="primary" aria-label={t('save', { label })} loading={saving} onClick={() => void save()}>{t('saveShort')}</Button>
              <Button size="sm" variant="ghost" aria-label={t('cancel', { label })} disabled={saving} onClick={cancel}>{t('cancelShort')}</Button>
            </div>
          )}
        </>
      ) : (
        <div onClick={open} className="-mx-2 cursor-text rounded-lg px-2 py-1.5 transition-colors hover:bg-fg/[0.04]">
          {value.trim() ? <RichTextView text={value} /> : <p className="text-[13.5px] text-muted">{empty}</p>}
        </div>
      )}
    </div>
  )
}
