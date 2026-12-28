import { Check, ChevronDown, Search } from 'lucide-react'
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslations } from 'use-intl'
import { matchesSearch } from '@/domain/services/search'
import { PHONE, useMedia } from '@/lib/use-media'
import { cn } from '@/lib/utils'
import { Floating } from './floating'
import { useFloating, type FloatingPlace } from './use-floating'

export interface ComboOption {
  value: string
  label: string
  /** A second, quieter line or tag after the label (a role, "offline"…). Searched too. */
  hint?: string
  /** A whole sentence under the label (why it can't be picked). */
  detail?: string
  /** Options with the same group are listed under that heading, in the order they come. */
  group?: string
  /** More words the search matches (a handle, an email) without showing them. */
  keywords?: string
  /** Shown before the label (an avatar, a colour dot). */
  icon?: ReactNode
  disabled?: boolean
}

/** The whole window: a sheet and the shade behind it. */
const WHOLE: FloatingPlace = { style: { position: 'fixed', inset: 0 }, room: 0, up: true }

/**
 * A select whose list can be searched. `Select` (for `<option>` children and react-hook-form's `register`) is built on it,
 * so every dropdown in the app looks and searches the same.
 *
 * The list floats over the page (`Floating`), so a dialog's scrolling body never cuts it off; inside a dialog it stays
 * part of the dialog, so the focus trap and Escape stay right. It opens upwards when there is more room above, and is
 * never taller than the room it has. Works with react-hook-form through `Controller`.
 */
export const Combobox = forwardRef<HTMLButtonElement, {
  value: string
  onChange: (value: string) => void
  options: readonly ComboOption[]
  placeholder?: string
  /** The search box; on by default. */
  searchable?: boolean
  /** On a phone the list comes up from the bottom of the screen, with room for a thumb. */
  sheet?: boolean
  size?: 'sm' | 'md'
  invalid?: boolean
  disabled?: boolean
  className?: string
  id?: string
  name?: string
  onBlur?: () => void
  'aria-label'?: string
}>(function Combobox({ value, onChange, options, placeholder, searchable, sheet, size = 'md', invalid, disabled, className, id, name, onBlur, 'aria-label': ariaLabel }, ref) {
  const t = useTranslations('Common')
  const base = useId()
  const listId = `${base}-list`
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => trigger.current!)
  const place = useFloating(trigger, open, { minWidth: 256, preferred: 300 })

  const withSearch = searchable ?? true
  const asSheet = useMedia(PHONE) && !!sheet
  // On a phone the search waits for a tap: its keyboard would cover the sheet.
  const focusSearch = withSearch && !asSheet
  const selected = options.find((o) => o.value === value)
  const shown = useMemo(() => {
    return options.filter((o) => matchesSearch(query, o.label, o.hint, o.keywords, o.group))
  }, [options, query])

  const optionId = (i: number) => `${base}-o${i}`
  const firstEnabled = (from: number, step: 1 | -1) => {
    for (let n = 0, i = from; n < shown.length; n++, i = (i + step + shown.length) % shown.length) if (!shown[i]?.disabled) return i
    return -1
  }

  const show = (seed = '') => {
    if (disabled) return
    setQuery(seed)
    const at = options.findIndex((o) => o.value === value)
    setActive(seed ? 0 : Math.max(0, at))
    setOpen(true)
  }
  const hide = (refocus = true) => {
    setOpen(false)
    setQuery('')
    if (refocus) trigger.current?.focus()
  }
  const pick = (o: ComboOption | undefined) => {
    if (!o || o.disabled) return
    if (o.value !== value) onChange(o.value)
    hide()
  }

  // Focus the search box (or the list) once it is placed; close on a click elsewhere.
  const placed = !!place
  useEffect(() => {
    if (open && placed) (focusSearch ? search.current : list.current)?.focus()
  }, [open, placed, focusSearch])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const at = e.target as Node
      if (!root.current?.contains(at) && !popup.current?.contains(at)) hide(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  // Keep the active option in view.
  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open])

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      const next = firstEnabled((active + step + shown.length) % Math.max(shown.length, 1), step)
      if (next >= 0) setActive(next)
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const at = e.key === 'Home' ? firstEnabled(0, 1) : firstEnabled(shown.length - 1, -1)
      if (at >= 0) setActive(at)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(shown[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      hide()
    } else if (e.key === 'Tab') {
      hide(false)
    }
  }

  const onTriggerKey = (e: KeyboardEvent) => {
    if (open) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      show()
    } else if (withSearch && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Typing on the closed box starts a search.
      e.preventDefault()
      show(e.key)
    }
  }

  let lastGroup: string | undefined
  const choices = open && (
    <>
        {withSearch && (
          <div className="flex items-center gap-2 border-b border-line px-3">
            <Search size={14} aria-hidden className="shrink-0 text-muted" />
            <input
              ref={search}
              type="text"
              role="searchbox"
              aria-label={t('search')}
              aria-controls={listId}
              aria-activedescendant={shown[active] ? optionId(active) : undefined}
              placeholder={t('searchPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
              }}
              onKeyDown={onListKey}
              className="h-9 min-w-0 flex-1 bg-transparent text-[13.5px] placeholder:text-muted focus:outline-none"
            />
          </div>
        )}
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={focusSearch ? undefined : -1}
          aria-activedescendant={!focusSearch && shown[active] ? optionId(active) : undefined}
          onKeyDown={focusSearch ? undefined : onListKey}
          // As tall as it may be, up to 16rem, but never past the room it has (the search box takes 37px of it).
          style={asSheet ? undefined : { maxHeight: Math.max(80, Math.min(256, (place?.room ?? 256) - (withSearch ? 39 : 2))) }}
          className="min-h-0 overflow-y-auto p-1 focus:outline-none"
        >
          {shown.length === 0 && <li className="px-3 py-2 text-[13px] text-muted">{t('noMatches')}</li>}
          {shown.map((o, i) => {
            const heading = o.group && o.group !== lastGroup ? o.group : null
            lastGroup = o.group
            const on = o.value === value
            return [
              heading && (
                <li key={`g-${heading}`} role="presentation" className="px-2 pt-2 pb-1 text-[10.5px] font-semibold tracking-[0.06em] text-muted uppercase">
                  {heading}
                </li>
              ),
              <li
                key={o.value}
                id={optionId(i)}
                role="option"
                data-value={o.value}
                aria-selected={on}
                aria-label={o.label}
                aria-describedby={[o.hint && `${optionId(i)}-hint`, o.detail && `${optionId(i)}-detail`].filter(Boolean).join(' ') || undefined}
                aria-disabled={o.disabled || undefined}
                onPointerMove={() => !o.disabled && i !== active && setActive(i)}
                onClick={() => pick(o)}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px]',
                  i === active && 'bg-fg/[0.06]',
                  on && 'font-medium',
                  o.disabled && 'cursor-not-allowed opacity-50',
                  asSheet && 'min-h-11 text-[14.5px]',
                )}
              >
                {o.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.detail && <span id={`${optionId(i)}-detail`} className="block text-[12px] leading-snug font-normal whitespace-normal text-muted">{o.detail}</span>}
                </span>
                {o.hint && <span id={`${optionId(i)}-hint`} className="max-w-[45%] shrink-0 truncate text-[12px] text-muted">{o.hint}</span>}
                <Check size={14} aria-hidden className={cn('shrink-0 text-accent', !on && 'invisible')} />
              </li>,
            ]
          })}
        </ul>
    </>
  )
  return (
    <div ref={root} className={cn('relative', className)} data-popup-open={open || undefined}>
      <button
        ref={trigger}
        id={id}
        name={name}
        type="button"
        role="combobox"
        data-value={value}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault() // inside a Field's <label>: don't let the label click it again
          if (open) hide()
          else show()
        }}
        onKeyDown={onTriggerKey}
        onBlur={onBlur}
        className={cn(
          'flex w-full cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface pr-2 pl-2.5 text-left shadow-sm transition-[border-color,box-shadow] duration-150 hover:border-muted/40 focus:border-accent focus:ring-3 focus:ring-accent/15 focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted aria-[invalid=true]:border-danger',
          size === 'sm' ? 'h-8 text-[12.5px]' : 'h-8 text-[13.5px]',
          sheet && 'max-sm:h-11',
          open && 'border-accent ring-3 ring-accent/15',
        )}
      >
        {selected?.icon}
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-muted')}>{selected?.label ?? placeholder ?? ''}</span>
        <ChevronDown size={14} aria-hidden className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open && !asSheet && (
        <Floating
          ref={popup}
          anchor={trigger}
          place={place}
          // Clicks inside must not reach a wrapping <label> (it would click the trigger again).
          onClick={(e) => e.preventDefault()}
          className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface-3 shadow-xl"
        >
          {choices}
        </Floating>
      )}
      {open && asSheet && (
        <Floating ref={popup} anchor={trigger} place={place && WHOLE} onClick={(e) => e.preventDefault()} className="flex flex-col justify-end">
          <div aria-hidden onClick={() => hide()} className="absolute inset-0 bg-black/40" />
          <div className="scraptron-sheet relative flex max-h-[75dvh] flex-col overflow-hidden rounded-t-2xl border-t border-line bg-surface-3 pb-[env(safe-area-inset-bottom)] shadow-xl">
            {ariaLabel && <p aria-hidden className="px-4 pt-3.5 pb-2 text-[14px] font-semibold">{ariaLabel}</p>}
            {choices}
          </div>
        </Floating>
      )}
    </div>
  )
})
