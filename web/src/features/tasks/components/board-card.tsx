import { useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CalendarClock, GitPullRequest, GripVertical, Lock } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Agent, Task } from '@/domain/models'
import { dueText, issueUrl, quoted } from '@/domain/services'
import { AgentAvatar, PriorityDot } from '@/features/shared/status'
import { cn } from '@/lib/utils'
import { Badge } from '@/ui/atoms'
import { useAgentLabel } from '@/features/shared/use-agent-label'
import { ReviewLine } from './review-panel'
import { WorkWarning } from './task-board'

/** What a card shows: title, place, progress, labels, due date, who works on it and how it is going. */
export function CardBody({ task, agent, onOpen }: { task: Task; agent?: Agent; onOpen: () => void }) {
  const t = useTranslations()
  const agentLabel = useAgentLabel()
  const [now] = useState(Date.now)
  const overdue = !!task.due_at && task.status !== 'done' && new Date(task.due_at).getTime() < now
  const chat = task.chats[0]
  const url = issueUrl(task)
  return (
    <>
      <button type="button" onClick={onOpen} className="block w-full min-w-0 text-left">
        <p className="flex items-start gap-2 text-[13px] font-medium">
          <span className="mt-1.5"><PriorityDot priority={task.priority} /></span>
          <span className="line-clamp-3">{task.title}</span>
        </p>
        {(task.kind !== 'task' || task.parent_title || task.children > 0) && (
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
            {task.kind !== 'task' && <Badge tone={task.kind === 'epic' ? 'violet' : task.kind === 'story' ? 'blue' : 'slate'}>{t(`Kinds.${task.kind}`)}</Badge>}
            {task.parent_title && <span className="min-w-0 truncate">{t('Tasks.inParent', { title: task.parent_title })}</span>}
            {task.children > 0 && (
              <span className="flex items-center gap-1" title={t('Tasks.progress', { done: task.children_done, total: task.children })}>
                <span aria-hidden className="h-1 w-10 overflow-hidden rounded-full bg-line-strong"><span className="block h-full bg-ok" style={{ width: `${Math.round((100 * task.children_done) / task.children)}%` }} /></span>
                {task.children_done}/{task.children}
              </span>
            )}
          </p>
        )}
        {task.labels.length > 0 && (
          <p className="mt-1.5 flex flex-wrap gap-1">
            {task.labels.map((l) => <span key={l} className="rounded bg-accent-soft px-1.5 text-[11px] font-medium text-accent">{l}</span>)}
          </p>
        )}
        <p className="mt-1.5 flex min-w-0 items-start gap-1.5 text-[12px] text-muted">
          {agent && <AgentAvatar agent={agent} size={18} />}
          {/* Who has it on its own lines: a column is narrow, and a name cut short says nothing. */}
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 break-words">{agentLabel(task.assignee_id, task.assignee_name) ?? t('Common.unassigned')}</span>
            <span className="block truncate text-[11.5px]">{task.project_name}</span>
          </span>
        </p>
        {(task.waiting_for.length > 0 || task.due_at || (chat && task.status === 'running')) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]">
            {task.waiting_for.length > 0 && <span className="flex items-center gap-1 font-medium text-warn"><Lock size={11} aria-hidden /> {t('Tasks.waitsFor', { tasks: quoted(task.waiting_for) })}</span>}
            {task.due_at && <span className={cn('flex items-center gap-1', overdue ? 'font-medium text-danger' : 'text-muted')}><CalendarClock size={11} aria-hidden /> {overdue ? t('Board.overdue', { date: dueText(task.due_at) }) : t('Board.due', { date: dueText(task.due_at) })}</span>}
            {chat && task.status === 'running' && <span className="text-muted">{t(`Chat.status.${chat.status}`)}</span>}
          </p>
        )}
        <ReviewLine task={task} />
        <WorkWarning task={task} />
      </button>
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline">
          <GitPullRequest size={11} aria-hidden /> {task.source_ref}
        </a>
      )}
    </>
  )
}

/**
 * A card on the board: drag it with the mouse or a finger anywhere, or with the keyboard from its handle
 * (Space to pick up, arrows to move, Space to drop, Escape to cancel). Several at once: select them and
 * use the bar above the board.
 */
export function BoardCard({ task, agent, selected, onSelect, onOpen }: {
  task: Task
  agent?: Agent
  selected: boolean
  onSelect: () => void
  onOpen: () => void
}) {
  const t = useTranslations()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, data: { status: task.status, task } })
  return (
    <article
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      // The whole card answers the mouse and touch (the board's sensors start on mousedown and
      // touchstart, not pointerdown); only its handle answers the keyboard.
      onMouseDown={listeners?.onMouseDown as React.MouseEventHandler<HTMLElement> | undefined}
      onTouchStart={listeners?.onTouchStart as React.TouchEventHandler<HTMLElement> | undefined}
      className={cn('group relative touch-manipulation rounded-lg border bg-surface p-2.5 shadow-xs transition-[border-color,box-shadow] duration-150 hover:shadow-sm', selected ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-muted/40', isDragging && 'opacity-40')}
    >
      <div className="absolute top-1.5 right-1.5 flex items-center gap-0.5">
        <input
          type="checkbox"
          aria-label={t('Board.select', { title: task.title })}
          checked={selected}
          onChange={onSelect}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className={cn('h-3.5 w-3.5', !selected && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}
        />
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          onKeyDown={listeners?.onKeyDown as React.KeyboardEventHandler<HTMLButtonElement> | undefined}
          aria-label={t('Board.drag', { title: task.title })}
          className="cursor-grab rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg focus-visible:text-fg"
        >
          <GripVertical size={14} />
        </button>
      </div>
      <div className="pr-10">
        <CardBody task={task} agent={agent} onOpen={onOpen} />
      </div>
    </article>
  )
}
