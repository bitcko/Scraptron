import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import { PRIORITIES, TASK_KINDS, TASK_STATUSES, type Agent, type Priority, type Project, type Task, type TaskKind, type TaskStatus, type Team } from '@/domain/models'
import { assignableAgents, checkName, criteriaOf, mayHold, quoted, templateOf } from '@/domain/services'
import { Link } from 'react-router-dom'
import { routes } from '@/lib/routes'
import { timeAgo } from '@/ui/format'
import { agentOption } from '@/features/shared/options'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { Button, Input, Textarea } from '@/ui/atoms'
import { Combobox, Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import type { useTaskActions } from '../use-tasks-view-model'
import { WorkWarning } from './task-board'
import { ReviewLine, ReviewPanel } from './review-panel'

interface Values {
  project_id: string
  title: string
  description: string
  status: TaskStatus
  priority: Priority
  assignee_id: string
  kind: TaskKind
  parent_id: string
  acceptance: string
  points: string
  labels: string
  due: string
}

export function TaskFormDialog({ open, onOpenChange, task, projects, teams, agents, defaultProjectId, actions, tasks = [] }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  task?: Task
  projects: readonly Project[]
  teams: readonly Team[]
  agents: readonly Agent[]
  defaultProjectId?: string
  actions: ReturnType<typeof useTaskActions>
  /** The other tasks, for picking an epic or story and listing subtasks. */
  tasks?: readonly Task[]
}) {
  const projectOptions = useProjectOptions()
  const t = useTranslations()
  const confirm = useConfirm()
  const defaults: Values = {
    project_id: task?.project_id ?? defaultProjectId ?? projects[0]?.id ?? '',
    title: task?.title ?? '',
    description: task?.description ?? '',
    status: task?.status ?? 'approved',
    priority: task?.priority ?? 'normal',
    assignee_id: task?.assignee_id ?? '',
    kind: task?.kind ?? 'task',
    parent_id: task?.parent_id ?? '',
    acceptance: task?.acceptance.join('\n') ?? '',
    points: task?.points == null ? '' : String(task.points),
    labels: task?.labels.join(', ') ?? '',
    due: task?.due_at ? task.due_at.slice(0, 10) : '',
  }
  const { register, control, handleSubmit, reset, getValues, setValue, formState: { errors } } = useForm<Values>({ defaultValues: defaults })
  useEffect(() => {
    if (open) reset(defaults)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id])
  const projectId = useWatch({ control, name: 'project_id' })
  const kind = useWatch({ control, name: 'kind' })
  // The project's template offers labels; the ones not on the task yet are one click away.
  const labelsNow = useWatch({ control, name: 'labels' })
  const suggested = (templateOf(projects.find((p) => p.id === projectId)?.template)?.labels ?? []).filter((l) => !labelsNow.split(',').map((x) => x.trim().toLowerCase()).includes(l))
  // What it may belong to: epics for stories and tasks, stories and tasks for subtasks.
  const holders = tasks.filter((x) => x.project_id === projectId && x.id !== task?.id && mayHold(x.kind, kind))
  const steps = task ? tasks.filter((x) => x.parent_id === task.id) : []
  const candidates = assignableAgents(projects.find((p) => p.id === projectId), teams, agents)
  const busy = actions.create.isRunning || actions.update.isRunning

  const submit = handleSubmit(async (v) => {
    const points = v.points.trim() === '' ? null : Number(v.points)
    const body = { title: v.title.trim(), description: v.description, status: v.status, priority: v.priority, assignee_id: v.assignee_id || null, kind: v.kind, parent_id: v.parent_id || null, acceptance: criteriaOf(v.acceptance), points,
      labels: v.labels.split(',').map((l) => l.trim()).filter(Boolean), due_at: v.due ? `${v.due}T12:00:00Z` : null }
    const r = task ? await actions.update.execute(task.id, body) : await actions.create.execute({ ...body, project_id: v.project_id })
    if (r !== undefined) onOpenChange(false)
  })
  const del = async () => {
    if (!task) return
    if (await confirm({ title: t('Tasks.deleteTitle'), body: task.title, confirm: t('Common.delete'), cancel: t('Common.cancel'), danger: true })) {
      if ((await actions.remove.execute(task.id)) !== undefined) onOpenChange(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={task ? t('Tasks.editTitle') : t('Tasks.new')} closeLabel={t('Common.close')} wide>
      {projects.length === 0 ? (
        <p className="text-muted">{t('Tasks.needProject')}</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {!task && (
            <Field label={t('Tasks.project')}>
              <Controller control={control} name="project_id" render={({ field }) => <Combobox {...field} options={projectOptions(projects)} />} />
            </Field>
          )}
          <Field label={t('Tasks.titleField')} error={errors.title?.message}>
            <Input autoFocus placeholder={t('Tasks.titlePlaceholder')} aria-invalid={!!errors.title}
              {...register('title', { validate: (v) => { const k = checkName(v); return k ? t(`Errors.${k}`) : true } })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Tasks.kind')}>
              <Select {...register('kind')}>
                {TASK_KINDS.map((k) => (<option key={k} value={k}>{t(`Kinds.${k}`)}</option>))}
              </Select>
            </Field>
            {kind !== 'epic' && (
              <Field label={t('Tasks.belongsTo')} error={errors.parent_id?.message}>
                <Controller control={control} name="parent_id" rules={{ validate: (v) => getValues('kind') !== 'subtask' || !!v || t('Tasks.belongsToRequired') }} render={({ field }) => (
                  <Combobox {...field} searchable={holders.length > 5} options={[
                    { value: '', label: kind === 'subtask' ? t('Tasks.pickStory') : t('Tasks.noParent') },
                    ...holders.map((x) => ({ value: x.id, label: x.title, hint: t(`Kinds.${x.kind}`) })),
                  ]} />
                )} />
              </Field>
            )}
          </div>
          <Field label={t('Tasks.description')}>
            <Textarea rows={5} {...register('description')} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
            <Field label={t('Tasks.labels')} hint={t('Tasks.labelsHint')}>
              <Input placeholder={t('Tasks.labelsPlaceholder')} {...register('labels')} />
            </Field>
            {suggested.length > 0 && (
              <p className="flex flex-wrap items-center gap-1 text-[12px] text-muted sm:col-span-2">
                {t('Templates.suggested')}
                {suggested.map((l) => (
                  <button key={l} type="button" className="rounded bg-accent-soft px-1.5 font-medium text-accent hover:underline"
                    onClick={() => setValue('labels', [...getValues('labels').split(',').map((x) => x.trim()).filter(Boolean), l].join(', '), { shouldDirty: true })}>
                    {l}
                  </button>
                ))}
              </p>
            )}
            <Field label={t('Tasks.due')}>
              <Input type="date" {...register('due')} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field label={t('Tasks.acceptance')} hint={t('Tasks.acceptanceHint')}>
              <Textarea rows={3} placeholder={t('Tasks.acceptancePlaceholder')} {...register('acceptance')} />
            </Field>
            <Field label={t('Tasks.points')} error={errors.points?.message}>
              <Input type="number" min={0} max={100} aria-invalid={!!errors.points}
                {...register('points', { validate: (v) => v.trim() === '' || (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 100) || t('Tasks.pointsError') })} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Tasks.assignee')}>
              <Controller control={control} name="assignee_id" render={({ field }) => (
                <Combobox {...field} searchable={agents.length > 5} options={[
                  { value: '', label: t('Common.unassigned') },
                  ...candidates.map((a) => agentOption(a, t('Tasks.projectPeople'))),
                  ...agents.filter((a) => !candidates.includes(a)).map((a) => agentOption(a, t('Tasks.otherPeople'))),
                ]} />
              )} />
            </Field>
            <Field label={t('Tasks.status')}>
              <Select {...register('status')}>
                {TASK_STATUSES.map((s) => (<option key={s} value={s}>{t(`Status.${s}`)}</option>))}
              </Select>
            </Field>
            <Field label={t('Tasks.priority')}>
              <Select {...register('priority')}>
                {PRIORITIES.map((s) => (<option key={s} value={s}>{t(`Status.${s}`)}</option>))}
              </Select>
            </Field>
          </div>
          {task && (task.kind === 'story' || task.kind === 'task' || steps.length > 0) && (
            <Steps task={task} steps={steps} actions={actions} />
          )}
          {task && <WorkWarning task={task} className="text-[13px]" />}
          {task && <ReviewLine task={task} className="text-[13px]" />}
          {task?.review_verdict === 'changes' && task.status === 'running' && task.review_note && <p className="whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2 text-[13px]">{task.review_note}</p>}
          {task?.status === 'review' && <ReviewPanel task={task} project={projects.find((p) => p.id === task.project_id)} actions={actions} onDone={() => onOpenChange(false)} />}
          {task && task.waiting_for.length > 0 && <p className="text-[13px] font-medium text-warn">{t('Tasks.waitsFor', { tasks: quoted(task.waiting_for) })}</p>}
          {task && task.chats.length > 0 && (
            <section aria-label={t('Tasks.chats')}>
              <h3 className="mb-1.5 text-[13px] font-semibold">{t('Tasks.chats')}</h3>
              <ul className="flex flex-col gap-1">
                {task.chats.map((c) => (
                  <li key={c.id}>
                    <Link to={routes.agentChat(c.agent_id, task.project_id, c.id)} onClick={() => onOpenChange(false)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-surface-2">
                      <span className="font-medium">{c.agent_name}</span>
                      <span className="text-muted">{t(`Chat.status.${c.status}`)} · {timeAgo(c.created_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <DialogFooter>
            {task && (
              <Button variant="ghost" className="mr-auto text-danger" onClick={del}>
                <Trash2 size={15} /> {t('Common.delete')}
              </Button>
            )}
            <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={busy}>
              {task ? t('Common.save') : t('Common.create')}
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}

/** A story's or task's subtasks, and adding one by name. Not a form: it sits inside the task form. */
function Steps({ task, steps, actions }: { task: Task; steps: readonly Task[]; actions: ReturnType<typeof useTaskActions> }) {
  const t = useTranslations()
  const [title, setTitle] = useState('')
  const add = async () => {
    if (!title.trim()) return
    if ((await actions.create.execute({ project_id: task.project_id, title: title.trim(), kind: 'subtask', parent_id: task.id, status: 'approved' })) !== undefined) setTitle('')
  }
  return (
    <section aria-label={t('Tasks.subtasks')} className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold">
        {t('Tasks.subtasks')}
        {steps.length > 0 && <span className="text-[12px] font-normal text-muted">{t('Tasks.progress', { done: steps.filter((x) => x.status === 'done' || x.status === 'rejected').length, total: steps.length })}</span>}
      </h3>
      {steps.length > 0 && (
        <ul className="flex flex-col gap-1">
          {steps.map((x) => (
            <li key={x.id} className="flex items-center gap-2 rounded-md bg-surface-2 px-2 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{x.title}</span>
              <span className="shrink-0 text-[12px] text-muted">{t(`Status.${x.status}`)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input aria-label={t('Tasks.newSubtask')} placeholder={t('Tasks.newSubtask')} value={title} onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }} />
        <Button onClick={() => void add()} loading={actions.create.isRunning} disabled={!title.trim()}>{t('Tasks.addSubtask')}</Button>
      </div>
    </section>
  )
}
