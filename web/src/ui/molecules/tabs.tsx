import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface TabItem<T extends string> {
  id: T
  label: string
  icon?: ReactNode
  /** How many things are in it. */
  count?: number
}

/** A page's sections, one at a time, so a long page needs no long scroll. The bar stays at the top while you scroll. */
export function Tabs<T extends string>({ label, items, value, onChange, children }: { label: string; items: readonly TabItem<T>[]; value: T; onChange: (id: T) => void; children: ReactNode }) {
  const id = useId()
  const bar = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: KeyboardEvent) => {
    const at = items.findIndex((x) => x.id === value)
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null
    if (to === null) return
    e.preventDefault()
    const next = (to + items.length) % items.length
    onChange(items[next]!.id)
    bar.current?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus()
  }
  return (
    <>
      <div ref={bar} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="sticky top-0 z-20 mb-5 flex gap-1 overflow-x-auto border-b border-line bg-bg">
        {items.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            id={`${id}-${x.id}`}
            aria-selected={x.id === value}
            aria-controls={`${id}-panel`}
            tabIndex={x.id === value ? 0 : -1}
            onClick={() => onChange(x.id)}
            className={cn(
              'flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium transition-colors focus-visible:outline-offset-[-2px]',
              x.id === value ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {x.icon}
            {x.label}
            {!!x.count && <span aria-hidden className="rounded-md bg-fg/[0.06] px-1.5 text-[11px] tabular-nums text-muted">{x.count}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`}>{children}</div>
    </>
  )
}
