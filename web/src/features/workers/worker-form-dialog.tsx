import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import type { Worker } from '@/domain/models'
import { Button, Input, Switch } from '@/ui/atoms'
import { isOwnWorker } from '@/domain/services'
import { Field } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

/** What the form sets, as typed. */
export interface WorkerValues {
  name: string
  max: number
  idle: number
  notify: boolean
  machine: boolean
  simulators: boolean
}

/** Add a machine, or edit one: its name, how many chats it runs at once, idle stop, notifications and what agents may use there. */
export function WorkerFormDialog({ open, worker, busy, onOpenChange, onSubmit }: {
  open: boolean
  worker?: Worker
  busy: boolean
  onOpenChange: (o: boolean) => void
  onSubmit: (v: WorkerValues) => Promise<unknown>
}) {
  const t = useTranslations()
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm<WorkerValues>({ mode: 'onTouched', defaultValues: { name: '', max: 4, idle: 30, notify: true, machine: true, simulators: false } })
  const [notify, machine, simulators] = useWatch({ control, name: ['notify', 'machine', 'simulators'] })
  // What agents may do on a machine is its owner's to allow; an admin may only take it away.
  const own = !!worker && isOwnWorker(worker)
  useEffect(() => {
    if (open) reset({ name: worker?.name ?? '', max: worker?.max_sessions ?? 4, idle: worker?.idle_minutes ?? 30, notify: worker?.notify ?? true, machine: worker?.allow_machine ?? true, simulators: worker?.allow_simulator_apps ?? false })
  }, [open, worker?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = handleSubmit(async (v) => {
    if ((await onSubmit({ ...v, name: v.name.trim() })) !== undefined) onOpenChange(false)
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={worker ? t('Workers.editTitle', { name: worker.name }) : t('Workers.addTitle')} description={worker ? undefined : t('Workers.addBody')} closeLabel={t('Common.close')}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('Workers.name')} error={errors.name?.message}>
          <Input autoFocus placeholder={t('Workers.namePlaceholder')} aria-invalid={!!errors.name} {...register('name', { validate: (v) => !!v.trim() || t('Workers.nameRequired') })} />
        </Field>
        <Field label={t('Workers.capacityLabel')} hint={t('Workers.capacityHint')} error={errors.max?.message}>
          <Input type="number" min={1} max={64} aria-invalid={!!errors.max} className="w-28"
            {...register('max', { valueAsNumber: true, validate: (n) => (Number.isInteger(n) && n >= 1 && n <= 64) || t('Workers.capacityError') })} />
        </Field>
        {worker && (
          <Field label={t('Workers.idleLabel')} hint={t('Workers.idleHint')} error={errors.idle?.message}>
            <Input type="number" min={0} max={1440} aria-invalid={!!errors.idle} className="w-28"
              {...register('idle', { valueAsNumber: true, validate: (n) => (Number.isInteger(n) && n >= 0 && n <= 1440) || t('Workers.idleError') })} />
          </Field>
        )}
        {worker && <SwitchRow label={t('Workers.notifyLabel')} hint={t('Workers.notifyHint')} checked={notify} onChange={(on) => setValue('notify', on)} />}
        {worker && (own || worker.allow_machine) && <SwitchRow label={t('Workers.machineLabel')} hint={t('Workers.machineHint')} checked={machine} onChange={(on) => setValue('machine', on)} />}
        {worker && worker.os === 'macos' && machine && (own || worker.allow_simulator_apps) && (
          <SwitchRow label={t('Workers.simulatorsLabel')} hint={t('Workers.simulatorsHint')} checked={simulators} onChange={(on) => setValue('simulators', on)} />
        )}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {worker ? t('Common.save') : t('Workers.add')}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

function SwitchRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-line p-3">
      <Switch checked={checked} onChange={onChange} label={label} />
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium">{label}</p>
        <p className="text-[12px] text-muted">{hint}</p>
      </div>
    </div>
  )
}
