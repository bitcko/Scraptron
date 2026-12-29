import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { checkEmail } from '@/domain/services'
import { Mail, Pencil, Trash2, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { PERMISSION_MODES, PROVIDERS, TOOL_INFO, type NewInvite, type Project, type Share, type ShareInput, type ShareRow, type Worker } from '@/domain/models'
import { Badge, Button, Input } from '@/ui/atoms'
import { Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { InviteLink } from './invite-link'
import { useSharesViewModel } from './use-people'
import { useShareSummary } from './use-share-summary'

const DEFAULT: ShareInput = { access: 'run', providers: PROVIDERS.filter((p) => TOOL_INFO[p].expected), max_permission_mode: 'acceptEdits', project_ids: null, max_sessions: 2, allow_git: false, allow_mcp: false, allow_machine: false }

/** One line saying what a share allows, with its monthly caps: to its person ("You may…"), or about `who` to the owner. */
export function ShareSummary({ share, who }: { share: Share; who?: string }) {
  return <>{useShareSummary()(share, who)}</>
}

/** The owner shares a worker: who may use it (and how), open invites, and inviting someone. */
export function ShareDialog({ worker, projects, onOpenChange }: { worker: Worker | null; projects: readonly Project[]; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations()
  const vm = useSharesViewModel(worker?.id ?? null)
  const confirm = useConfirm()
  const [editing, setEditing] = useState<ShareRow | 'new' | null>(null)
  const [made, setMade] = useState<NewInvite | null>(null)
  // Another machine: start over.
  const [forWorker, setForWorker] = useState(worker?.id)
  if (forWorker !== worker?.id) {
    setForWorker(worker?.id)
    setEditing(null)
    setMade(null)
  }
  if (!worker) return null

  const revoke = async (r: ShareRow) => {
    const yes = await confirm({ title: t('Share.revokeTitle', { name: r.name }), body: t('Share.revokeBody'), confirm: t('Share.revoke'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.remove.execute(r.user_id)
  }

  return (
    <Dialog open onOpenChange={onOpenChange} title={t('Share.title', { name: worker.name })} description={t('Share.sub')} closeLabel={t('Common.close')} wide>
      {made ? (
        <>
          <InviteLink path={made.path} email={made.invite.email} />
          <DialogFooter><Button variant="primary" onClick={() => setMade(null)}>{t('Workers.done')}</Button></DialogFooter>
        </>
      ) : editing ? (
        <ShareForm
          initial={editing === 'new' ? null : editing}
          projects={projects}
          busy={vm.invite.isRunning || vm.update.isRunning}
          onCancel={() => setEditing(null)}
          onSubmit={async (email, s) => {
            if (editing === 'new') {
              const r = await vm.invite.execute(email, s)
              if (r) {
                setEditing(null)
                setMade(r)
              }
            } else if ((await vm.update.execute(editing.user_id, s)) !== undefined) setEditing(null)
          }}
        />
      ) : (
        <>
          <ul className="divide-y divide-line rounded-lg border border-line text-[13px]">
            {vm.data?.shares.map((r) => (
              <li key={r.user_id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p><span className="font-medium">{r.name}</span> <span className="text-muted">{r.email}</span></p>
                  <p className="text-[12px] text-muted"><ShareSummary share={r} who={r.name} />{r.running > 0 && ` · ${t('Share.running', { n: r.running })}`}</p>
                  <p className="text-[12px] text-muted">{t('Share.used', { turns: r.turns_used, hours: Math.round(r.hours_used * 10) / 10 })}</p>
                </div>
                <Button size="sm" variant="ghost" aria-label={t('Share.editLabel', { name: r.name })} onClick={() => setEditing(r)}><Pencil size={14} /></Button>
                <Button size="sm" variant="ghost" aria-label={t('Share.revokeLabel', { name: r.name })} onClick={() => revoke(r)}><Trash2 size={14} /></Button>
              </li>
            ))}
            {vm.data?.invites.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-3 py-2.5 text-muted">
                <Mail size={14} />
                <span className="flex-1">{t('Share.invited', { email: i.email })}</span>
                <Button size="sm" variant="ghost" aria-label={t('Share.cancelInvite', { email: i.email })} onClick={() => vm.cancel.execute(i.id)}><X size={14} /></Button>
              </li>
            ))}
            {vm.data && !vm.data.shares.length && !vm.data.invites.length && <li className="px-3 py-3 text-muted">{t('Share.none')}</li>}
          </ul>
          <p className="mt-3 text-[12px] text-muted">{t('Share.loginsNote')}</p>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>{t('Common.close')}</Button>
            <Button variant="primary" onClick={() => setEditing('new')}>{t('Share.invite')}</Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  )
}

interface ShareValues {
  email: string
  access: 'view' | 'run'
  providers: string[]
  max_permission_mode: string
  max_sessions: number
  allow_git: boolean
  allow_mcp: boolean
  allow_machine: boolean
  /** Monthly caps as typed: empty is no cap. */
  cap_turns: string
  cap_hours: string
  /** "any" project, or only the ones ticked in `project_ids`. */
  scope: 'any' | 'some'
  project_ids: string[]
}

function ShareForm({ initial, projects, busy, onCancel, onSubmit }: {
  initial: ShareRow | null
  projects: readonly Project[]
  busy: boolean
  onCancel: () => void
  onSubmit: (email: string, s: ShareInput) => Promise<void>
}) {
  const t = useTranslations()
  const start = initial ?? DEFAULT
  const { register, control, handleSubmit, formState: { errors } } = useForm<ShareValues>({
    mode: 'onTouched',
    defaultValues: {
      email: '', access: start.access, providers: [...start.providers], max_permission_mode: start.max_permission_mode, max_sessions: start.max_sessions,
      allow_git: start.allow_git, allow_mcp: start.allow_mcp ?? false, allow_machine: start.allow_machine ?? false, scope: start.project_ids === null ? 'any' : 'some', project_ids: [...(start.project_ids ?? [])],
      cap_turns: start.cap_turns?.toString() ?? '', cap_hours: start.cap_hours?.toString() ?? '',
    },
  })
  const [access, scope] = useWatch({ control, name: ['access', 'scope'] })
  const submit = handleSubmit(async (v) => {
    await onSubmit(v.email.trim(), {
      access: v.access, providers: v.providers, max_permission_mode: v.max_permission_mode, max_sessions: v.max_sessions, allow_git: v.allow_git, allow_mcp: v.allow_mcp, allow_machine: v.allow_machine,
      project_ids: v.scope === 'any' ? null : v.project_ids,
      cap_turns: v.cap_turns.trim() ? Number(v.cap_turns) : null, cap_hours: v.cap_hours.trim() ? Number(v.cap_hours) : null,
    })
  })
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {initial ? (
        <p className="text-[13px]"><span className="font-medium">{initial.name}</span> <span className="text-muted">{initial.email}</span></p>
      ) : (
        <Field label={t('Auth.email')} error={errors.email?.message}>
          <Input autoFocus type="email" placeholder="sara@example.com" aria-invalid={!!errors.email} {...register('email', { validate: (v) => !checkEmail(v) || t('Errors.email') })} />
        </Field>
      )}
      <Field label={t('Share.access')}>
        <Select {...register('access')}>
          <option value="run">{t('Share.accessRun')}</option>
          <option value="view">{t('Share.accessView')}</option>
        </Select>
      </Field>
      {access === 'run' && (
        <>
          <fieldset className="flex flex-col gap-1.5" aria-invalid={!!errors.providers || undefined}>
            <legend className="mb-1 text-[12.5px] font-medium">{t('Share.tools')}</legend>
            {PROVIDERS.map((p) => (
              <label key={p} className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" value={p} className="h-4 w-4 accent-[var(--accent)]"
                  {...register('providers', { validate: (v, all) => all.access !== 'run' || v.length > 0 || t('Share.toolsError') })} />
                {t(`Share.tool.${p}`)}
              </label>
            ))}
            {errors.providers && <span role="alert" className="text-[12px] text-danger">{errors.providers.message}</span>}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Share.maxMode')} hint={t('Share.maxModeHint')}>
              <Select {...register('max_permission_mode')}>
                {PERMISSION_MODES.map((m) => <option key={m} value={m}>{t(`Share.mode.${m}`)}</option>)}
              </Select>
            </Field>
            <Field label={t('Share.maxSessions')} error={errors.max_sessions?.message}>
              <Input type="number" min={1} max={64} aria-invalid={!!errors.max_sessions}
                {...register('max_sessions', { valueAsNumber: true, validate: (n) => (Number.isInteger(n) && n >= 1 && n <= 64) || t('Workers.capacityError') })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(['cap_turns', 'cap_hours'] as const).map((k) => {
              const max = k === 'cap_turns' ? 100000 : 744
              return (
                <Field key={k} label={t(`Share.${k}`)} hint={k === 'cap_turns' ? t('Share.capHint') : undefined} error={errors[k]?.message}>
                  <Input type="number" min={1} max={max} placeholder={t('Share.noCap')} aria-invalid={!!errors[k]}
                    {...register(k, { validate: (x) => x.trim() === '' || (Number.isInteger(Number(x)) && Number(x) >= 1 && Number(x) <= max) || t('Share.capError', { max }) })} />
                </Field>
              )
            })}
          </div>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" {...register('allow_git')} />
            <span>{t('Share.allowGit')}<span className="block text-[12px] text-muted">{t('Share.allowGitHint')}</span></span>
          </label>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" {...register('allow_mcp')} />
            <span>{t('Share.allowMcp')}<span className="block text-[12px] text-muted">{t('Share.allowMcpHint')}</span></span>
          </label>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" {...register('allow_machine')} />
            <span>{t('Share.allowMachine')}<span className="block text-[12px] text-muted">{t('Share.allowMachineHint')}</span></span>
          </label>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-[12.5px] font-medium">{t('Share.projects')}</legend>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="radio" value="any" {...register('scope')} /> {t('Share.anyProject')}
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="radio" value="some" {...register('scope')} /> {t('Share.onlyThese')}
            </label>
            {scope === 'some' && (
              <div className="ml-6 flex flex-col gap-1">
                {projects.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" value={p.id} className="h-4 w-4 accent-[var(--accent)]" {...register('project_ids')} />
                    {p.name}
                  </label>
                ))}
                {!projects.length && <span className="text-[12px] text-muted">{t('Share.noProjects')}</span>}
              </div>
            )}
          </fieldset>
        </>
      )}
      <DialogFooter>
        <Button onClick={onCancel}>{t('Common.cancel')}</Button>
        <Button type="submit" variant="primary" loading={busy}>{initial ? t('Common.save') : t('People.makeLink')}</Button>
      </DialogFooter>
    </form>
  )
}

/** Whose machine it is: shared with how many, shared by whom, or (an admin's view) whose it is. */
export function SharedBadge({ worker }: { worker: Worker }) {
  const t = useTranslations('Share')
  if (worker.mine !== false && worker.own === false) return <Badge tone="slate">{t('ownedBy', { name: worker.owner_name ?? '?' })}</Badge>
  if (worker.mine !== false) return worker.shared_with ? <Badge tone="slate">{t('sharedWith', { n: worker.shared_with })}</Badge> : null
  return <Badge tone="violet">{t('sharedBy', { name: worker.owner_name ?? '?' })}</Badge>
}
