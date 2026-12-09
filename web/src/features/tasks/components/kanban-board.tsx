import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ChevronsLeftRight, Columns3, List, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useTranslations } from 'use-intl'
import { PRIORITIES, TASK_KINDS, TASK_STATUSES, type Agent, type Project, type Task, type TaskStatus } from '@/domain/models'
import { sortTasks } from '@/domain/services'
import { agentOption } from '@/features/shared/options'
import { TaskStatusBadge } from '@/features/shared/status'
import { cn } from '@/lib/utils'
import { PHONE, useMedia } from '@/lib/use-media'
import { Button, Input, Textarea } from '@/ui/atoms'
import { Combobox, LoadMore, SearchInput, Select } from '@/ui/molecules'
import { usePaged } from '@/features/shared/use-paged'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { boardCollision, dropTarget, placedAt, useBoard, lanesOf, type Lane } from '../use-board'
import type { useTaskActions } from '../use-tasks-view-model'
import { BoardCard, CardBody } from './board-card'

type Actions = ReturnType<typeof useTaskActions>

/**
 * Keyboard moves on a board: Left and Right go to the next column (its top), Up and Down move within the
 * column as usual. The stock helper looks for the nearest target in that direction, which on a row of
 * columns is often the card's own column.
 */
const boardKeys: KeyboardCoordinateGetter = (event, args) => {
  if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return sortableKeyboardCoordinates(event, args)
  const { active, over, droppableRects, droppableContainers } = args.context
  const here = over?.id ?? active?.id
  const status = here === null || here === undefined ? undefined : (droppableContainers.get(here)?.data.current as { status?: string } | undefined)?.status
  const columns = TASK_STATUSES.filter((s) => droppableRects.has(`col:${s}`))
  const next = status ? columns[columns.indexOf(status as TaskStatus) + (event.code === 'ArrowRight' ? 1 : -1)] : undefined
  const rect = next ? droppableRects.get(`col:${next}`) : undefined
  if (!rect) return undefined
  event.preventDefault()
  return { x: rect.left + 8, y: rect.top + 44 }
}

/**
 * The Kanban board: cards in columns by status, dragged between and within them (mouse, touch or
 * keyboard). A move does what its column means, and the server checks it: a move it refuses snaps back
 * with the reason. Rows by story, agent or priority; filters in the address; a list view of the same cards.
 */
export function KanbanBoard({ tasks, agents, projects, projectId, actions, onOpen }: {
  tasks: readonly Task[]
  agents: readonly Agent[]
  projects: readonly Project[]
  /** One project in view: its column limits, and where quick-added cards go. */
  projectId?: string
  actions: Actions
  onOpen: (t: Task) => void
}) {
  const t = useTranslations()
  const b = useBoard(tasks)
  const project = projects.find((p) => p.id === projectId) ?? (projects.length === 1 ? projects[0] : undefined)
  const limits = project?.wip_limits ?? {}
  const byAgent = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents])
  // Review → Running needs what to change: asked in a dialog, then moved.
  const [changes, setChanges] = useState<{ task: Task; before?: string; after?: string } | null>(null)

  const move = async (task: Task, status: TaskStatus, place: { before?: string; after?: string } = {}) => {
    if (task.status === 'review' && status === 'running') return setChanges({ task, ...place })
    await actions.move.execute(task.id, { status, ...place }).catch(() => undefined)
  }
  const lanes = lanesOf(b.shown, b.lane, {
    noStory: t('Board.noStory'),
    unassigned: t('Common.unassigned'),
    priority: (p) => t(`Status.${p}`),
    agent: (id) => { const a = byAgent.get(id); return a ? a.display_name || a.name : undefined },
  })

  return (
    <div className="flex flex-col gap-3">
      <Toolbar b={b} agents={agents} />
      {b.filtered && tasks.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
          {b.shown.length === 0 ? t('Board.noneMatch') : t('Board.matching', { shown: b.shown.length, total: tasks.length })}
          {b.shown.length === 0 && <Button size="sm" onClick={b.clearFilter}><X size={13} /> {t('Board.clear')}</Button>}
        </p>
      )}
      {b.selected.length > 0 && <BulkBar b={b} tasks={tasks} agents={agents} actions={actions} move={move} />}
      {b.view === 'list' ? (
        <TaskList tasks={b.shown} onOpen={onOpen} />
      ) : (
        lanes.map((lane) => (
          <section key={lane.key} aria-label={lane.title || undefined} className="flex flex-col gap-2">
            {b.lane !== 'none' && (
              <h3 className="flex items-center gap-2 text-[13px] font-semibold">
                {lane.title}
                <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-muted">{lane.tasks.length}</span>
              </h3>
            )}
            <LaneBoard
              tall={b.lane === 'none'}
              tasks={lane.tasks}
              byAgent={byAgent}
              limits={limits}
              collapsed={b.collapsed}
              onToggle={b.toggleColumn}
              selected={b.selected}
              onSelect={b.toggleSelected}
              onOpen={onOpen}
              onMove={move}
              quickAdd={project ? (title, status) => actions.create.execute({ project_id: project.id, title, status }) : undefined}
            />
          </section>
        ))
      )}
      <ChangesDialog
        open={!!changes}
        task={changes?.task}
        busy={actions.move.isRunning}
        onCancel={() => setChanges(null)}
        onSend={async (comment) => {
          if (!changes) return
          if ((await actions.move.execute(changes.task.id, { status: 'running', before: changes.before, after: changes.after, comment }).catch(() => undefined)) !== undefined) setChanges(null)
        }}
      />
    </div>
  )
}

function Toolbar({ b, agents }: { b: ReturnType<typeof useBoard>; agents: readonly Agent[] }) {
  const t = useTranslations()
  return (
    <div role="search" aria-label={t('Board.filters')} className="flex flex-wrap items-center gap-2">
      <SearchInput className="w-full sm:w-56" inputClassName="text-[13px]" label={t('Board.search')} placeholder={t('Board.searchPlaceholder')} value={b.filter.q} onChange={(v) => b.setFilter('q', v)} />
      <Combobox aria-label={t('Board.agent')} size="sm" className="w-40" value={b.filter.agent} onChange={(v) => b.setFilter('agent', v)}
        options={[{ value: '', label: t('Board.anyAgent') }, { value: 'none', label: t('Common.unassigned') }, ...agents.map((a) => agentOption(a))]} />
      <Select aria-label={t('Tasks.kind')} className="h-8 w-28 text-[13px]" value={b.filter.kind} onChange={(e) => b.setFilter('kind', e.target.value)}>
        <option value="">{t('Board.anyKind')}</option>
        {TASK_KINDS.map((k) => <option key={k} value={k}>{t(`Kinds.${k}`)}</option>)}
      </Select>
      <Select aria-label={t('Tasks.priority')} className="h-8 w-28 text-[13px]" value={b.filter.priority} onChange={(e) => b.setFilter('priority', e.target.value)}>
        <option value="">{t('Board.anyPriority')}</option>
        {PRIORITIES.map((p) => <option key={p} value={p}>{t(`Status.${p}`)}</option>)}
      </Select>
      {b.labels.length > 0 && (
        <Select aria-label={t('Board.label')} className="h-8 w-28 text-[13px]" value={b.filter.label} onChange={(e) => b.setFilter('label', e.target.value)}>
          <option value="">{t('Board.anyLabel')}</option>
          {b.labels.map((l) => <option key={l} value={l}>{l}</option>)}
        </Select>
      )}
      <Select aria-label={t('Board.sprint')} className="h-8 w-32 text-[13px]" value={b.filter.sprint} onChange={(e) => b.setFilter('sprint', e.target.value)}>
        <option value="">{t('Board.anySprint')}</option>
        <option value="in">{t('Board.inSprint')}</option>
        <option value="out">{t('Board.outSprint')}</option>
      </Select>
      <label className="flex cursor-pointer items-center gap-1.5 text-[13px]">
        <input type="checkbox" className="h-3.5 w-3.5" checked={b.filter.blocked} onChange={(e) => b.setFilter('blocked', e.target.checked)} /> {t('Board.onlyBlocked')}
      </label>
      {b.filtered && <Button size="sm" variant="ghost" onClick={b.clearFilter}><X size={13} /> {t('Board.clear')}</Button>}
      <div className="ml-auto flex items-center gap-2">
        <Select aria-label={t('Board.rows')} className="h-8 w-36 text-[13px]" value={b.lane} onChange={(e) => b.setLane(e.target.value as Lane)}>
          {(['none', 'story', 'agent', 'priority'] as const).map((l) => <option key={l} value={l}>{t(`Board.lane.${l}`)}</option>)}
        </Select>
        <div role="group" aria-label={t('Board.view')} className="flex rounded-lg border border-line">
          <Button size="sm" variant={b.view === 'board' ? 'primary' : 'ghost'} aria-pressed={b.view === 'board'} onClick={() => b.setView('board')}><Columns3 size={13} /> {t('Board.board')}</Button>
          <Button size="sm" variant={b.view === 'list' ? 'primary' : 'ghost'} aria-pressed={b.view === 'list'} onClick={() => b.setView('list')}><List size={13} /> {t('Board.list')}</Button>
        </div>
      </div>
    </div>
  )
}

/** Several cards at once: move, assign, label or delete them. */
function BulkBar({ b, tasks, agents, actions, move }: { b: ReturnType<typeof useBoard>; tasks: readonly Task[]; agents: readonly Agent[]; actions: Actions; move: (t: Task, s: TaskStatus) => Promise<void> }) {
  const t = useTranslations()
  const confirm = useConfirm()
  const [label, setLabel] = useState('')
  const chosen = tasks.filter((x) => b.selected.includes(x.id))
  const each = async (fn: (x: Task) => Promise<unknown>) => {
    for (const x of chosen) await fn(x).catch(() => undefined)
    b.clearSelected()
  }
  return (
    <div role="toolbar" aria-label={t('Board.selection')} className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent-soft/40 px-3 py-2 text-[13px]">
      <span className="font-medium">{t('Board.selected', { n: chosen.length })}</span>
      <Select aria-label={t('Board.moveAll')} className="h-8 w-36 text-[13px]" value="" onChange={(e) => {
        // Read now: the select is back to its prompt by the second card.
        const to = e.target.value as TaskStatus
        if (to) void each((x) => move(x, to))
      }}>
        <option value="">{t('Board.moveAll')}</option>
        {TASK_STATUSES.map((s) => <option key={s} value={s}>{t(`Status.${s}`)}</option>)}
      </Select>
      <Combobox aria-label={t('Board.assignAll')} size="sm" className="w-40" value="" onChange={(v) => void each((x) => actions.update.execute(x.id, { assignee_id: v === 'none' ? null : v }))}
        options={[{ value: '', label: t('Board.assignAll') }, { value: 'none', label: t('Common.unassigned') }, ...agents.map((a) => agentOption(a))]} />
      <div className="flex gap-1">
        <Input aria-label={t('Board.labelAll')} placeholder={t('Board.labelAll')} className="h-8 w-32 text-[13px]" value={label} onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && label.trim()) {
              e.preventDefault()
              void each((x) => actions.update.execute(x.id, { labels: [...x.labels, label.trim()] })).then(() => setLabel(''))
            }
          }} />
      </div>
      <Button size="sm" variant="ghost" className="text-danger" onClick={async () => {
        if (await confirm({ title: t('Board.deleteTitle', { n: chosen.length }), body: chosen.map((x) => x.title).join(', '), confirm: t('Common.delete'), cancel: t('Common.cancel'), danger: true })) await each((x) => actions.remove.execute(x.id))
      }}><Trash2 size={13} /> {t('Common.delete')}</Button>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={b.clearSelected}>{t('Board.clearSelection')}</Button>
    </div>
  )
}

/** One row of columns with its own drag and drop (cards move between columns, not between rows). */
function LaneBoard({ tasks: given, tall, byAgent, limits, collapsed, onToggle, selected, onSelect, onOpen, onMove, quickAdd }: {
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

/** A phone's column picker; while a card is dragged, dropping it here moves it to that column. */
function ColumnTab({ status, n, current, dragging, onPick }: { status: TaskStatus; n: number; current: boolean; dragging: boolean; onPick: () => void }) {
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

function Column({ status, tasks, limit, collapsed, onToggle, quickAdd, phone = false, tall = false, children }: {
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

type SortKey = 'title' | 'status' | 'priority' | 'due'
const RANK = { high: 0, normal: 1, low: 2 } as const

/** The same cards as a table, sorted by a column you pick. */
function TaskList({ tasks, onOpen }: { tasks: readonly Task[]; onOpen: (t: Task) => void }) {
  const t = useTranslations()
  const [key, setKey] = useState<SortKey>('status')
  const sorted = [...tasks].sort((a, b) =>
    key === 'title' ? a.title.localeCompare(b.title)
      : key === 'priority' ? RANK[a.priority] - RANK[b.priority]
        : key === 'due' ? (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999')
          : TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status) || a.position - b.position,
  )
  // A long list grows a page at a time; a new sort starts at the top again.
  const page = usePaged(sorted, key, 50)
  const head = (k: SortKey, label: string) => (
    <th scope="col" aria-sort={key === k ? 'ascending' : 'none'} className="px-2 py-2 text-left font-semibold">
      <button type="button" onClick={() => setKey(k)} className={cn('hover:text-fg', key === k ? 'text-fg' : 'text-muted')}>{label}</button>
    </th>
  )
  const phone = useMedia(PHONE)
  if (phone) {
    // A phone gets the rows as a list: the title, then what the table's columns would say.
    return (
      <ul className="divide-y divide-line rounded-xl border border-line" aria-label={t('Board.list')}>
        {page.items.map((x) => (
          <li key={x.id}>
            <button type="button" className="flex w-full flex-col gap-1 px-3 py-2.5 text-left" onClick={() => onOpen(x)}>
              <span className="font-medium">{x.title}</span>
              <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                <TaskStatusBadge status={x.status} />
                <span>{t(`Kinds.${x.kind}`)}</span>·<span>{t(`Status.${x.priority}`)}</span>·<span>{x.assignee_name ?? t('Common.unassigned')}</span>
                {x.due_at && <><span>·</span><span>{new Date(x.due_at).toLocaleDateString()}</span></>}
              </span>
            </button>
          </li>
        ))}
        {sorted.length === 0 && <li className="p-4 text-center text-[13px] text-muted">{t('Board.nothing')}</li>}
        {page.more && <li><LoadMore shown={page.shown} total={page.total} more={page.more} onMore={page.showMore} /></li>}
      </ul>
    )
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-[13px]">
        <thead className="border-b border-line bg-surface-2/60 text-[12px]">
          <tr>
            {head('title', t('Tasks.titleField'))}
            <th scope="col" className="px-2 py-2 text-left font-semibold text-muted">{t('Tasks.kind')}</th>
            {head('status', t('Tasks.status'))}
            {head('priority', t('Tasks.priority'))}
            <th scope="col" className="px-2 py-2 text-left font-semibold text-muted">{t('Tasks.assignee')}</th>
            {head('due', t('Board.dueColumn'))}
          </tr>
        </thead>
        <tbody>
          {page.items.map((x) => (
            <tr key={x.id} className="border-b border-line/60 last:border-0">
              <td className="px-2 py-1.5"><button type="button" className="text-left font-medium hover:text-accent" onClick={() => onOpen(x)}>{x.title}</button></td>
              <td className="px-2 py-1.5 text-muted">{t(`Kinds.${x.kind}`)}</td>
              <td className="px-2 py-1.5"><TaskStatusBadge status={x.status} /></td>
              <td className="px-2 py-1.5 text-muted">{t(`Status.${x.priority}`)}</td>
              <td className="px-2 py-1.5 text-muted">{x.assignee_name ?? t('Common.unassigned')}</td>
              <td className="px-2 py-1.5 text-muted">{x.due_at ? new Date(x.due_at).toLocaleDateString() : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length === 0 && <p className="p-4 text-center text-[13px] text-muted">{t('Board.nothing')}</p>}
      <LoadMore className="border-t border-line" shown={page.shown} total={page.total} more={page.more} onMore={page.showMore} />
    </div>
  )
}

/** Review → Running: what should change goes into the chat with it. */
function ChangesDialog({ open, task, busy, onCancel, onSend }: { open: boolean; task?: Task; busy: boolean; onCancel: () => void; onSend: (comment: string) => Promise<void> }) {
  const t = useTranslations('Review')
  const tc = useTranslations('Common')
  const [comment, setComment] = useState('')
  const [missing, setMissing] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()} title={t('backTitle', { title: task?.title ?? '' })} closeLabel={tc('close')}>
      <div className="flex flex-col gap-2">
        <Textarea autoFocus aria-label={t('comment')} aria-invalid={missing} rows={4} placeholder={t('commentPlaceholder')} value={comment} onChange={(e) => { setComment(e.target.value); setMissing(false) }} />
        {missing && <p className="text-[12px] text-danger">{t('commentNeeded')}</p>}
      </div>
      <DialogFooter>
        <Button onClick={onCancel}>{tc('cancel')}</Button>
        <Button variant="primary" loading={busy} onClick={async () => {
          if (!comment.trim()) return setMissing(true)
          await onSend(comment.trim())
          setComment('')
        }}>{t('sendBack')}</Button>
      </DialogFooter>
    </Dialog>
  )
}
