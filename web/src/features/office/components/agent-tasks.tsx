import { useState } from 'react'
import { ListTodo, Pencil, Play, Server, Trash2, UserMinus } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Task } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { TaskStatusBadge } from '@/features/shared/status'
import { useAction } from '@/features/shared/use-action'
import { Button } from '@/ui/atoms'
import { useConfirm } from '@/ui/organisms/confirm'
import { TaskFormDialog } from '@/features/tasks/components/task-form'
import { useTaskActions } from '@/features/tasks/use-tasks-view-model'
import { useCatalog } from '@/features/shared/use-action'

/** An agent's open tasks in the office panel: status, project, worker, and Start for waiting ones. */
export function AgentTasks({ tasks, showProject, onAssign, scroll = true }: { tasks: readonly Task[]; showProject: boolean; onAssign?: () => void; scroll?: boolean }) {
  const t = useTranslations('Office')
  const { tasks: repo } = useRepositories()
  const start = useAction(async (id: string) => unwrap(await repo.start(id)), (r) => t('startedTask', { title: r.title }))
  const actions = useTaskActions()
  const catalog = useCatalog()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<Task | null>(null)
  const unassign = async (x: Task) => {
    if (await confirm({ title: t('unassignTitle', { title: x.title }), body: t('unassignBody'), confirm: t('unassign'), cancel: t('cancel') })) {
      await actions.update.execute(x.id, { assignee_id: null })
    }
  }
  const remove = async (x: Task) => {
    if (await confirm({ title: t('deleteTitle', { title: x.title }), body: t('deleteBody'), confirm: t('delete'), cancel: t('cancel'), danger: true })) {
      await actions.remove.execute(x.id)
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={scroll ? 'min-h-0 flex-1 overflow-y-auto p-3' : 'p-3'}>
        {tasks.length === 0 ? (
          <p className="flex flex-col items-center gap-2 py-10 text-center text-[13px] text-muted">
            <ListTodo size={26} /> {t('noTasks')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {tasks.map((x) => (
              <li key={x.id} className="rounded-lg border border-line p-3">
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 text-[13.5px] font-medium">{x.title}</p>
                  <TaskStatusBadge status={x.status} />
                </div>
                {x.description && <p className="mt-1 line-clamp-2 text-[12.5px] text-muted">{x.description}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                  {showProject && <span>{x.project_name}</span>}
                  <span className="flex items-center gap-1"><Server size={12} /> {x.worker_name ?? t('anyWorker')}</span>
                  <span className="ml-auto flex items-center gap-0.5">
                    <Button size="icon" variant="ghost" title={t('edit')} aria-label={t('editTask', { title: x.title })} onClick={() => setEditing(x)}><Pencil size={14} /></Button>
                    <Button size="icon" variant="ghost" title={t('unassign')} aria-label={t('unassignTask', { title: x.title })} disabled={x.status === 'running'} onClick={() => unassign(x)}><UserMinus size={14} /></Button>
                    <Button size="icon" variant="ghost" title={t('delete')} aria-label={t('deleteTask', { title: x.title })} disabled={x.status === 'running'} onClick={() => remove(x)}><Trash2 size={14} /></Button>
                    {['approved', 'queued', 'failed'].includes(x.status) && (
                      <Button size="sm" variant="primary" className="ml-1" loading={start.isRunning} onClick={() => start.execute(x.id)}>
                        <Play size={13} /> {t('start')}
                      </Button>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && (
        <TaskFormDialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          task={editing}
          projects={catalog.projects}
          teams={catalog.teams}
          agents={catalog.agents}
          defaultProjectId={editing.project_id}
          actions={actions}
        />
      )}
      {onAssign && (
        <div className="border-t border-line p-3">
          <Button className="w-full" onClick={onAssign}>{t('assignTo')}</Button>
        </div>
      )}
    </div>
  )
}
