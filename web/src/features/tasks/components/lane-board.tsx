import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { useMemo, useRef, useState } from 'react'
import { useTranslations } from 'use-intl'
import { TASK_STATUSES, type Agent, type Task, type TaskStatus } from '@/domain/models'
import { sortTasks } from '@/domain/services'
import { cn } from '@/lib/utils'
import { PHONE, useMedia } from '@/lib/use-media'
import { boardCollision, dropTarget, placedAt } from '../use-board'
import { BoardCard, CardBody } from './board-card'
import { Column } from './board-column'
import { boardKeys } from './board-helpers'
import { ColumnTab } from './column-tab'

/** One row of columns with its own drag and drop (cards move between columns, not between rows). */
export function LaneBoard({ tasks: given, tall, byAgent, limits, collapsed, onToggle, selected, onSelect, onOpen, onMove, quickAdd }: {
  /** The only row: its columns reach down the screen, so a card can be dropped anywhere in them. */
  tall: boolean
  tasks: readonly Task[]
  byAgent: Map<string, Agent>
  limits: Record<string, number>
  collapsed: TaskStatus[]
  onToggle: (s: TaskStatus) => void
  selected: string[]
  onSelect: (id: string) => void
  onOpen: (t: Task) => void
  onMove: (t: Task, s: TaskStatus, place?: { before?: string; after?: string }) => Promise<void>
  quickAdd?: (title: string, status: TaskStatus) => Promise<unknown>
}) {
  const t = useTranslations()
  // A dropped card stays where it was dropped while the server decides; a refused move takes it back.
  const [moved, setMoved] = useState<Record<string, { status: TaskStatus; position: number }>>({})
  const tasks = useMemo(() => given.map((x) => (moved[x.id] ? { ...x, ...moved[x.id] } : x)), [given, moved])
  const sensors = useSensors(
    // A click opens a card; a drag starts after a few pixels with a mouse, and after a long press on a
    // touch screen (a quick swipe scrolls or changes the column instead).
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 350, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeys }),
  )
  const phone = useMedia(PHONE)
  const columns = useMemo(() => {
    const all = new Map<TaskStatus, Task[]>()
    for (const s of TASK_STATUSES) all.set(s, sortTasks(tasks.filter((x) => x.status === s)))
    return all
  }, [tasks])
  const shownColumns = TASK_STATUSES.filter((s) => !['rejected', 'failed'].includes(s) || (columns.get(s)?.length ?? 0) > 0)
  const [active, setActive] = useState<Task | null>(null)
  // A phone shows one column at a time: tabs to pick it, a swipe for the next or the one before.
  const [picked, setPicked] = useState<TaskStatus | null>(null)
  const current = picked && shownColumns.includes(picked) ? picked : (shownColumns.find((s) => (columns.get(s)?.length ?? 0) > 0) ?? shownColumns[0]!)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const step = (by: number) => {
    const i = shownColumns.indexOf(current) + by
    if (i >= 0 && i < shownColumns.length) setPicked(shownColumns[i]!)
  }
  const name = (s: TaskStatus) => t(`Status.${s}`)
  const titleOf = (id: string | number) => tasks.find((x) => x.id === id)?.title ?? ''
  const where = (id: string | number | undefined) => {
    if (id === undefined) return ''
    const s = String(id).startsWith('col:') ? (String(id).slice(4) as TaskStatus) : tasks.find((x) => x.id === id)?.status
    return s ? name(s) : ''
  }
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => t('Board.dnd.start', { title: titleOf(a.id), column: where(a.id) }),
    onDragOver: ({ active: a, over }) => (over ? t('Board.dnd.over', { title: titleOf(a.id), column: where(over.id) }) : t('Board.dnd.nowhere', { title: titleOf(a.id) })),
    onDragEnd: ({ active: a, over }) => (over ? t('Board.dnd.end', { title: titleOf(a.id), column: where(over.id) }) : t('Board.dnd.cancel', { title: titleOf(a.id) })),
    onDragCancel: ({ active: a }) => t('Board.dnd.cancel', { title: titleOf(a.id) }),
  }

  const end = (e: DragEndEvent) => {
    setActive(null)
    // On a phone a card is dropped on a column's tab.
    const over = e.over ? String(e.over.id).replace(/^tab:/, 'col:') : null
    const drop = over ? dropTarget(tasks, String(e.active.id), over) : null
    if (!drop) return
    const id = drop.task.id
    setMoved((m) => ({ ...m, [id]: { status: drop.status, position: placedAt(tasks, drop.place) } }))
    // By the time the move is done the board's data is fresh (or the move was refused): show that.
    void onMove(drop.task, drop.status, drop.place).finally(() =>
      setMoved((m) => {
        const { [id]: _done, ...rest } = m
        return rest
      }),
    )
  }
  const column = (s: TaskStatus) => (
    <Column
      key={s}
      status={s}
      tasks={columns.get(s) ?? []}
      limit={limits[s]}
      collapsed={!phone && collapsed.includes(s)}
      onToggle={() => onToggle(s)}
      quickAdd={quickAdd && ((title) => quickAdd(title, s))}
      phone={phone}
      tall={tall}
    >
      {(columns.get(s) ?? []).map((task) => (
        <BoardCard
          key={task.id}
          task={task}
          agent={task.assignee_id ? byAgent.get(task.assignee_id) : undefined}
          selected={selected.includes(task.id)}
          onSelect={() => onSelect(task.id)}
          onOpen={() => onOpen(task)}
        />
      ))}
    </Column>
  )

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={boardCollision}
      onDragStart={(e: DragStartEvent) => setActive(tasks.find((x) => x.id === e.active.id) ?? null)}
      onDragCancel={() => setActive(null)}
      onDragEnd={end}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('Board.dnd.help') } }}
    >
      {phone ? (
        <div className="flex flex-col gap-2">
          <div role="tablist" aria-label={t('Board.columns')} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {shownColumns.map((s) => (
              <ColumnTab key={s} status={s} n={columns.get(s)?.length ?? 0} current={s === current} dragging={!!active} onPick={() => setPicked(s)} />
            ))}
          </div>
          <div
            role="tabpanel"
            aria-label={name(current)}
            onTouchStart={(e) => { swipe.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY } }}
            onTouchEnd={(e) => {
              const from = swipe.current
              swipe.current = null
              if (!from || active) return
              const dx = e.changedTouches[0]!.clientX - from.x
              const dy = e.changedTouches[0]!.clientY - from.y
              if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1)
            }}
          >
            {column(current)}
          </div>
          <p className="text-center text-[11.5px] text-muted">{t('Board.phoneHint')}</p>
        </div>
      ) : (
        <div className={cn('flex gap-3 overflow-x-auto overscroll-x-contain pb-2', tall ? 'min-h-[max(24rem,calc(100dvh-17rem))]' : 'min-h-48')}>{shownColumns.map(column)}</div>
      )}
      <DragOverlay dropAnimation={null}>{active && <div className="w-64 rotate-1 rounded-lg border border-accent bg-surface p-2.5 shadow-lg"><CardBody task={active} onOpen={() => undefined} /></div>}</DragOverlay>
    </DndContext>
  )
}
