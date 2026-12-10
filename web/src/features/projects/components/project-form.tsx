import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { PROJECT_STATUSES, WORKSPACE_KINDS, type Project, type ProjectInput } from '@/domain/models'
import { checkBranch, checkFolder, checkName, checkRepo, isLocalRepo, templateOf, TEMPLATES, usableWorkers, type TemplateId } from '@/domain/services'
import { toast } from 'sonner'
import { Button, Input, Textarea } from '@/ui/atoms'
import { Combobox, Field, Select } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'
import { RepoStatus } from './repo-status'
import { useRepoCheck } from '../use-repo-check'
import { FolderPicker } from './folder-picker'
import { agentOption } from '@/features/shared/options'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { Link } from 'react-router-dom'
import { routes } from '@/lib/routes'

type Values = Required<Omit<ProjectInput, 'preferred_worker_id' | 'reviewer_id' | 'wip_limits'>> & { preferred_worker_id: string; reviewer_id: string; wip_running: string; wip_review: string }

export function ProjectFormDialog({ open, onOpenChange, project, onSubmit, busy }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  project?: Project
  onSubmit: (v: ProjectInput) => Promise<unknown>
  busy: boolean
}) {
  const t = useTranslations()
  const defaults: Values = {
    name: project?.name ?? '',
    description: project?.description ?? '',
    status: project?.status ?? 'active',
    repo_url: project?.repo_url ?? '',
    default_branch: project?.default_branch ?? 'main',
    workspace_kind: project?.workspace_kind ?? 'git',
    folder: project?.folder ?? '',
    preferred_worker_id: project?.preferred_worker_id ?? '',
    reviewer_id: project?.reviewer_id ?? '',
    wip_running: project ? project.wip_limits.running?.toString() ?? '' : templateOf('software')!.wip.running?.toString() ?? '',
    wip_review: project?.wip_limits.review?.toString() ?? '',
    issue_writeback: project?.issue_writeback ?? false,
    worktrees_in_folder: project?.worktrees_in_folder ?? false,
    template: project?.template ?? 'software',
  }
  const { workers, agents, projects: projectRepo } = useRepositories()
  // A new project starts from a template: its kind of workspace, column limits and suggested agents.
  const [picked, setPicked] = useState<string[]>(() => templateOf('software')!.agents.map((a) => a.name))
  const pickTemplate = (id: TemplateId) => {
    const tpl = templateOf(id)!
    setValue('template', id)
    setValue('workspace_kind', tpl.kind)
    setValue('wip_running', tpl.wip.running?.toString() ?? '')
    setPicked(tpl.agents.map((a) => a.name))
  }
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  const as = useQuery({ queryKey: ['agents'], queryFn: async () => unwrap(await agents.list()), enabled: open })
  const { register, control, handleSubmit, reset, getValues, setValue, formState: { errors } } = useForm<Values>({ defaultValues: defaults })
  const [browsing, setBrowsing] = useState(false)
  const repoCheck = useRepoCheck()
  const confirm = useConfirm()
  const [repo, branch, worker, kind, folder, template] = useWatch({ control, name: ['repo_url', 'default_branch', 'preferred_worker_id', 'workspace_kind', 'folder', 'template'] })
  const git = kind === 'git'
  // Worktrees in the folder only make sense for a repository that is a folder on a machine.
  const localRepo = git && !!repo?.trim() && isLocalRepo(repo)
  // Only machines you may run agents on (yours, or shared with you to run); the one it has now stays listed.
  const runnable = (ws.data ?? []).filter((w) => usableWorkers([w], project?.id ?? null).length > 0 || w.id === project?.preferred_worker_id)
  const checkNow = (again = false) => {
    const v = getValues()
    if (!v.repo_url.trim() || checkRepo(v.repo_url.trim())) return Promise.resolve(null)
    return repoCheck.run({ repo_url: v.repo_url.trim(), branch: v.default_branch.trim() || 'main', worker_id: v.preferred_worker_id || null, project_id: project?.id }, { again })
  }
  // react-hook-form's reset loads the form's own store when the dialog opens (an outside store, so an effect),
  // and the dialog's other state starts over with it.
  /* oxlint-disable react/set-state-in-effect */
  useEffect(() => {
    if (open) {
      reset(defaults)
      repoCheck.reset()
      setBrowsing(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id])
  /* oxlint-enable react/set-state-in-effect */
  const rule = (check: (v: string) => string | null) => (v: string) => {
    const k = check(v)
    return k ? t(`Errors.${k}`) : true
  }
  const submit = handleSubmit(async (v) => {
    // The repository must be reachable from the worker that will run the agents. If not, say so first.
    if (v.workspace_kind === 'git' && v.repo_url.trim()) {
      const key = repoCheck.keyOf({ repo_url: v.repo_url, branch: v.default_branch.trim() || 'main', worker_id: v.preferred_worker_id || null })
      const res = repoCheck.key === key && !repoCheck.loading ? { check: repoCheck.check, error: repoCheck.error } : await checkNow()
      const bad = !res || res.error || !res.check?.info.ok
      if (bad) {
        const where = res?.check?.worker_name ?? t('Repo.theWorker')
        const yes = await confirm({
          title: t('Repo.notFoundTitle'),
          body: res?.check?.info.error ? `${t('Repo.notFound', { worker: where })} ${res.check.info.error} ${t('Repo.saveAnyway')}` : t('Repo.uncheckedBody'),
          confirm: t('Repo.saveAnywayButton'),
          cancel: t('Repo.fix'),
          danger: true,
        })
        if (!yes) return
      }
    }
    const { wip_running, wip_review, ...rest } = v
    const wip_limits: Record<string, number> = { ...(project?.wip_limits ?? {}) }
    for (const [k, x] of [['running', wip_running], ['review', wip_review]] as const) {
      if (x.trim()) wip_limits[k] = Number(x)
      else delete wip_limits[k]
    }
    const r = await onSubmit({ ...rest, template: project ? undefined : v.template, wip_limits, name: v.name.trim(), repo_url: v.repo_url.trim(), default_branch: v.default_branch.trim(), folder: v.workspace_kind === 'folder' ? v.folder.trim() : '', worktrees_in_folder: v.workspace_kind === 'git' && isLocalRepo(v.repo_url) && v.worktrees_in_folder, preferred_worker_id: v.preferred_worker_id || null, reviewer_id: v.reviewer_id || null })
    if (r !== undefined && !project) await addAgents(r as Project, v.template)
    if (r !== undefined) onOpenChange(false)
  })
  /** The template's agents you kept: found by name or made, then put on the new project. */
  const addAgents = async (p: Project, id: string) => {
    const want = (templateOf(id)?.agents ?? []).filter((a) => picked.includes(a.name))
    if (!want.length || !p?.id) return
    const have = await agents.list()
    let n = 0
    for (const a of want) {
      const found = have.ok ? have.value.find((x) => x.name === a.name) : undefined
      const made = found ? { ok: true as const, value: found } : await agents.create({ name: a.name, display_name: a.display_name, role: a.role, description: a.description, instructions: a.instructions, permission_mode: a.permission_mode, git_access: a.git_access })
      if (made.ok && (await projectRepo.setAgent(p.id, made.value.id, true)).ok) n++
    }
    if (n) toast.success(t('Templates.agentsAdded', { n }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={project ? t('Projects.editTitle') : t('Projects.new')} closeLabel={t('Common.close')}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {!project && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium">{t('Templates.startFrom')}</legend>
            <div role="radiogroup" aria-label={t('Templates.startFrom')} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TEMPLATES.map((tpl) => (
                <label key={tpl.id} className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border p-2.5 text-[13px] ${template === tpl.id ? 'border-accent bg-accent-soft/40' : 'border-line'}`}>
                  <span className="flex items-center gap-2 font-medium"><input type="radio" name="template" checked={template === tpl.id} onChange={() => pickTemplate(tpl.id)} /> {t(`Templates.${tpl.id}.name`)}</span>
                  <span className="text-[12px] text-muted">{t(`Templates.${tpl.id}.about`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Field label={t('Projects.name')} error={errors.name?.message}>
          <Input autoFocus placeholder={t('Projects.namePlaceholder')} aria-invalid={!!errors.name} {...register('name', { validate: rule(checkName) })} />
        </Field>
        <Field label={t('Projects.description')}>
          <Textarea placeholder={t('Projects.descriptionPlaceholder')} {...register('description')} />
        </Field>
        <Field label={t('Projects.useGit')} hint={t(`Projects.kindHint.${kind}`)}>
          <Select {...register('workspace_kind', { onChange: () => setBrowsing(false) })}>
            {WORKSPACE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`Projects.kind.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        {git && (
          <Field label={t('Projects.repo')} hint={t('Projects.repoHint')} error={errors.repo_url?.message}>
            <div className="flex gap-2">
              <Input placeholder={t('Projects.repoPlaceholder')} aria-invalid={!!errors.repo_url} {...register('repo_url', { validate: (v) => getValues('workspace_kind') !== 'git' || rule(checkRepo)(v), onBlur: () => void checkNow() })} />
              <Button onClick={() => setBrowsing(!browsing)} aria-expanded={browsing}><FolderOpen size={14} /> {t('Folders.browse')}</Button>
              <Button onClick={() => void checkNow(true)} loading={repoCheck.loading} disabled={!repo?.trim()}>{t('Repo.check')}</Button>
            </div>
          </Field>
        )}
        {kind === 'folder' && (
          <Field label={t('Projects.folder')} hint={t('Projects.folderHint')} error={errors.folder?.message}>
            <div className="flex gap-2">
              <Input placeholder={t('Projects.folderPlaceholder')} aria-invalid={!!errors.folder} {...register('folder', { validate: (v) => getValues('workspace_kind') !== 'folder' || rule(checkFolder)(v) })} />
              <Button onClick={() => setBrowsing(!browsing)} aria-expanded={browsing}><FolderOpen size={14} /> {t('Folders.browse')}</Button>
            </div>
          </Field>
        )}
        {browsing && kind !== 'scratch' && (
          <FolderPicker
            workers={ws.data ?? []}
            workerId={worker || undefined}
            start={(git ? repo : folder)?.trim() || undefined}
            git={git}
            onClose={() => setBrowsing(false)}
            onPick={(path, wid) => {
              setValue(git ? 'repo_url' : 'folder', path, { shouldValidate: true, shouldDirty: true })
              // The folder is on that worker, so its agents should run there.
              setValue('preferred_worker_id', wid, { shouldValidate: true, shouldDirty: true })
              if (!getValues('name').trim()) setValue('name', path.split('/').filter(Boolean).pop() ?? '', { shouldValidate: true, shouldDirty: true })
              setBrowsing(false)
              if (git) void checkNow()
            }}
          />
        )}
        {git && repo?.trim() && repoCheck.key === repoCheck.keyOf({ repo_url: repo, branch: branch?.trim() || 'main', worker_id: worker || null }) && (
          <RepoStatus loading={repoCheck.loading} check={repoCheck.check} error={repoCheck.error} branch={branch || 'main'} />
        )}
        <div className="grid grid-cols-2 gap-3">
          {git && (
            <Field label={t('Projects.branch')} error={errors.default_branch?.message}>
              <Input aria-invalid={!!errors.default_branch} {...register('default_branch', { validate: (v) => getValues('workspace_kind') !== 'git' || rule(checkBranch)(v) })} />
            </Field>
          )}
          <Field label={t('Projects.status')}>
            <Select {...register('status')}>
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`Status.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={git ? t('Projects.worker') : t('Projects.runsOn')} hint={git ? t('Projects.workerHint') : t('Projects.runsOnHint')} error={errors.preferred_worker_id?.message}>
          <Controller control={control} name="preferred_worker_id" rules={{ validate: (v) => getValues('workspace_kind') === 'git' || !!v || t('Projects.runsOnRequired') }} render={({ field }) => (
            <Combobox {...field} aria-invalid={!!errors.preferred_worker_id} options={[
              ...(git ? [{ value: '', label: t('Projects.anyWorker') }] : [{ value: '', label: t('Projects.pickWorker') }]),
              ...runnable.map((w) => ({ value: w.id, label: w.name, hint: w.online ? undefined : t('Workers.offline'), icon: <span aria-hidden className={w.online ? 'h-2 w-2 shrink-0 rounded-full bg-ok' : 'h-2 w-2 shrink-0 rounded-full bg-line-strong'} /> })),
            ]} />
          )} />
        </Field>
        {!git && ws.isSuccess && runnable.length === 0 && (
          <p role="status" className="-mt-2 text-[12px] text-muted">
            {t('Projects.noMachine')} <Link to={routes.workers} className="font-medium text-accent hover:underline">{t('Projects.connectMachine')}</Link>
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          {(['running', 'review'] as const).map((k) => (
            <Field key={k} label={t('Projects.wipLabel', { column: t(`Status.${k}`) })} hint={k === 'running' ? t('Projects.wipHint') : undefined} error={errors[k === 'running' ? 'wip_running' : 'wip_review']?.message}>
              <Input type="number" min={1} max={50} placeholder={t('Projects.wipNone')} className="w-28"
                {...register(k === 'running' ? 'wip_running' : 'wip_review', { validate: (x) => x.trim() === '' || (Number.isInteger(Number(x)) && Number(x) >= 1 && Number(x) <= 50) || t('Projects.wipError') })} />
            </Field>
          ))}
        </div>
        {localRepo && (
          <label className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" {...register('worktrees_in_folder')} />
            <span><span className="font-medium">{t('Projects.inFolder')}</span><span className="block text-[12px] text-muted">{t('Projects.inFolderHint')}</span></span>
          </label>
        )}
        {git && (
          <label className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" {...register('issue_writeback')} />
            <span><span className="font-medium">{t('Projects.writeback')}</span><span className="block text-[12px] text-muted">{t('Projects.writebackHint')}</span></span>
          </label>
        )}
        {!project && (templateOf(template)?.agents.length ?? 0) > 0 && (
          <fieldset aria-label={t('Templates.agents')}>
            <legend className="mb-1 text-[13px] font-medium">{t('Templates.agents')}</legend>
            <p className="mb-1.5 text-[12px] text-muted">{t('Templates.agentsHint')}</p>
            {templateOf(template)!.agents.map((a) => (
              <label key={a.name} className="flex cursor-pointer items-start gap-2 py-0.5 text-[13px]">
                <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" checked={picked.includes(a.name)} onChange={(e) => setPicked(e.target.checked ? [...picked, a.name] : picked.filter((x) => x !== a.name))} />
                <span><span className="font-medium">{a.display_name}</span> <span className="text-muted">· {a.role}: {[a.description, t(`Modes.${a.permission_mode}`), a.git_access ? t('Templates.withGit') : null].filter(Boolean).join(' · ')}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        <Field label={t('Projects.reviewer')} hint={t('Projects.reviewerHint')}>
          <Controller control={control} name="reviewer_id" render={({ field }) => (
            <Combobox {...field} searchable={(as.data?.length ?? 0) > 5} options={[
              { value: '', label: t('Projects.noReviewer') },
              ...(as.data ?? []).map((a) => agentOption(a)),
            ]} />
          )} />
        </Field>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {project ? t('Common.save') : t('Common.create')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
