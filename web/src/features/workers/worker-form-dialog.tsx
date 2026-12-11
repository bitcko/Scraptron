import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslations } from 'use-intl'
import type { Worker } from '@/domain/models'
import { Button, Input, Switch } from '@/ui/atoms'
import { Field } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

/** Add a machine, or edit one: its name, how many chats it runs at once, idle stop and notifications. */
export function WorkerFormDialog({ open, worker, busy, onOpenChange, onSubmit }: {
  open: boolean
  worker?: Worker
  busy: boolean
  onOpenChange: (o: boolean) => void
  onSubmit: (name: string, max: number, idle: number, notify: boolean) => Promise<unknown>
}) {
  const t = useTranslations()
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm<{ name: string; max: number; idle: number; notify: boolean }>({ mode: 'onTouched', defaultValues: { name: '', max: 4, idle: 30, notify: true } })
  const notify = useWatch({ control, name: 'notify' })
  useEffect(() => {
    if (open) reset({ name: worker?.name ?? '', max: worker?.max_sessions ?? 4, idle: worker?.idle_minutes ?? 30, notify: worker?.notify ?? true })
  }, [open, worker?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = handleSubmit(async (v) => {
    if ((await onSubmit(v.name.trim(), v.max, v.idle, v.notify)) !== undefined) onOpenChange(false)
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
        {worker && (
          <div className="flex items-start gap-3 rounded-lg border border-line p-3">
            <Switch checked={notify} onChange={(on) => setValue('notify', on)} label={t('Workers.notifyLabel')} />
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium">{t('Workers.notifyLabel')}</p>
              <p className="text-[12px] text-muted">{t('Workers.notifyHint')}</p>
            </div>
          </div>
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
