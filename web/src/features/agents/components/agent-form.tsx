import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { LOCAL_SERVERS, PERMISSION_MODES, PROVIDERS, TOOL_INFO, type Agent, type AgentInput, type LocalServer, type PermissionMode, type Provider, type Team } from '@/domain/models'
import { checkAgentName, checkColor, checkLocalModel, checkModel, initials, localModels, suggestName, toolModels } from '@/domain/services'
import { ModelSelect } from '@/features/shared/model-select'
import { Button, Input, Textarea, Switch } from '@/ui/atoms'
import { AvatarPicker, CheckList, Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

interface Values {
  name: string
  display_name: string
  avatar: string
  color: string
  role: string
  description: string
  instructions: string
  provider: Provider
  model: string
  permission_mode: PermissionMode
  git_access: boolean
  local: LocalServer
  team_ids: string[]
}

const RUNS_ON: Record<LocalServer, string> = { '': 'runsOnAccount', ollama: 'runsOnOllama', lmstudio: 'runsOnLmstudio' }

/** What git access means on each tool (Codex's sandbox can't push). */
const GIT_HINT = { claude: 'gitAccessHint', codex: 'gitAccessCodex', gemini: 'gitAccessGemini', antigravity: 'gitAccessAntigravity' } as const satisfies Record<Provider, string>

export function AgentFormDialog({ open, onOpenChange, agent, teams, onSubmit, busy, usedNames = [] }: {
  usedNames?: readonly string[]
  open: boolean
  onOpenChange: (o: boolean) => void
  agent?: Agent
  teams: readonly Team[]
  onSubmit: (v: AgentInput) => Promise<unknown>
  busy: boolean
}) {
  const t = useTranslations()
  const defaults: Values = {
    name: agent?.name ?? '',
    display_name: agent?.display_name ?? '',
    avatar: agent?.avatar ?? '',
    color: agent?.color ?? '#6366f1',
    role: agent?.role ?? '',
    description: agent?.description ?? '',
    instructions: agent?.instructions ?? '',
    provider: agent?.provider ?? 'claude',
    model: agent?.model ?? '',
    permission_mode: agent?.permission_mode ?? 'acceptEdits',
    git_access: agent?.git_access ?? false,
    local: agent?.local ?? '',
    team_ids: agent?.team_ids ?? [],
  }
  const { workers } = useRepositories()
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm<Values>({ defaultValues: defaults })
  useEffect(() => {
    if (open) reset(defaults)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agent?.id])
  const v = useWatch({ control }) as Values
  // A tool that can't use a local model server runs on its own account.
  useEffect(() => {
    if (v.local && !TOOL_INFO[v.provider].localModels) setValue('local', '')
  }, [v.provider, v.local, setValue])
  // Another tool or model server: the model picked for the old one means nothing to it.
  const was = useRef({ provider: defaults.provider, local: defaults.local })
  useEffect(() => {
    if (was.current.provider !== v.provider || was.current.local !== v.local) setValue('model', '')
    was.current = { provider: v.provider, local: v.local }
  }, [v.provider, v.local, setValue])
  useEffect(() => {
    if (open) was.current = { provider: defaults.provider, local: defaults.local }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agent?.id])
  const found = v.local ? localModels(ws.data ?? [], v.local) : []
  const offered = v.local ? found.map((m) => m.name) : toolModels(ws.data ?? [], v.provider)
  const rule = (check: (s: string) => string | null) => (s: string) => {
    const k = check(s)
    return k ? t(`Errors.${k}`) : true
  }
  // The model comes from the picker, so it is registered here, with the check of where it runs.
  register('model', { validate: v.local ? rule(checkLocalModel) : rule(checkModel) })
  const pick = (m: string) => setValue('model', m, { shouldDirty: true, shouldValidate: !!errors.model })
  const submit = handleSubmit(async (vals) => {
    const r = await onSubmit({ ...vals, name: vals.name.trim(), display_name: vals.display_name.trim(), model: vals.model.trim() })
    if (r !== undefined) onOpenChange(false)
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={agent ? t('Agents.editTitle') : t('Agents.new')} closeLabel={t('Common.close')} wide>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="flex items-end gap-3">
          <AvatarPicker value={v.avatar} onChange={(a) => setValue('avatar', a, { shouldDirty: true })} color={checkColor(v.color) ? '#6366f1' : v.color} initials={initials(v.display_name || v.name || '?')} />
          <Field label={t('Agents.name')} error={errors.name?.message} className="flex-1">
            <Input autoFocus placeholder={t('Agents.namePlaceholder')} aria-invalid={!!errors.name} {...register('name', { validate: rule(checkAgentName) })} />
          </Field>
          <Field label={t('Agents.color')} error={errors.color?.message} className="w-20">
            <input type="color" className="h-9 w-full cursor-pointer rounded-lg border border-line bg-surface" value={v.color} onChange={(e) => setValue('color', e.target.value)} />
          </Field>
        </div>
        <Field label={t('Agents.displayName')} hint={t('Agents.displayNameHint')}>
          <div className="flex gap-2">
            <Input placeholder="Sara" maxLength={60} {...register('display_name')} />
            <Button onClick={() => setValue('display_name', suggestName(usedNames))}>{t('Agents.suggest')}</Button>
          </div>
        </Field>
        <Field label={t('Agents.role')}>
          <Input placeholder={t('Agents.rolePlaceholder')} {...register('role')} />
        </Field>
        <Field label={t('Agents.description')} hint={t('Agents.descriptionHint')}>
          <Textarea rows={2} {...register('description')} />
        </Field>
        <Field label={t('Agents.instructions')} hint={t('Agents.instructionsHint')}>
          <Textarea rows={6} className="font-mono text-[12.5px]" {...register('instructions')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('Agents.runsOn')} hint={v.local ? t('Agents.localHint') : undefined} className="sm:col-span-3">
            <Select {...register('local')}>
              {LOCAL_SERVERS.filter((l) => !l || TOOL_INFO[v.provider].localModels).map((l) => (<option key={l} value={l}>{t(`Agents.${RUNS_ON[l]}`)}</option>))}
            </Select>
          </Field>
          <Field label={t('Agents.provider')}>
            <Select {...register('provider')}>
              {PROVIDERS.map((p) => (<option key={p} value={p}>{t(`Status.${p}`)}</option>))}
            </Select>
          </Field>
          {v.local ? (
            <Field label={t('Agents.localModel')} hint={found.length ? found.map((m) => t('Agents.localOn', { model: m.name, workers: m.workers.join(', ') })).join(' · ') : t('Agents.noLocalModels')} error={errors.model?.message}>
              <ModelSelect key="local" value={v.model} onChange={pick} models={offered} invalid={!!errors.model} defaultLabel={t('Models.pick')} placeholder="qwen3:8b" />
            </Field>
          ) : (
            <Field label={t('Agents.model')} hint={offered.length ? t('Agents.modelHint') : t('Models.noneFound')} error={errors.model?.message}>
              <ModelSelect key={v.provider} value={v.model} onChange={pick} models={offered} invalid={!!errors.model} placeholder={TOOL_INFO[v.provider].modelExample} />
            </Field>
          )}
          <Field label={t('Agents.permissions')}>
            <Select {...register('permission_mode')}>
              {PERMISSION_MODES.map((m) => (<option key={m} value={m}>{t(`Modes.${m}`)}</option>))}
            </Select>
          </Field>
        </div>
        <p className="-mt-2 text-[12px] text-muted">{t(`Modes.${v.permission_mode}Help`)}</p>
        <div className="flex items-start gap-3 rounded-lg border border-line p-3">
          <Switch checked={v.git_access} onChange={(on) => setValue('git_access', on)} label={t('Agents.gitAccess')} />
          <div className="min-w-0">
            <p className="text-[13.5px] font-medium">{t('Agents.gitAccess')}</p>
            <p className="text-[12px] text-muted">{t(`Agents.${GIT_HINT[v.provider]}`)}</p>
          </div>
        </div>
        <Field label={t('Agents.teams')}>
          <CheckList label={t('Agents.teams')} items={teams} selected={v.team_ids} empty={t('Teams.emptyBody')}
            onToggle={(id, on) => setValue('team_ids', on ? [...v.team_ids, id] : v.team_ids.filter((x) => x !== id))}
            render={(tm) => (<><span className="h-2.5 w-2.5 rounded-full" style={{ background: tm.color }} /><span className="flex-1 text-[13px]">{tm.name}</span></>)} />
        </Field>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Common.saving') : agent ? t('Common.save') : t('Common.create')}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
