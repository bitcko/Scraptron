import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Priority, Task } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** What the assign wizard saves: a new task (`existing` is 'new') or an existing one, given to an agent on a worker. */
export interface AssignInput {
  existing: string
  projectId: string
  agentId: string | null
  /** null: Scraptron picks the worker. */
  workerId: string | null
  title: string
  description: string
  priority: Priority
  startNow: boolean
}

/**
 * The assign wizard's data: the workers, the chosen project's tasks, and saving the assignment (and starting
 * it when `startNow`, which also picks the success message).
 */
export function useAssignWizard(projectId: string | null, startNow: boolean) {
  const { workers, tasks } = useRepositories()
  const t = useTranslations('Assign')
  const workersQ = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()) })
  const openTasks = useQuery({
    queryKey: ['tasks', { project_id: projectId }],
    queryFn: async () => unwrap(await tasks.list({ project_id: projectId! })),
    enabled: !!projectId,
  })
  const save = useAction(
    async (i: AssignInput) => {
      let task: Task
      if (i.existing === 'new') {
        task = unwrap(await tasks.create({ project_id: i.projectId, title: i.title.trim(), description: i.description.trim(), priority: i.priority, assignee_id: i.agentId, worker_id: i.workerId, status: 'approved' }))
      } else {
        task = unwrap(await tasks.update(i.existing, { assignee_id: i.agentId, worker_id: i.workerId }))
      }
      if (i.startNow) task = unwrap(await tasks.start(task.id))
      return task
    },
    (r) => (startNow ? t('started', { title: r.title }) : t('assigned', { title: r.title })),
  )
  return { workers: workersQ.data, openTasks, save } as const
}
