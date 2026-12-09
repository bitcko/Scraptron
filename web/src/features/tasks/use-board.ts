import { closestCorners, pointerWithin, type CollisionDetection } from '@dnd-kit/core'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Priority, Task, TaskKind, TaskStatus } from '@/domain/models'
import { groupTasksByStatus, matchesSearch, neighbours, sortTasks } from '@/domain/services'

export type Lane = 'none' | 'story' | 'agent' | 'priority'
export type BoardView = 'board' | 'list'

/** What the board shows: kept in the address, so a filtered board can be bookmarked or shared. */
export interface BoardFilter {
  q: string
  agent: string
  kind: '' | TaskKind
  priority: '' | Priority
  label: string
  blocked: boolean
  /** `in`: only cards in a sprint; `out`: only cards outside one. */
  sprint: '' | 'in' | 'out'
}

const COLLAPSED_KEY = 'scraptron.board.collapsed'
/** Finished columns start folded away. */
const FOLDED: TaskStatus[] = ['done', 'rejected', 'failed']

function readCollapsed(): TaskStatus[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? 'null')
    return Array.isArray(v) ? v : FOLDED
  } catch {
    return FOLDED
  }
}

/**
 * Where a dragged card lands: dropped on a card (it takes that card's place) or on a column (it goes to the
 * end). The column and the cards above and below it, or null when nothing changes.
 */
export function dropTarget(tasks: readonly Task[], activeId: string, overId: string): { task: Task; status: TaskStatus; place: { before?: string; after?: string } } | null {
  const task = tasks.find((x) => x.id === activeId)
  const onColumn = overId.startsWith('col:')
  const status = (onColumn ? overId.slice(4) : tasks.find((x) => x.id === overId)?.status) as TaskStatus | undefined
  if (!task || !status) return null
  const col = sortTasks(tasks.filter((x) => x.status === status))
  if (status === task.status) {
    const from = col.findIndex((x) => x.id === task.id)
    const to = onColumn ? col.length - 1 : col.findIndex((x) => x.id === overId)
    if (from === to || to < 0) return null
    const rest = col.filter((x) => x.id !== task.id)
    return { task, status, place: neighbours(rest, to) }
  }
  const at = onColumn ? col.length : Math.max(0, col.findIndex((x) => x.id === overId))
  return { task, status, place: neighbours(col, at) }
}

/**
 * What a dragged card is over: the card under the pointer, else the column under it, else (no pointer, as with the
 * keyboard) the nearest corners. Corners alone don't do for a mouse: every column is as tall as the longest one, so an
 * empty column's far corners lose to any card nearby, and a card dropped on it went back where it was.
 */
export const boardCollision: CollisionDetection = (args) => {
  const under = pointerWithin(args)
  if (under.length > 0) {
    const card = under.find((c) => !String(c.id).startsWith('col:'))
    return card ? [card] : [under[0]!]
  }
  return closestCorners(args)
}

/**
 * Where a dropped card shows until the server answers: a position between the cards above and below it, so the board
 * puts it there at once instead of drawing it back in its old place first.
 */
export function placedAt(tasks: readonly Task[], place: { before?: string; after?: string }): number {
  const above = tasks.find((x) => x.id === place.before)?.position
  const below = tasks.find((x) => x.id === place.after)?.position
  if (above !== undefined && below !== undefined) return (above + below) / 2
  if (above !== undefined) return above + 1
  if (below !== undefined) return below - 1
  return 0
}

export function matches(t: Task, f: BoardFilter): boolean {
  if (f.q && !matchesSearch(f.q, t.title, t.description, t.assignee_name, t.project_name, t.labels.join(' '))) return false
  if (f.agent && (f.agent === 'none' ? t.assignee_id : t.assignee_id !== f.agent)) return false
  if (f.kind && t.kind !== f.kind) return false
  if (f.priority && t.priority !== f.priority) return false
  if (f.label && !t.labels.includes(f.label)) return false
  if (f.blocked && t.waiting_for.length === 0) return false
  if (f.sprint === 'in' && !t.sprint_id) return false
  if (f.sprint === 'out' && t.sprint_id) return false
  return true
}

/** The rows of the board: one per story, agent or priority, or just one. */
export function lanesOf(tasks: readonly Task[], lane: Lane, names: { noStory: string; unassigned: string; priority: (p: Priority) => string; agent?: (id: string) => string | undefined }): { key: string; title: string; tasks: Task[] }[] {
  if (lane === 'none') return [{ key: 'all', title: '', tasks: [...tasks] }]
  const groups = new Map<string, { key: string; title: string; tasks: Task[] }>()
  const put = (key: string, title: string, t: Task) => {
    const g = groups.get(key) ?? { key, title, tasks: [] }
    g.tasks.push(t)
    groups.set(key, g)
  }
  for (const t of tasks) {
    if (lane === 'story') {
      // A story leads its own row; its subtasks join it.
      if (t.kind === 'story' || t.kind === 'epic') put(t.id, t.title, t)
      else if (t.parent_id) put(t.parent_id, t.parent_title ?? names.noStory, t)
      else put('', names.noStory, t)
    } else if (lane === 'agent') {
      put(t.assignee_id ?? '', (t.assignee_id && names.agent?.(t.assignee_id)) || t.assignee_name || names.unassigned, t)
    } else {
      put(t.priority, names.priority(t.priority), t)
    }
  }
  const order = lane === 'priority' ? ['high', 'normal', 'low'] : null
  return [...groups.values()].sort((a, b) =>
    order ? order.indexOf(a.key) - order.indexOf(b.key) : a.key === '' ? 1 : b.key === '' ? -1 : a.title.localeCompare(b.title),
  )
}

export function useBoard(tasks: readonly Task[]) {
  const [params, setParams] = useSearchParams()
  const filter: BoardFilter = {
    q: params.get('q') ?? '',
    agent: params.get('agent') ?? '',
    kind: (params.get('kind') ?? '') as BoardFilter['kind'],
    priority: (params.get('priority') ?? '') as BoardFilter['priority'],
    label: params.get('label') ?? '',
    blocked: params.get('blocked') === '1',
    sprint: (params.get('sprint') ?? '') as BoardFilter['sprint'],
  }
  const lane = (params.get('lane') ?? 'none') as Lane
  const view = (params.get('view') ?? 'board') as BoardView
  const set = (key: string, value: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p)
      if (value) n.set(key, value)
      else n.delete(key)
      return n
    }, { replace: true })

  const [collapsed, setCollapsed] = useState<TaskStatus[]>(readCollapsed)
  const toggleColumn = (s: TaskStatus) => {
    const next = collapsed.includes(s) ? collapsed.filter((x) => x !== s) : [...collapsed, s]
    setCollapsed(next)
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next))
    } catch {
      /* private mode: it just isn't remembered */
    }
  }

  const [selected, setSelected] = useState<string[]>([])
  const toggleSelected = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  const shown = useMemo(() => tasks.filter((t) => matches(t, filter)), [tasks, params]) // eslint-disable-line react-hooks/exhaustive-deps
  const labels = useMemo(() => [...new Set(tasks.flatMap((t) => t.labels))].sort(), [tasks])
  return {
    filter,
    setFilter: (k: keyof BoardFilter, v: string | boolean) => set(k, typeof v === 'boolean' ? (v ? '1' : '') : v),
    clearFilter: () => setParams((p) => {
      const n = new URLSearchParams()
      for (const k of ['lane', 'view']) if (p.get(k)) n.set(k, p.get(k)!)
      return n
    }, { replace: true }),
    // Spaces alone in the search box filter nothing.
    filtered: Object.entries(filter).some(([k, v]) => (k === 'q' ? !!String(v).trim() : !!v)),
    lane,
    setLane: (l: Lane) => set('lane', l === 'none' ? '' : l),
    view,
    setView: (v: BoardView) => set('view', v === 'board' ? '' : v),
    collapsed,
    toggleColumn,
    selected,
    toggleSelected,
    clearSelected: () => setSelected([]),
    shown,
    labels,
    columns: (list: readonly Task[]) => groupTasksByStatus(list),
  }
}

