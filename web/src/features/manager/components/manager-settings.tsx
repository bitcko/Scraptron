import { useEffect, useRef } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { LOCAL_SERVERS, MANAGER_TOOLS, TOOL_INFO, type AssistantKind, type LocalServer, type ManagerTool } from '@/domain/models'
import { checkLocalModel, checkModel, localModels, toolModels } from '@/domain/services'
import { MemoryPanel } from '@/features/memory/memory-panel'
import { useAction } from '@/features/shared/use-action'
import { ModelSelect } from '@/features/shared/model-select'
import { ProviderBadge } from '@/features/shared/status'
import { Button, Input, Textarea } from '@/ui/atoms'
import { Field, LoadingSkeleton, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

const RUNS_ON: Record<LocalServer, string> = { '': 'runsOnAccount', ollama: 'runsOnOllama', lmstudio: 'runsOnLmstudio' }

type Values = { display_name: string; model: string; custom_instructions: string; tool: ManagerTool; local: LocalServer; worker: string }

type DialogProps = { open: boolean; onOpenChange: (o: boolean) => void }

/** Your own CEO Manager's settings (nobody else sees or changes them) and its notes about you. */
export function ManagerSettingsDialog(p: DialogProps) {
  return <AssistantSettingsDialog who="manager" {...p} />
}

/**
 * One of your own assistants' settings: its name, the tool and model it runs on, and your instructions. The
 * manager's also show its notes about you.
 */
export function AssistantSettingsDialog({ who, open, onOpenChange }: DialogProps & { who: AssistantKind }) {
  const t = useTranslations('ManagerSettings')
  const ta = useTranslations('Agents')
  const tm = useTranslations('Models')
  const ts = useTranslations('Status')
  const tc = useTranslations('Common')
  const te = useTranslations('Errors')
  const { manager, workers } = useRepositories()
  const q = useQuery({ queryKey: ['assistant-settings', who], queryFn: async () => unwrap(await manager.settings(who)), enabled: open })
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm<Values>({
    mode: 'onTouched',
    defaultValues: { display_name: '', model: '', custom_instructions: '', tool: 'auto', local: '', worker: 'auto' },
  })
  // Until the saved settings are in the form, a change of tool is theirs arriving, not the person's.
  const loaded = useRef(false)
  useEffect(() => {
    if (q.data && open) {
      reset({ display_name: q.data.display_name, model: q.data.model, custom_instructions: q.data.custom_instructions, tool: q.data.tool, local: q.data.local, worker: q.data.worker })
      loaded.current = true
    }
    if (!open) loaded.current = false
  }, [q.data, open, reset])
  const v = useWatch({ control }) as Values
  const tool = v.tool === 'auto' ? null : v.tool
  // Another tool or model server: the model picked for the old one means nothing to it. Automatic has no model
  // of its own, and only some tools can use a model server.
  const was = useRef({ tool: v.tool, local: v.local })
  useEffect(() => {
    const moved = was.current.tool !== v.tool || was.current.local !== v.local
    was.current = { tool: v.tool, local: v.local }
    if (!loaded.current || !moved) return
    setValue('model', '')
    if (v.local && (!tool || !TOOL_INFO[tool].localModels)) setValue('local', '')
  }, [v.tool, v.local, tool, setValue])
  const all = ws.data ?? []
  // Its tools act as you, so only your own machines; a picked one that is gone still shows until you change it.
  const own = all.filter((w) => w.own ?? w.mine ?? true)
  const picked = v.worker && v.worker !== 'auto' && !own.some((w) => w.id === v.worker) ? v.worker : null
  const found = v.local ? localModels(all, v.local) : []
  const offered = !tool ? [] : v.local ? found.map((m) => m.name) : toolModels(all, tool)
  // The model comes from the picker, so it is registered here, with the check of where it runs.
  register('model', {
    validate: (m) => {
      const k = v.local ? checkLocalModel(m) : checkModel(m)
      return k ? te(k) : true
    },
  })
  const save = useAction(
    async ({ worker, ...vals }: Values) =>
      unwrap(await manager.updateSettings({ ...vals, display_name: vals.display_name.trim(), model: vals.model.trim(), ...(who === 'manager' ? { worker } : {}) }, who)),
    () => t(`${who}.saved`),
  )
  const runsOn = q.data?.runs_on ?? ''
  const name = t(`${who}.who`)
  const status = q.data && q.data.tool !== 'auto' && !runsOn ? t('runsOnMissing', { tool: ts(q.data.tool), who: name }) : runsOn ? t('runsOnNow', { tool: ts(runsOn) }) : t('runsOnNone', { who: name })
  const modelHint = !tool
    ? t('modelAutoHint')
    : v.local
      ? found.length ? found.map((m) => ta('localOn', { model: m.name, workers: m.workers.join(', ') })).join(' · ') : ta('noLocalModels')
      : offered.length ? t('modelHint') : tm('noneFound')

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t(`${who}.title`)} description={t(`${who}.sub`)} closeLabel={tc('close')} wide>
      {!q.data ? (
        <LoadingSkeleton variant="form" label={tc('loading')} />
      ) : (
        <div className="flex flex-col gap-5">
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={handleSubmit(async (vals) => {
              await save.execute(vals)
            })}
          >
            <div className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 p-3 text-[13px]" role="status">
              {runsOn && <ProviderBadge provider={runsOn} local={q.data.local} />}
              <p className="text-muted">{status}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('name')} className="sm:col-span-2">
                <Input placeholder={name.charAt(0).toUpperCase() + name.slice(1)} {...register('display_name')} />
              </Field>
              {who === 'manager' ? (
                <Field label={t('worker')} hint={t('workerHint')} className="sm:col-span-2">
                  <Select {...register('worker')}>
                    <option value="auto">{t('workerAuto')}</option>
                    {own.map((w) => (<option key={w.id} value={w.id}>{w.online ? w.name : t('workerOffline', { name: w.name })}</option>))}
                    {picked && <option value={picked}>{t('workerGone')}</option>}
                  </Select>
                </Field>
              ) : (
                <p className="text-[13px] text-muted sm:col-span-2">{t('projectWorker', { who: name })}</p>
              )}
              <Field label={t('tool')} hint={t('toolHint', { who: name })} className="sm:col-span-2">
                <Select {...register('tool')}>
                  {MANAGER_TOOLS.filter((m) => m === 'auto' || TOOL_INFO[m].assistants).map((m) => (<option key={m} value={m}>{m === 'auto' ? t('toolAuto') : ts(m)}</option>))}
                </Select>
              </Field>
              {tool && TOOL_INFO[tool].localModels && (
                <Field label={t('modelSource')} hint={v.local ? ta('localHint') : undefined}>
                  <Select {...register('local')}>
                    {LOCAL_SERVERS.map((l) => (<option key={l} value={l}>{ta(RUNS_ON[l])}</option>))}
                  </Select>
                </Field>
              )}
              <Field label={v.local ? ta('localModel') : t('model')} hint={modelHint} error={errors.model?.message}>
                <ModelSelect
                  key={`${v.tool}-${v.local}`}
                  value={v.model}
                  onChange={(m) => setValue('model', m, { shouldDirty: true, shouldValidate: !!errors.model })}
                  models={offered}
                  invalid={!!errors.model}
                  disabled={!tool}
                  defaultLabel={v.local ? tm('pick') : undefined}
                  placeholder={v.local ? 'qwen3:8b' : tool ? TOOL_INFO[tool].modelExample : undefined}
                />
              </Field>
            </div>
            <Field label={t('instructions')} hint={t('instructionsHint', { who: name })}>
              <Textarea rows={4} placeholder={t(`${who}.instructionsPlaceholder`)} {...register('custom_instructions')} />
            </Field>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>{tc('cancel')}</Button>
              <Button type="submit" variant="primary" loading={save.isRunning}>{tc('save')}</Button>
            </DialogFooter>
          </form>
          {who === 'manager' && <section aria-label={t('notesTitle')} className="overflow-hidden rounded-xl border border-line">
            <div className="border-b border-line px-4 py-2.5">
              <p className="text-[14px] font-semibold">{t('notesTitle')}</p>
              <p className="text-[12.5px] text-muted">{t('notesSub')}</p>
            </div>
            <MemoryPanel filter={{ manager: true }} targets={[{ key: 'manager', label: t('notesTitle'), filter: { manager: true } }]} empty={t('notesEmpty')} />
          </section>}
        </div>
      )}
    </Dialog>
  )
}
