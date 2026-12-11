/** Helpers for the board's components: its keyboard moves, the list's sort order and the task actions they share. */
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import type { KeyboardCoordinateGetter } from '@dnd-kit/core'
import { TASK_STATUSES, type TaskStatus } from '@/domain/models'
import type { useTaskActions } from '../use-tasks-view-model'

/** The task commands the board uses (move, create, update, remove). */
export type Actions = ReturnType<typeof useTaskActions>

/**
 * Keyboard moves on a board: Left and Right go to the next column (its top), Up and Down move within the
 * column as usual. The stock helper looks for the nearest target in that direction, which on a row of
 * columns is often the card's own column.
 */
export const boardKeys: KeyboardCoordinateGetter = (event, args) => {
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

/** A column the list view can be sorted by. */
export type SortKey = 'title' | 'status' | 'priority' | 'due'
/** Priorities in list order, highest first. */
export const RANK = { high: 0, normal: 1, low: 2 } as const
