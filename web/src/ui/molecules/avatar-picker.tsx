import { Pencil, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Avatar } from '@/ui/atoms'
import { EMOJI, searchEmoji } from '@/ui/emoji'
import { ROBOT_AVATARS } from '@/ui/robot-avatars'
import { RobotFace } from '@/ui/robots'
import { Floating } from './floating'
import { useFloating } from './use-floating'

type Tab = 'robots' | 'emoji'

/**
 * Picks an avatar: one of the robots, an emoji (by group or by search, or any other typed in), or none (the
 * initials). The trigger is the avatar itself. It floats like `Combobox`'s list, so a dialog's scrolling body never
 * cuts it off; Escape closes it, not the dialog. Works with react-hook-form through `Controller`.
 */
export function AvatarPicker({ value, onChange, color, initials, size = 44 }: {
  value: string
  onChange: (value: string) => void
  /** The avatar's background. */
  color: string
  /** Shown when there is no avatar. */
  initials: string
  size?: number
}) {
  const t = useTranslations('AvatarPicker')
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>(value && !ROBOT_AVATARS.includes(value) ? 'emoji' : 'robots')
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  const place = useFloating(trigger, open, { width: 312, preferred: 400 })

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const at = e.target as Node
      if (!root.current?.contains(at) && !popup.current?.contains(at)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const choose = (v: string) => {
    onChange(v)
    setOpen(false)
    setQuery('')
    trigger.current?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
  }
  const found = searchEmoji(query)
  const cell = (selected: boolean) => cn('grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-[20px] hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent', selected && 'bg-accent-soft ring-1 ring-accent')

  return (
    <div ref={root} className="relative shrink-0" data-popup-open={open || undefined} onKeyDown={onKey}>
      <button ref={trigger} type="button" aria-label={t('change')} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
        className="group relative block cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <Avatar text={value || initials} color={color} size={size} />
        <span className="absolute -right-1 -bottom-1 grid h-5 w-5 place-items-center rounded-full border border-line bg-surface text-muted group-hover:text-fg">
          <Pencil size={11} />
        </span>
      </button>
      {open && (
        <Floating ref={popup} anchor={trigger} place={place} id={id} role="dialog" aria-label={t('title')}
          className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface-3 shadow-xl">
          <div role="tablist" aria-label={t('title')} className="flex gap-1 border-b border-line p-1.5">
            {(['robots', 'emoji'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cn('flex-1 cursor-pointer rounded-lg px-2 py-1 text-[13px] font-medium', tab === k ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg')}>
                {t(k)}
              </button>
            ))}
          </div>
          {/* Up to 18rem, but never past the room it has (the tabs and the bottom row take about 96px). */}
          <div role="tabpanel" style={{ maxHeight: Math.max(120, Math.min(288, (place?.room ?? 288) - 96)) }} className="min-h-0 overflow-y-auto p-2">
            {tab === 'robots' ? (
              <div className="grid grid-cols-5 gap-1.5">
                {ROBOT_AVATARS.map((r, i) => (
                  <button key={r} type="button" aria-label={t('robot', { n: i + 1 })} aria-pressed={value === r} onClick={() => choose(r)}
                    className={cn('grid cursor-pointer place-items-center rounded-xl p-1 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent', value === r && 'bg-accent-soft ring-1 ring-accent')}>
                    <span className="grid h-11 w-11 place-items-center overflow-hidden rounded-full" style={{ background: color }}>
                      <RobotFace index={i} className="h-[92%] w-[92%]" />
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <>
                <label className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-bg px-2">
                  <Search size={14} className="text-muted" />
                  <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} aria-label={t('search')}
                    className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
                </label>
                {query.trim() ? (
                  found.length ? (
                    <div className="grid grid-cols-7 gap-0.5">
                      {found.map((e) => <button key={e} type="button" aria-label={e} aria-pressed={value === e} onClick={() => choose(e)} className={cell(value === e)}>{e}</button>)}
                    </div>
                  ) : <p className="px-1 py-3 text-center text-[12.5px] text-muted">{t('noMatch')}</p>
                ) : EMOJI.map((g) => (
                  <section key={g.id} aria-label={t(`groups.${g.id}`)} className="mb-2">
                    <h3 className="px-1 pb-1 text-[11.5px] font-semibold text-muted">{t(`groups.${g.id}`)}</h3>
                    <div className="grid grid-cols-7 gap-0.5">
                      {g.items.map(([e]) => <button key={e} type="button" aria-label={e} aria-pressed={value === e} onClick={() => choose(e)} className={cell(value === e)}>{e}</button>)}
                    </div>
                  </section>
                ))}
              </>
            )}
          </div>
          <div className="flex items-center gap-2 border-t border-line p-2">
            {tab === 'emoji' && (
              <input maxLength={4} aria-label={t('other')} placeholder={t('other')} defaultValue={value && !ROBOT_AVATARS.includes(value) ? value : ''}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    const v = e.currentTarget.value.trim()
                    if (v) choose(v)
                  }
                }}
                className="h-8 w-28 rounded-lg border border-line bg-bg px-2 text-[13px] outline-none focus:border-accent" />
            )}
            <button type="button" onClick={() => choose('')} className="ml-auto cursor-pointer rounded-lg px-2 py-1 text-[12.5px] text-muted hover:bg-surface-2 hover:text-fg">
              {t('none')}
            </button>
          </div>
        </Floating>
      )}
    </div>
  )
}
