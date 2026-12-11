import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import type { Task } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { agentOption } from '@/features/shared/options'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { Button } from '@/ui/atoms'
import { Combobox, PageHeader } from '@/ui/molecules'
import { useTasksViewModel } from '../use-tasks-view-model'
import { KanbanBoard } from './kanban-board'
import { TaskFormDialog } from './task-form'
import { PageGuide } from '@/features/shared/page-guide'

export function TasksScreen() {
  const t = useTranslations('Tasks')
  const projectOptions = useProjectOptions()
  const vm = useTasksViewModel()
  const [open, setOpen] = useState<Task | 'new' | null>(null)
  const actions = { create: vm.create, update: vm.update, remove: vm.remove, move: vm.move, accept: vm.accept, requestChanges: vm.requestChanges, commit: vm.commit, reviewAgain: vm.reviewAgain }

  return (
    <>
      <PageHeader guide={<PageGuide page="tasks" />}
        title={t('title')}
        sub={t('sub')}
        actions={
          <>
            <Combobox aria-label={t('project')} className="w-48" value={vm.filter.project_id ?? ''} onChange={(v) => vm.setFilter({ ...vm.filter, project_id: v || undefined })} options={projectOptions(vm.projects, t('allProjects'))} />
            <Combobox aria-label={t('assignee')} className="w-48" value={vm.filter.assignee_id ?? ''} onChange={(v) => vm.setFilter({ ...vm.filter, assignee_id: v || undefined })} options={[{ value: '', label: t('allAgents') }, ...vm.agents.map((a) => agentOption(a))]} />
            <Button variant="primary" onClick={() => setOpen('new')}>
              <Plus size={16} /> {t('new')}
            </Button>
          </>
        }
      />
      <QueryState skeleton="board" loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <p className="mb-3 text-[13px] text-muted">{t('count', { n: vm.tasks.length })}</p>
        <KanbanBoard tasks={vm.tasks} agents={vm.agents} projects={vm.projects} projectId={vm.filter.project_id} actions={actions} onOpen={setOpen} />
      </QueryState>
      <TaskFormDialog
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        // As it is now: an action in the dialog (commit, ask the reviewer again) changes it.
        task={open && open !== 'new' ? vm.tasks.find((x) => x.id === open.id) ?? open : undefined}
        projects={vm.projects}
        teams={vm.teams}
        agents={vm.agents}
        defaultProjectId={vm.filter.project_id}
        actions={actions}
        tasks={vm.tasks}
      />
    </>
  )
}
