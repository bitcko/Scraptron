import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export { AvatarPicker } from './avatar-picker'
export { Combobox, type ComboOption } from './combobox'
export { Menu, type MenuItem } from './menu'
export { Select } from './select'
export { LoadMore } from './load-more'
export { NoResults, SearchInput } from './search-input'
export { LoadingSkeleton, Skeleton, type SkeletonVariant } from './skeleton'
export { SpaceLoader } from './space-loader'
export { QuickGuide } from './quick-guide'
export { DatePicker, DateTimePicker, TimePicker } from './date-picker'
export { Tabs, type TabItem } from './tabs'

/** `group`: for a control that names itself (the editor, the date pickers), whose own buttons a `<label>` would click. */
export function Field({ label, hint, error, children, className, group }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string; group?: boolean }) {
  const Wrap = group ? 'div' : 'label'
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Wrap className="flex flex-col gap-1.5">
        <span className="text-[12.5px] font-medium">{label}</span>
        {children}
      </Wrap>
      {error ? <span role="alert" className="text-[12px] text-danger">{error}</span> : hint ? <span className="text-[12px] leading-snug text-muted">{hint}</span> : null}
    </div>
  )
}

/**
 * A button (or a sign) in a row with Fields, level with their inputs. The row is `items-start`: a hint or an error under
 * one field then leaves the rest of the row where it is, which `items-end` doesn't.
 */
export function BesideField({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <span aria-hidden className="text-[12.5px]">&nbsp;</span>
      <div className="flex h-8 items-center">{children}</div>
    </div>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('rounded-xl border border-line bg-surface', className)}>{children}</section>
}

export function CardHeader({ title, action, sub }: { title: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
      <div className="min-w-[12rem] flex-1">
        <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">{title}</h2>
        {sub && <p className="text-[12px] text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

/** A page's title, what it is for, its main buttons, and (`guide`) the ? that opens its quick guide. */
export function PageHeader({ title, sub, actions, guide }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; guide?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3 border-b border-line pb-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h1 className="text-[20px] leading-7 font-semibold tracking-[-0.02em]">{title}</h1>
          {guide}
        </div>
        {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="mb-1 grid h-10 w-10 place-items-center rounded-xl border border-line bg-surface-2 text-muted [&_svg]:h-[18px] [&_svg]:w-[18px]">{icon}</div>}
      <p className="font-medium tracking-[-0.01em]">{title}</p>
      {children && <p className="max-w-md text-[13px] text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function StatCard({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-[12px] font-medium text-muted">{label}</p>
      <p className="mt-1.5 text-[24px] leading-none font-semibold tracking-[-0.025em] tabular-nums">{value}</p>
      {sub && <p className="mt-1.5 text-[12px] text-muted">{sub}</p>}
    </div>
  )
}

/** Checkbox list (members, teams, agents). */
export function CheckList<T extends { id: string }>({ items, selected, onToggle, render, empty, label }: {
  items: readonly T[]
  selected: readonly string[]
  onToggle: (id: string, on: boolean) => void
  render: (item: T) => ReactNode
  empty: string
  label: string
}) {
  if (!items.length) return <p className="text-[13px] text-muted">{empty}</p>
  return (
    <div role="group" aria-label={label} className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
      {items.map((it) => (
        <label key={it.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-[13px] hover:bg-surface-2">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={selected.includes(it.id)} onChange={(e) => onToggle(it.id, e.target.checked)} />
          {render(it)}
        </label>
      ))}
    </div>
  )
}
