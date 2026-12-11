import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ChevronsLeftRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Task, TaskStatus } from '@/domain/models'
import { cn } from '@/lib/utils'
import { Button, Input } from '@/ui/atoms'

/** One status column on the board: a drop target with its count and limit, quick add, and collapse. */
export function Column({ status, tasks, limit, collapsed, onToggle, quickAdd, phone = false, tall = false, children }: {
  status: TaskStatus
  tasks: readonly Task[]
  limit?: number
  collapsed: boolean
  onToggle: () => void
  quickAdd?: (title: string) => Promise<unknown>
  phone?: boolean
  tall?: boolean
  children: React.ReactNode
}) {
  const t = useTranslations()
  const { setNodeRef, isOver } = useDroppable({ id: `col:${status}`, data: { status } })
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const full = limit !== undefined && tasks.length >= limit
  const name = t(`Status.${status}`)
  if (collapsed) {
    return (
      <section aria-label={name} ref={setNodeRef} className={cn('flex w-11 shrink-0 flex-col items-center gap-2 rounded-xl border border-line bg-surface-2/40 py-2', isOver && 'border-accent')}>
        <Button size="icon" variant="ghost" aria-label={t('Board.expand', { column: name })} title={t('Board.expand', { column: name })} onClick={onToggle}><ChevronsLeftRight size={14} /></Button>
        <span className="text-[12px] font-semibold [writing-mode:vertical-rl]">{name}</span>
        <span className="rounded-full bg-surface px-1.5 text-[11px] text-muted">{tasks.length}</span>
      </section>
    )
  }
  return (
    <section aria-label={name} ref={setNodeRef} className={cn('flex flex-col rounded-xl border bg-surface-2/40', phone ? cn('w-full', tall ? 'min-h-[max(16rem,calc(100dvh-20rem))]' : 'min-h-48') : 'min-w-48 flex-1 shrink-0 basis-0', isOver ? 'border-accent' : 'border-line')}>
      <h3 className="flex h-10 items-center gap-2 pr-1.5 pl-3 text-[12.5px] font-semibold tracking-[-0.005em]">
        {name}
        <span className={cn('rounded-md px-1.5 font-mono text-[10.5px] leading-[18px] tabular-nums', full ? 'bg-danger/15 font-semibold text-danger' : 'bg-fg/[0.06] text-muted')} title={full ? t('Board.full') : undefined}>
          {limit !== undefined ? t('Board.ofLimit', { n: tasks.length, limit }) : tasks.length}
        </span>
        <span className="ml-auto flex items-center">
          {quickAdd && <Button size="icon" variant="ghost" aria-label={t('Board.add', { column: name })} title={t('Board.add', { column: name })} onClick={() => setAdding(true)}><Plus size={14} /></Button>}
          {!phone && <Button size="icon" variant="ghost" aria-label={t('Board.collapse', { column: name })} title={t('Board.collapse', { column: name })} onClick={onToggle}><ChevronsLeftRight size={14} /></Button>}
        </span>
      </h3>
      <div className="flex flex-1 flex-col gap-2 px-2 pb-2">
        {adding && quickAdd && (
          <Input
            autoFocus
            aria-label={t('Board.add', { column: name })}
            placeholder={t('Board.addPlaceholder')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => !title.trim() && setAdding(false)}
            onKeyDown={async (e) => {
              if (e.key === 'Escape') return setAdding(false)
              if (e.key === 'Enter' && title.trim()) {
                e.preventDefault()
                // Enter adds it and leaves the box open for the next one.
                if ((await quickAdd(title.trim()).catch(() => undefined)) !== undefined) setTitle('')
              }
            }}
          />
        )}
        {tasks.length === 0 && !adding && <p className="px-1 py-3 text-center text-[12px] text-muted">{t('Tasks.emptyColumn')}</p>}
        <SortableContext items={tasks.map((x) => x.id)} strategy={verticalListSortingStrategy}>
          {children}
        </SortableContext>
      </div>
    </section>
  )
}
