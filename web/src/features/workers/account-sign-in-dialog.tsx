import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { CircleCheck, ExternalLink } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { ACCOUNT_PROVIDERS, type Provider, type Worker, type WorkerAccount } from '@/domain/models'
import { Button, Input, Spinner } from '@/ui/atoms'
import { buttonLook } from '@/ui/atoms/button-look'
import { Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useAccountSignIn } from './use-accounts'

type Values = { tool: Provider; label: string; apiKey: string }

/**
 * Signs a tool on `worker` in to another account: the tool's own sign-in runs there, its page opens here, and
 * The code Claude Code's or Antigravity CLI's page shows goes back to it. `again`: an account that exists already, signing in once more.
 */
export function AccountSignInDialog({ worker, again, open, onOpenChange }: { worker: Worker; again?: WorkerAccount; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('Accounts')
  const tw = useTranslations('Workers')
  const tc = useTranslations('Common')
  const [id, setId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codeMissing, setCodeMissing] = useState(false)
  const flow = useAccountSignIn(worker.id, id)
  const { register, control, handleSubmit, reset, getValues, formState: { errors } } = useForm<Values>({ mode: 'onTouched', defaultValues: { tool: 'claude', label: '', apiKey: '' } })
  const tool = useWatch({ control, name: 'tool' })
  useEffect(() => {
    // A dialog opened again starts over (react-hook-form keeps its own state).
    if (open) reset({ tool: again?.tool ?? 'claude', label: again?.label ?? '', apiKey: '' })
  }, [open, again?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const close = (o: boolean) => {
    if (!o) {
      setId(null)
      setCode('')
      setCodeMissing(false)
    }
    onOpenChange(o)
  }
  const start = handleSubmit(async (v) => {
    const apiKey = v.tool === 'gemini' ? v.apiKey.trim() : undefined
    const a = again ? await flow.again.execute(again.id, apiKey) : await flow.add.execute({ tool: v.tool, label: v.label.trim(), apiKey })
    if (a) setId(a.id)
  })
  const a = flow.account
  const prompt = flow.prompt
  return (
    <Dialog open={open} onOpenChange={close} title={t('title')} description={t('body', { name: worker.name })} closeLabel={tc('close')}>
      {!a ? (
        <form onSubmit={start} className="flex flex-col gap-4" noValidate>
          {again ? (
            <p className="text-[13px]">{t('againFor', { label: again.label, tool: tw(`tool.${again.tool}`) })}</p>
          ) : (
            <>
              <Field label={t('tool')}>
                <Select {...register('tool')}>
                  {ACCOUNT_PROVIDERS.filter((p) => !!worker.tools[p]).map((p) => (
                    <option key={p} value={p}>{tw(`tool.${p}`)}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t('name')} hint={t('nameHint')} error={errors.label?.message}>
                <Input autoFocus placeholder={t('namePlaceholder')} aria-invalid={!!errors.label} {...register('label', { validate: (v) => !!v.trim() || t('nameRequired') })} />
              </Field>
            </>
          )}
          {tool === 'gemini' && (
            <Field label={t('apiKey')} hint={t('apiKeyHint')} error={errors.apiKey?.message}>
              <Input type="password" autoComplete="off" aria-invalid={!!errors.apiKey} {...register('apiKey', { validate: (v) => getValues('tool') !== 'gemini' || !!v.trim() || t('apiKeyRequired') })} />
            </Field>
          )}
          <DialogFooter>
            <Button onClick={() => close(false)}>{tc('cancel')}</Button>
            <Button type="submit" variant="primary" loading={flow.add.isRunning || flow.again.isRunning}>{t('start')}</Button>
          </DialogFooter>
        </form>
      ) : a.status === 'ready' ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-[13.5px]"><CircleCheck size={16} className="text-ok" /> {a.email ? t('signedInAs', { email: a.email }) : t('signedIn')}</p>
          <DialogFooter>
            <Button variant="primary" onClick={() => close(false)}>{t('done')}</Button>
          </DialogFooter>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {prompt?.error ? (
            <p role="alert" className="text-[13px] text-danger">{prompt.error}</p>
          ) : a.status !== 'signing_in' ? (
            <p role="alert" className="text-[13px] text-danger">{t('failed')}</p>
          ) : !prompt?.url ? (
            <p className="flex items-center gap-2 text-[13px] text-muted"><Spinner label={t('waiting', { name: worker.name })} /> {t('waiting', { name: worker.name })}</p>
          ) : (
            <>
              <a href={prompt.url} target="_blank" rel="noreferrer noopener" className={buttonLook({ variant: 'primary', className: 'w-fit' })}>
                <ExternalLink size={15} /> {t('open')}
              </a>
              <p className="text-[12px] text-muted">{t('privateHint')}</p>
              {prompt.code ? (
                <div className="flex flex-col gap-1">
                  <p className="text-[13px]">{t('enterCode')}</p>
                  <code className="w-fit rounded-lg bg-surface-2 px-3 py-2 font-mono text-[18px] tracking-widest">{prompt.code}</code>
                  <p className="text-[12px] text-muted">{t('waitingDone')}</p>
                </div>
              ) : (
                <form
                  className="flex flex-col gap-3"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    setCodeMissing(!code.trim())
                    if (code.trim()) await flow.sendCode.execute(a.id, code.trim())
                  }}
                >
                  <Field label={t('code')} hint={t('codeHint')} error={codeMissing && !code.trim() ? t('codeRequired') : undefined}>
                    <Input value={code} autoComplete="off" aria-invalid={codeMissing && !code.trim()} onChange={(e) => setCode(e.target.value)} className="font-mono" />
                  </Field>
                  <Button type="submit" variant="primary" className="w-fit" loading={flow.sendCode.isRunning}>{t('sendCode')}</Button>
                </form>
              )}
            </>
          )}
          <DialogFooter>
            <Button onClick={() => close(false)}>{tc('close')}</Button>
          </DialogFooter>
        </div>
      )}
    </Dialog>
  )
}
