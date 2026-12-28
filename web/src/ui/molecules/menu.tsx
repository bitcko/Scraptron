import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Floating } from './floating'
import { useFloating } from './use-floating'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
}

/** A button that opens a short list of actions, floating over the page. Arrow keys move, Escape closes. */
export function Menu({ label, icon, items, className }: { label: string; icon: ReactNode; items: readonly MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const place = useFloating(trigger, open, { width: 184, preferred: 160 })
  const placed = !!place
  const buttons = () => Array.from(popup.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])
  useEffect(() => {
    if (open && placed) popup.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus()
  }, [open, placed])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const at = e.target as Node
      if (!trigger.current?.contains(at) && !popup.current?.contains(at)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen(!open)}
        className={cn('grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted hover:bg-fg/[0.07] hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none', className)}
      >
        {icon}
      </button>
      {open && (
        <Floating
          ref={popup}
          anchor={trigger}
          place={place}
          role="menu"
          aria-label={label}
          className="rounded-xl border border-line bg-surface-3 p-1 shadow-xl"
          onKeyDown={(e) => {
            const all = buttons()
            const at = all.indexOf(document.activeElement as HTMLButtonElement)
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
            } else if (e.key === 'Escape' || e.key === 'Tab') {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
              trigger.current?.focus()
            }
          }}
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                it.onSelect()
              }}
              className={cn('flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-fg/[0.06] focus:bg-fg/[0.06] focus:outline-none max-sm:min-h-11', it.danger && 'text-danger')}
            >
              {it.icon} {it.label}
            </button>
          ))}
        </Floating>
      )}
    </>
  )
}
