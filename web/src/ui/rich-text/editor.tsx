import { Bold, Code2, Heading, Italic, Link2, List, ListChecks, ListOrdered, Quote } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Button, Input } from '../atoms'
import { domToMarkdown, markdownToDom } from './markdown-dom'

/** What the caret is in, for the pressed look of the toolbar's buttons. */
type Mark = 'bold' | 'italic' | 'heading' | 'bullets' | 'numbers' | 'checklist' | 'quote' | 'code' | 'link'

/** Typed at the start of a line and followed by a space, these format the line. */
const SHORTCUTS: Record<string, Mark> = { '-': 'bullets', '*': 'bullets', '1.': 'numbers', '[]': 'checklist', '#': 'heading', '##': 'heading', '>': 'quote' }

const run = (command: string, value?: string) => document.execCommand?.(command, false, value) ?? false
const caretIn = (root: HTMLElement, selector: string) => {
  const n = document.getSelection()?.anchorNode
  const e = n instanceof HTMLElement ? n : n?.parentElement
  const hit = e?.closest<HTMLElement>(selector)
  return hit && hit !== root && root.contains(hit) ? hit : null
}

/** The list items the selection touches. Only those: browsers join a new list to the one above it. */
const picked = (root: HTMLElement) => {
  const s = document.getSelection()
  const range = s?.rangeCount ? s.getRangeAt(0) : null
  return [...root.querySelectorAll('li')].filter((li) => range?.intersectsNode(li))
}

/**
 * Formatted text, edited in place: bold, italic, headings, lists, checklists, quotes, code and links. `value` and
 * `onChange` are markdown, which is what is stored and what agents read. `list`: one point per line, so it starts a
 * bullet list by itself and offers only the marks that fit in a line.
 */
export function RichTextEditor({ value, onChange, label, placeholder, autoFocus, invalid, list, onSubmit, onCancel, className }: {
  value: string
  onChange: (markdown: string) => void
  label: string
  placeholder?: string
  autoFocus?: boolean
  invalid?: boolean
  list?: boolean
  /** Ctrl or ⌘ + Enter. */
  onSubmit?: () => void
  /** Escape. */
  onCancel?: () => void
  className?: string
}) {
  const t = useTranslations('RichText')
  const box = useRef<HTMLDivElement>(null)
  /** The markdown the box shows now: a `value` that differs came from outside, so the box is filled again. */
  const shown = useRef<string | null>(null)
  const [blank, setBlank] = useState(!value.trim())
  const [on, setOn] = useState<ReadonlySet<Mark>>(new Set())
  const [link, setLink] = useState<{ url: string; range: Range | null } | null>(null)

  /* oxlint-disable react/set-state-in-effect -- the editable box is an outside system: the browser owns its content */
  useLayoutEffect(() => {
    if (!box.current || shown.current === value) return
    shown.current = value
    box.current.replaceChildren(markdownToDom(value))
    setBlank(!value.trim())
  }, [value])
  /* oxlint-enable react/set-state-in-effect */

  useLayoutEffect(() => {
    if (!autoFocus || !box.current) return
    box.current.focus()
    document.getSelection()?.selectAllChildren(box.current)
    document.getSelection()?.collapseToEnd()
  }, [autoFocus])

  useEffect(() => {
    const look = () => {
      const root = box.current
      if (!root || document.activeElement !== root) return
      const now = new Set<Mark>()
      if (caretIn(root, 'b,strong')) now.add('bold')
      if (caretIn(root, 'i,em')) now.add('italic')
      if (caretIn(root, 'h1,h2,h3,h4')) now.add('heading')
      if (caretIn(root, 'blockquote')) now.add('quote')
      if (caretIn(root, 'pre')) now.add('code')
      if (caretIn(root, 'a')) now.add('link')
      const li = caretIn(root, 'li')
      if (li) now.add(li.dataset.task !== undefined ? 'checklist' : li.parentElement?.tagName === 'OL' ? 'numbers' : 'bullets')
      setOn((was) => (was.size === now.size && [...now].every((m) => was.has(m)) ? was : now))
    }
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  }, [])

  const changed = () => {
    const root = box.current
    if (!root) return
    // Something to type in after a last code block or quote.
    if (/^(PRE|BLOCKQUOTE)$/.test(root.lastElementChild?.tagName ?? '')) {
      const p = document.createElement('p')
      p.append(document.createElement('br'))
      root.append(p)
    }
    const md = domToMarkdown(root)
    setBlank(!md && !root.querySelector('li,pre,blockquote,h1,h2,h3,h4'))
    if (md === shown.current) return
    shown.current = md
    onChange(md)
  }

  const apply = (m: Mark) => {
    const root = box.current
    if (!root) return
    root.focus()
    run('defaultParagraphSeparator', 'p')
    const block = (tag: string, inside: string) => run('formatBlock', caretIn(root, inside) ? 'p' : tag)
    const li = caretIn(root, 'li')
    if (m === 'bold' || m === 'italic') run(m)
    else if (m === 'heading') block('h2', 'h1,h2,h3,h4')
    else if (m === 'code') block('pre', 'pre')
    else if (m === 'quote') {
      if (caretIn(root, 'blockquote')) run('outdent')
      else run('formatBlock', 'blockquote')
    } else if (m === 'link') {
      const s = document.getSelection()
      setLink({ url: caretIn(root, 'a')?.getAttribute('href') ?? '', range: s?.rangeCount ? s.getRangeAt(0).cloneRange() : null })
    } else if (m === 'numbers') run('insertOrderedList')
    else if (m === 'bullets') {
      // A checklist turns into plain bullets first.
      if (li?.dataset.task !== undefined) picked(root).forEach((x) => delete x.dataset.task)
      else run('insertUnorderedList')
    } else if (li?.dataset.task !== undefined) run('insertUnorderedList')
    else {
      if (li?.parentElement?.tagName !== 'UL') run('insertUnorderedList')
      picked(root).forEach((x) => (x.dataset.task ??= 'false'))
    }
    changed()
  }

  const addLink = () => {
    if (!link) return
    const typed = link.url.trim()
    const url = !typed || /^https?:\/\//i.test(typed) ? typed : `https://${typed}`
    const root = box.current
    setLink(null)
    if (!root) return
    root.focus()
    const s = document.getSelection()
    if (link.range && s) {
      s.removeAllRanges()
      s.addRange(link.range)
    }
    const a = caretIn(root, 'a')
    if (a && s?.isCollapsed) s.selectAllChildren(a)
    if (!url) run('unlink')
    else {
      if (s?.isCollapsed) {
        // Nothing was selected: the address is its own text.
        run('insertText', url)
        for (let i = 0; i < url.length; i++) s.modify('extend', 'backward', 'character')
      }
      run('createLink', url)
      s?.collapseToEnd()
    }
    changed()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const root = e.currentTarget
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      if (!onSubmit) return
      e.preventDefault()
      onSubmit()
    } else if (e.key === 'Escape') {
      onCancel?.()
    } else if (!list && e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      apply('link')
    } else if (e.key === 'Enter' && !e.shiftKey && caretIn(root, 'pre')) {
      // A new line of the same code, not a second code block.
      e.preventDefault()
      run('insertLineBreak')
    } else if (e.key === 'Enter' && !e.shiftKey && caretIn(root, 'blockquote')) {
      const at = caretIn(root, 'p,div,blockquote')
      if (at && !at.textContent?.trim()) {
        e.preventDefault()
        run('outdent')
        run('formatBlock', 'p')
      }
    } else if (e.key === ' ' && !list && typeof document.execCommand === 'function') {
      const s = document.getSelection()
      const node = s?.anchorNode
      if (!s?.isCollapsed || node?.nodeType !== Node.TEXT_NODE || caretIn(root, 'li,pre,blockquote,h1,h2,h3,h4')) return
      const typed = node.textContent?.slice(0, s.anchorOffset) ?? ''
      const m = SHORTCUTS[typed]
      const first = !node.previousSibling && (node.parentElement === root || /^(P|DIV)$/.test(node.parentElement?.tagName ?? ''))
      if (!m || !first) return
      e.preventDefault()
      for (let i = 0; i < typed.length; i++) run('delete')
      apply(m)
    }
  }

  // Only the words of what is pasted, line by line in one paragraph, so pasted markdown stays as it was written.
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault()
    e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').forEach((l, i) => {
      if (i) run(list ? 'insertParagraph' : 'insertLineBreak')
      if (l) run('insertText', list ? l.replace(/^\s*([-*+]|\d+[.)])\s+/, '') : l)
    })
  }

  // The box before a checklist item is drawn by CSS, in the item's left margin.
  const onClick = (e: MouseEvent) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-task]')
    if (!li || e.clientX >= li.getBoundingClientRect().left) return
    li.dataset.task = String(li.dataset.task !== 'true')
    changed()
  }

  const tool = (m: Mark, icon: ReactNode) => (
    <button
      key={m}
      type="button"
      aria-label={t(m)}
      title={t(m)}
      aria-pressed={on.has(m)}
      // The text keeps its selection.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => apply(m)}
      className={cn('grid h-7 w-7 cursor-pointer place-items-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg [&_svg]:h-[15px] [&_svg]:w-[15px]', on.has(m) && 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent')}
    >
      {icon}
    </button>
  )
  const gap = <span aria-hidden className="mx-1 h-4 w-px bg-line-strong" />

  return (
    <div
      className={cn(
        'rounded-lg border border-line bg-surface shadow-sm transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/15 hover:border-muted/40',
        invalid && 'border-danger focus-within:border-danger focus-within:ring-danger/25',
      )}
    >
      <div role="toolbar" aria-label={t('toolbar')} className="flex flex-wrap items-center gap-0.5 border-b border-line px-1.5 py-1">
        {tool('bold', <Bold />)}
        {tool('italic', <Italic />)}
        {!list && (
          <>
            {tool('heading', <Heading />)}
            {gap}
            {tool('bullets', <List />)}
            {tool('numbers', <ListOrdered />)}
            {tool('checklist', <ListChecks />)}
            {gap}
            {tool('quote', <Quote />)}
            {tool('code', <Code2 />)}
          </>
        )}
        {tool('link', <Link2 />)}
      </div>
      {link && (
        <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-2 py-1.5">
          <Input
            autoFocus
            type="url"
            aria-label={t('address')}
            placeholder="https://"
            className="h-7"
            value={link.url}
            onChange={(e) => setLink({ ...link, url: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addLink()
              } else if (e.key === 'Escape') {
                setLink(null)
                box.current?.focus()
              }
            }}
          />
          <Button size="sm" onClick={addLink}>{link.url.trim() ? t('addLink') : t('removeLink')}</Button>
        </div>
      )}
      <div
        ref={box}
        role="textbox"
        tabIndex={0}
        contentEditable
        aria-multiline
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-placeholder={placeholder}
        data-placeholder={placeholder}
        data-blank={blank || undefined}
        onInput={(e) => {
          // A new item after a ticked one starts unticked.
          if ((e.nativeEvent as InputEvent).inputType === 'insertParagraph') {
            const li = caretIn(e.currentTarget, 'li[data-task="true"]')
            if (li && !li.textContent) li.dataset.task = 'false'
          }
          changed()
        }}
        onFocus={() => {
          run('defaultParagraphSeparator', 'p')
          if (list && !shown.current && run('insertUnorderedList')) changed()
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onDrop={(e) => e.preventDefault()}
        onClick={onClick}
        className={cn('rich-text max-h-[50vh] min-h-24 overflow-y-auto px-3 py-2 text-[13.5px] focus:outline-none', className)}
      />
    </div>
  )
}
