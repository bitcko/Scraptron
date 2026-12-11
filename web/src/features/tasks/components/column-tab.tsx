import { useDroppable } from '@dnd-kit/core'
import { useTranslations } from 'use-intl'
import type { TaskStatus } from '@/domain/models'
import { cn } from '@/lib/utils'

/** A phone's column picker; while a card is dragged, dropping it here moves it to that column. */
export function ColumnTab({ status, n, current, dragging, onPick }: { status: TaskStatus; n: number; current: boolean; dragging: boolean; onPick: () => void }) {
  const t = useTranslations()
  const { setNodeRef, isOver } = useDroppable({ id: `tab:${status}`, data: { status } })
  return (
    <button
      ref={setNodeRef}
      type="button"
      role="tab"
      aria-selected={current}
      onClick={onPick}
      className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium',
        current ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted',
        dragging && 'border-dashed',
        isOver && 'border-accent bg-accent text-white',
      )}
    >
      {t(`Status.${status}`)}
      <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-muted">{n}</span>
    </button>
  )
}
