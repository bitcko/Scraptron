import { useMemo, useState, type ReactNode } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronRight, Cpu, FolderKanban, ListTodo, Plus, Search, Server, Sparkles, UserRound } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { PRIORITIES, PROVIDERS, type Agent, type Provider, type Priority, type Project, type Task } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { displayName, isOwnWorker, usableWorkers, workerTools } from '@/domain/services'
import { AgentAvatar, TaskStatusBadge } from '@/features/shared/status'
import { useAction, useCatalog } from '@/features/shared/use-action'
import { cn } from '@/lib/utils'
import { Badge, Button, Input, Textarea } from '@/ui/atoms'
import { Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

type Tool = Provider
const STEPS = ['project', 'worker', 'tool', 'agent', 'task'] as const
type Step = (typeof STEPS)[number]
/** "auto": let Scraptron pick the worker. */
const AUTO = 'auto'


/**
 * Assign work in the order it happens: which project, on which machine, with which tool, by which
 * agent, doing what. Each step only offers what the earlier ones allow.
 */
/** `taskId`: start from an existing task (its project is chosen for you). */
export function AssignWizard({ onClose, projectId: fixedProject, agentId: fixedAgent, task: fixedTask }: { onClose: () => void; projectId?: string; agentId?: string; task?: Task }) {
  const t = useTranslations('Assign')
  const tc = useTranslations()
  const { workers: workersRepo, tasks: tasksRepo } = useRepositories()
  const catalog = useCatalog()
  const workersQ = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workersRepo.list()) })
  const presetAgent = catalog.agents.find((a) => a.id === fixedAgent)

  const [projectId, setProject] = useState<string | null>(fixedTask?.project_id ?? fixedProject ?? null)
  const [workerId, setWorker] = useState<string>(AUTO)
  const [tool, setTool] = useState<Tool | null>(presetAgent?.provider ?? null)
  const [agentId, setAgent] = useState<string | null>(fixedAgent ?? null)
  const [step, setStep] = useState<Step>(fixedTask || fixedProject ? 'worker' : 'project')
  const [existing, setExisting] = useState<string>(fixedTask?.id ?? 'new')
  const [search, setSearch] = useState('')
  type Details = { title: string; description: string; priority: Priority; startNow: boolean }
  const { register, control, handleSubmit, clearErrors, formState: { errors } } = useForm<Details>({ defaultValues: { title: '', description: '', priority: 'normal', startNow: true } })
  const startNow = useWatch({ control, name: 'startNow' })

  const projects = catalog.projects.filter((p) => (p.my_role ?? 'manager') !== 'viewer' && p.status !== 'archived')
  const project = catalog.projects.find((p) => p.id === projectId) ?? null
  const workers = usableWorkers(workersQ.data ?? [], projectId)
  const worker = workers.find((w) => w.id === workerId) ?? null
  const toolsHere: Tool[] = worker ? workerTools(worker) : PROVIDERS.filter((tl) => workers.some((w) => w.online && workerTools(w).includes(tl)))
  const agents = useMemo(() => {
    const list = catalog.agents.filter((a) => !tool || a.provider === tool)
    // Agents on this project first.
    return [...list].sort((a, b) => Number(b.project_ids.includes(projectId ?? '')) - Number(a.project_ids.includes(projectId ?? '')) || a.name.localeCompare(b.name))
  }, [catalog.agents, tool, projectId])
  const agent = catalog.agents.find((a) => a.id === agentId) ?? null
  const openTasks = useQuery({
    queryKey: ['tasks', { project_id: projectId }],
    queryFn: async () => unwrap(await tasksRepo.list({ project_id: projectId! })),
    enabled: !!projectId,
  })
  // Open tasks of the project that aren't running: unassigned first, then this agent's, then others' (reassign).
  const pickable = (openTasks.data ?? [])
    .filter((x) => ['proposed', 'approved', 'queued', 'failed', 'review'].includes(x.status))
    .filter((x) => !search.trim() || x.title.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => rankOf(a, agentId) - rankOf(b, agentId))
  const chosen = (openTasks.data ?? []).find((x) => x.id === existing) ?? (fixedTask?.id === existing ? fixedTask : undefined)

  const save = useAction(
    async ({ title, description, priority, startNow }: Details) => {
      let task: Task
      if (existing === 'new') {
        task = unwrap(await tasksRepo.create({ project_id: projectId!, title: title.trim(), description: description.trim(), priority, assignee_id: agentId, worker_id: workerId === AUTO ? null : workerId, status: 'approved' }))
      } else {
        task = unwrap(await tasksRepo.update(existing, { assignee_id: agentId, worker_id: workerId === AUTO ? null : workerId }))
      }
      if (startNow) task = unwrap(await tasksRepo.start(task.id))
      return task
    },
    (r) => (startNow ? t('started', { title: r.title }) : t('assigned', { title: r.title })),
  )

  const done: Record<Step, boolean> = { project: !!project, worker: true, tool: !!tool, agent: !!agent, task: false }
  const go = (s: Step) => {
    clearErrors()
    setStep(s)
  }
  const next = (from: Step) => go(STEPS[STEPS.indexOf(from) + 1]!)
  const submit = handleSubmit(async (v) => {
    if ((await save.execute(v)) !== undefined) onClose()
  })

  const crumb: Record<Step, ReactNode> = {
    project: project?.name ?? t('project'),
    worker: worker?.name ?? t('autoShort'),
    tool: tool ? t(`tool.${tool}`) : t('tool.label'),
    agent: agent ? displayName(agent) : t('agent'),
    task: existing !== 'new' && chosen ? chosen.title : t('task'),
  }
  const icon: Record<Step, ReactNode> = { project: <FolderKanban size={14} />, worker: <Server size={14} />, tool: <Cpu size={14} />, agent: <UserRound size={14} />, task: <ListTodo size={14} /> }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('title')} description={t('sub')} closeLabel={tc('Common.close')} wide>
      <ol aria-label={t('steps')} className="mb-4 flex flex-wrap items-center gap-1 text-[12.5px]">
        {STEPS.map((s, i) => {
          const reachable = STEPS.slice(0, i).every((p) => done[p])
          return (
            <li key={s} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={13} className="text-muted" />}
              <button
                type="button"
                disabled={!reachable}
                aria-current={step === s ? 'step' : undefined}
                onClick={() => go(s)}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium disabled:cursor-default disabled:opacity-40',
                  step === s ? 'border-accent bg-accent-soft text-accent' : done[s] && s !== 'task' ? 'border-line text-fg' : 'border-line text-muted',
                )}
              >
                {done[s] && step !== s && s !== 'task' ? <Check size={13} className="text-ok" /> : icon[s]} {crumb[s]}
              </button>
            </li>
          )
        })}
      </ol>

      {step === 'project' && (
        <Choices label={t('pickProject')}>
          {projects.map((p: Project) => (
            <Choice key={p.id} selected={p.id === projectId} onClick={() => { setProject(p.id); next('project') }} title={p.name} sub={p.workspace_kind === 'folder' ? p.folder : p.workspace_kind === 'scratch' ? tc('Projects.newFolder') : p.repo_url || t('noRepo')} right={<Badge>{tc(`Roles.${p.my_role ?? 'manager'}`)}</Badge>} />
          ))}
          {!projects.length && <p className="p-3 text-[13px] text-muted">{t('noProjects')}</p>}
        </Choices>
      )}

      {step === 'worker' && (
        <Choices label={t('pickWorker')}>
          <Choice selected={workerId === AUTO} onClick={() => { setWorker(AUTO); next('worker') }} title={t('auto')} sub={t('autoSub')} icon={<Sparkles size={16} className="text-accent" />} />
          {workers.map((w) => {
            const tools = workerTools(w)
            const full = w.running >= w.max_sessions
            const off = !w.online || tools.length === 0
            return (
              <Choice
                key={w.id}
                selected={w.id === workerId}
                disabled={off}
                onClick={() => { setWorker(w.id); if (tool && !tools.includes(tool)) { setTool(null); setAgent(null) } next('worker') }}
                title={w.name}
                sub={[w.online ? t('load', { n: w.running, max: w.max_sessions }) : t('offline'), !isOwnWorker(w) ? t('sharedBy', { name: w.owner_name ?? '?' }) : null].filter(Boolean).join(' · ')}
                icon={<span className={cn('h-2.5 w-2.5 rounded-full', w.online ? (full ? 'bg-warn' : 'bg-ok') : 'bg-muted')} />}
                right={<span className="flex gap-1">{tools.map((tl) => <Badge key={tl} tone="violet">{t(`tool.${tl}`)}</Badge>)}</span>}
              />
            )
          })}
        </Choices>
      )}

      {step === 'tool' && (
        <Choices label={t('pickTool')}>
          {PROVIDERS.map((tl) => {
            // With "Scraptron picks" you can always assign; it starts once a worker with the tool is online.
            const online = toolsHere.includes(tl)
            const ok = online || !worker
            const n = catalog.agents.filter((a) => a.provider === tl).length
            return (
              <Choice
                key={tl}
                selected={tool === tl}
                disabled={!ok}
                onClick={() => { setTool(tl); if (agent && agent.provider !== tl) setAgent(null); next('tool') }}
                title={t(`tool.${tl}`)}
                sub={!ok ? t('notOnWorker', { worker: worker!.name }) : online ? t('agentsWith', { n }) : `${t('agentsWith', { n })}. ${t('noWorkerHasIt')}`}
                icon={<Cpu size={16} className="text-muted" />}
              />
            )
          })}
        </Choices>
      )}

      {step === 'agent' && (
        <Choices label={t('pickAgent')}>
          {agents.map((a: Agent) => (
            <Choice
              key={a.id}
              selected={a.id === agentId}
              onClick={() => { setAgent(a.id); next('agent') }}
              title={displayName(a)}
              sub={[a.display_name ? a.name : null, a.role, a.project_ids.includes(projectId ?? '') ? t('onProject') : null].filter(Boolean).join(' · ')}
              icon={<AgentAvatar agent={a} size={28} />}
              right={a.open_tasks > 0 ? <Badge>{t('openTasks', { n: a.open_tasks })}</Badge> : undefined}
            />
          ))}
          {!agents.length && <p className="p-3 text-[13px] text-muted">{t('noAgents')}</p>}
        </Choices>
      )}

      {step === 'task' && (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div role="radiogroup" aria-label={t('whichTask')} className="flex flex-col gap-1.5">
            <p className="text-[13px] font-medium">{t('whichTask')}</p>
            <Choice selected={existing === 'new'} onClick={() => setExisting('new')} title={t('newTask')} sub={t('newTaskSub')} icon={<Plus size={16} className="text-accent" />} />
            {(openTasks.data ?? []).length > 6 && (
              <label className="relative block">
                <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                <Input aria-label={t('searchTasks')} placeholder={t('searchTasks')} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8" />
              </label>
            )}
            <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
              {pickable.map((x) => (
                <Choice
                  key={x.id}
                  selected={existing === x.id}
                  onClick={() => setExisting(x.id)}
                  title={x.title}
                  sub={x.assignee_id ? (x.assignee_id === agentId ? t('alreadyTheirs') : t('assignedTo', { name: x.assignee_name ?? '?' })) : t('noAgentYet')}
                  icon={<ListTodo size={16} className="text-muted" />}
                  right={<TaskStatusBadge status={x.status} />}
                />
              ))}
              {openTasks.isSuccess && pickable.length === 0 && <p className="px-1 text-[12.5px] text-muted">{search ? t('noMatch') : t('noOpenTasks')}</p>}
            </div>
            {chosen?.assignee_id && chosen.assignee_id !== agentId && (
              <p className="text-[12.5px] text-warn">{t('reassign', { from: chosen.assignee_name ?? '?', to: agent ? displayName(agent) : '?' })}</p>
            )}
          </div>
          {existing === 'new' && (
            <>
              <Field label={t('taskTitle')} error={errors.title?.message}>
                <Input autoFocus aria-invalid={!!errors.title} placeholder={t('titlePlaceholder')} {...register('title', { shouldUnregister: true, validate: (v) => !!v.trim() || t('titleError') })} />
              </Field>
              <Field label={t('details')} hint={t('detailsHint')}>
                <Textarea {...register('description')} />
              </Field>
              <Field label={tc('Tasks.priority')} className="w-40">
                <Select {...register('priority')}>
                  {PRIORITIES.map((p) => <option key={p} value={p}>{tc(`Status.${p}`)}</option>)}
                </Select>
              </Field>
            </>
          )}
          <label className="flex items-center gap-2 text-[13.5px]">
            <input type="checkbox" className="h-4 w-4" {...register('startNow')} />
            {t('startNow', { name: agent ? displayName(agent) : '' })}
          </label>
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-muted">
            {t('summary', { agent: agent ? displayName(agent) : '?', tool: tool ? t(`tool.${tool}`) : '?', worker: worker?.name ?? t('autoShort'), project: project?.name ?? '?' })}
          </p>
          <DialogFooter>
            <Button onClick={onClose}>{tc('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={save.isRunning}>{startNow ? t('assignAndStart') : t('assignOnly')}</Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="listbox" aria-label={label} className="flex max-h-[52vh] flex-col gap-1.5 overflow-y-auto">
      <p className="mb-1 text-[13px] font-medium">{label}</p>
      {children}
    </div>
  )
}

function Choice({ title, sub, icon, right, selected, disabled, onClick }: { title: string; sub?: string; icon?: ReactNode; right?: ReactNode; selected: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        selected ? 'border-accent bg-accent-soft' : 'border-line hover:border-muted/50 hover:bg-surface-2',
      )}
    >
      {icon && <span className="grid w-7 shrink-0 place-items-center">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium">{title}</span>
        {sub && <span className="block truncate text-[12px] text-muted">{sub}</span>}
      </span>
      {right}
      {selected && <Check size={16} className="shrink-0 text-accent" />}
    </button>
  )
}

/** Unassigned tasks first, then this agent's, then everyone else's. */
function rankOf(t: Task, agentId: string | null) {
  return !t.assignee_id ? 0 : t.assignee_id === agentId ? 1 : 2
}
