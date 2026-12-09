import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'

/**
 * One tool on the office's left rail: an icon with its name shown beside it on hover or keyboard focus, the way a
 * studio app labels its tools. `pressed` makes it a toggle (a panel that is open, a view that is on).
 */
export function RailButton({ icon, label, pressed, accent, onClick }: { icon: ReactNode; label: string; pressed?: boolean; accent?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} aria-pressed={pressed} onClick={onClick}
      className={cn('group relative grid h-9 w-9 cursor-pointer place-items-center rounded-lg transition-colors focus-visible:ring-3 focus-visible:ring-accent/40 focus-visible:outline-none',
        accent ? 'bg-accent text-accent-fg hover:opacity-90' : pressed ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg')}>
      {icon}
      {pressed && !accent && <span aria-hidden className="absolute top-1.5 bottom-1.5 -left-1.5 w-0.5 rounded-full bg-accent" />}
      <span aria-hidden className="pointer-events-none absolute top-1/2 left-full z-30 ml-2.5 -translate-y-1/2 rounded-md border border-line bg-surface px-2 py-1 text-[12px] font-medium whitespace-nowrap text-fg opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        {label}
      </span>
    </button>
  )
}

/** The rail itself: tools at the top, view switches at the bottom. */
export function OfficeRail({ label, tools, views }: { label: string; tools: ReactNode; views: ReactNode }) {
  return (
    <div role="toolbar" aria-label={label} aria-orientation="vertical"
      className="relative z-20 flex w-12 shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-2">
      {tools}
      <div className="mt-auto flex flex-col items-center gap-1 border-t border-line pt-2">{views}</div>
    </div>
  )
}

/** A panel docked beside the rail (on a phone it floats over the scene). */
export function DockPanel({ label, icon, closeLabel, onClose, children }: { label: string; icon: ReactNode; closeLabel: string; onClose: () => void; children: ReactNode }) {
  return (
    <aside aria-label={label}
      className="z-10 flex w-72 shrink-0 flex-col border-r border-line bg-surface max-sm:absolute max-sm:inset-y-0 max-sm:left-12 max-sm:shadow-2xl">
      <div className="flex h-10 items-center gap-2 border-b border-line pr-1.5 pl-3">
        <span className="text-accent">{icon}</span>
        <h2 className="flex-1 text-[12px] font-semibold tracking-wide text-muted uppercase">{label}</h2>
        <Button size="icon" variant="ghost" aria-label={closeLabel} onClick={onClose}><X size={15} /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">{children}</div>
    </aside>
  )
}
