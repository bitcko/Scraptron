import { X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Agent, Project, Task, TaskStatus } from '@/domain/models'
import { nameWithRole } from '@/domain/services'
import { Button } from '@/ui/atoms'
import { useBoard, lanesOf } from '../use-board'
import type { Actions } from './board-helpers'
import { BoardToolbar } from './board-toolbar'
import { BulkBar } from './board-bulk-bar'
import { ChangesDialog } from './changes-dialog'
import { LaneBoard } from './lane-board'
import { TaskList } from './task-list'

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
    agent: (id) => { const a = byAgent.get(id); return a ? nameWithRole(a) : undefined },
  })

  return (
    <div className="flex flex-col gap-3">
      <BoardToolbar b={b} agents={agents} />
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
