import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Download, KeyRound, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { TwoFactorSetup } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useMe } from '@/features/auth/use-auth'
import { useAction } from '@/features/shared/use-action'
import { Badge, Button, CodeInput, PasswordInput } from '@/ui/atoms'
import { Card, CardHeader, Field, PageHeader } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { AccessTokensCard } from './access-tokens-card'
import { useAccountViewModel } from './use-people'
import { PageGuide } from '@/features/shared/page-guide'

/** Your password, two-factor sign-in, and the access tokens your own agent apps use. */
export function SecurityScreen() {
  const t = useTranslations()
  return (
    <>
      <PageHeader guide={<PageGuide page="security" />} title={t('Security.title')} sub={t('Security.sub')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TwoFactorCard />
        <PasswordCard />
        <div className="lg:col-span-2">
          <AccessTokensCard />
        </div>
      </div>
    </>
  )
}

function PasswordCard() {
  const t = useTranslations()
  const vm = useAccountViewModel()
  const empty = { current: '', password: '', again: '' }
  const { register, handleSubmit, reset, getValues, formState: { errors } } = useForm<typeof empty>({ mode: 'onTouched', defaultValues: empty })
  const submit = handleSubmit(async (v) => {
    if ((await vm.update.execute({ password: v.password, current_password: v.current })) !== undefined) reset(empty)
  })
  const pw = { showLabel: t('Auth.showPassword'), hideLabel: t('Auth.hidePassword') }
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><KeyRound size={16} className="text-muted" /> {t('Account.passwordTitle')}</span>} sub={t('Account.passwordSub')} />
      <form onSubmit={submit} className="flex flex-col gap-4 p-4" noValidate>
        <Field label={t('Account.current')} error={errors.current?.message}>
          <PasswordInput autoComplete="current-password" aria-invalid={!!errors.current} {...pw} {...register('current', { required: t('Account.currentError') })} />
        </Field>
        <Field label={t('Account.newPassword')} hint={t('Auth.passwordHint')} error={errors.password?.message}>
          <PasswordInput autoComplete="new-password" aria-invalid={!!errors.password} {...pw} {...register('password', { minLength: { value: 10, message: t('Auth.passwordError') }, required: t('Auth.passwordError'), deps: ['again'] })} />
        </Field>
        <Field label={t('Auth.again')} error={errors.again?.message}>
          <PasswordInput autoComplete="new-password" aria-invalid={!!errors.again} {...pw} {...register('again', { validate: (v) => v === getValues('password') || t('Auth.againError') })} />
        </Field>
        <Button type="submit" variant="primary" className="self-start" loading={vm.update.isRunning}>{t('Account.changePassword')}</Button>
      </form>
    </Card>
  )
}

function TwoFactorCard() {
  const t = useTranslations()
  const { auth } = useRepositories()
  const qc = useQueryClient()
  const me = useMe()
  const status = useQuery({ queryKey: ['auth', '2fa'], queryFn: async () => unwrap(await auth.twoFactor()) })
  const [dialog, setDialog] = useState<'on' | 'off' | 'codes' | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['auth'] })
  const on = status.data?.enabled ?? me?.two_factor ?? false
  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><Smartphone size={16} className="text-muted" /> {t('Security.twoFactor')}</span>}
        sub={t('Security.twoFactorSub')}
        action={<Badge tone={on ? 'green' : 'amber'}>{on ? t('Security.on') : t('Security.off')}</Badge>}
      />
      <div className="flex flex-col gap-3 p-4">
        {on ? (
          <>
            <p className="flex items-start gap-2 text-[13.5px]"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-ok" /> {t('Security.onBody')}</p>
            <p className="text-[12.5px] text-muted">{t('Security.recoveryLeft', { n: status.data?.recovery_left ?? 0 })}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setDialog('codes')}>{t('Security.newCodes')}</Button>
              <Button variant="ghost" onClick={() => setDialog('off')}><ShieldOff size={15} /> {t('Security.turnOff')}</Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13.5px]">{t('Security.offBody')}</p>
            <Button variant="primary" className="self-start" onClick={() => setDialog('on')}>{t('Security.turnOn')}</Button>
          </>
        )}
      </div>
      {dialog === 'on' && <EnableDialog onClose={() => setDialog(null)} onDone={(c) => { setCodes(c); setDialog(null); refresh() }} />}
      {dialog === 'off' && <DisableDialog onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh() }} />}
      {dialog === 'codes' && <NewCodesDialog onClose={() => setDialog(null)} onDone={(c) => { setCodes(c); setDialog(null); refresh() }} />}
      {codes && <RecoveryCodesDialog codes={codes} onClose={() => setCodes(null)} />}
    </Card>
  )
}

/** Password, then scan the QR code, then a code from the app turns it on. */
function EnableDialog({ onClose, onDone }: { onClose: () => void; onDone: (codes: string[]) => void }) {
  const t = useTranslations()
  const { auth } = useRepositories()
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null)
  const { register, control, handleSubmit, formState: { errors } } = useForm<{ password: string; code: string }>({ defaultValues: { password: '', code: '' } })
  const start = useAction(async (pw: string) => unwrap(await auth.startTwoFactor(pw)))
  const enable = useAction(async (c: string) => unwrap(await auth.enableTwoFactor(c)), () => t('Security.turnedOn'))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Security.turnOnTitle')} closeLabel={t('Common.close')}>
      {!setup ? (
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit(async (v) => {
            const r = await start.execute(v.password)
            if (r) setSetup(r)
          })}
        >
          <p className="text-[13px] text-muted">{t('Security.confirmPassword')}</p>
          <Field label={t('Auth.password')} error={errors.password?.message}>
            <PasswordInput autoFocus autoComplete="current-password" aria-invalid={!!errors.password} showLabel={t('Auth.showPassword')} hideLabel={t('Auth.hidePassword')} {...register('password', { required: t('Auth.passwordRequired') })} />
          </Field>
          <DialogFooter>
            <Button onClick={onClose}>{t('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={start.isRunning}>{t('Security.continue')}</Button>
          </DialogFooter>
        </form>
      ) : (
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit(async (v) => {
            const r = await enable.execute(v.code)
            if (r) onDone(r)
          })}
        >
          <p className="text-[13px]">{t('Security.scan')}</p>
          <div className="flex flex-wrap items-center gap-4">
            {setup.qr_svg && (
              <img alt={t('Security.qrAlt')} className="h-44 w-44 rounded-lg border border-line bg-white p-1" src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qr_svg)}`} />
            )}
            <div className="min-w-0 flex-1 text-[12.5px] text-muted">
              <p>{t('Security.cantScan')}</p>
              <code className="mt-1 block font-mono text-[13px] tracking-wider break-all text-fg select-all">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            </div>
          </div>
          <Field label={t('Auth.appCode')} error={errors.code?.message}>
            <Controller control={control} name="code" rules={{ validate: (c) => c.length === 6 || t('Auth.appCodeError') }}
              render={({ field }) => <CodeInput autoFocus aria-invalid={!!errors.code} {...field} onChange={(e) => field.onChange(e.target.value.replace(/\D/g, ''))} />} />
          </Field>
          <DialogFooter>
            <Button onClick={onClose}>{t('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={enable.isRunning}>{t('Security.turnOn')}</Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}

function DisableDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTranslations()
  const { auth } = useRepositories()
  const { register, handleSubmit, formState: { errors } } = useForm<{ password: string; code: string }>({ defaultValues: { password: '', code: '' } })
  const off = useAction(async (password: string, code: string) => unwrap(await auth.disableTwoFactor(password, code.trim())), () => t('Security.turnedOff'))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Security.turnOffTitle')} description={t('Security.turnOffBody')} closeLabel={t('Common.close')}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit(async (v) => {
          if ((await off.execute(v.password, v.code)) !== undefined) onDone()
        })}
      >
        <Field label={t('Auth.password')} error={errors.password?.message}>
          <PasswordInput autoFocus autoComplete="current-password" aria-invalid={!!errors.password} showLabel={t('Auth.showPassword')} hideLabel={t('Auth.hidePassword')} {...register('password', { required: t('Auth.passwordRequired') })} />
        </Field>
        <Field label={t('Security.codeOrRecovery')} error={errors.code?.message}>
          <CodeInput allowText aria-invalid={!!errors.code} {...register('code', { validate: (c) => c.trim().length >= 6 || t('Auth.appCodeError') })} />
        </Field>
        <DialogFooter>
          <Button onClick={onClose}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="danger" loading={off.isRunning}>{t('Security.turnOff')}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

function NewCodesDialog({ onClose, onDone }: { onClose: () => void; onDone: (codes: string[]) => void }) {
  const t = useTranslations()
  const { auth } = useRepositories()
  const { register, handleSubmit, formState: { errors } } = useForm<{ password: string }>({ defaultValues: { password: '' } })
  const make = useAction(async (password: string) => unwrap(await auth.newRecoveryCodes(password)))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Security.newCodes')} description={t('Security.newCodesBody')} closeLabel={t('Common.close')}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit(async (v) => {
          const r = await make.execute(v.password)
          if (r) onDone(r)
        })}
      >
        <Field label={t('Auth.password')} error={errors.password?.message}>
          <PasswordInput autoFocus autoComplete="current-password" aria-invalid={!!errors.password} showLabel={t('Auth.showPassword')} hideLabel={t('Auth.hidePassword')} {...register('password', { required: t('Auth.passwordRequired') })} />
        </Field>
        <DialogFooter>
          <Button onClick={onClose}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={make.isRunning}>{t('Security.makeCodes')}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

/** Shown once: save them somewhere safe. */
function RecoveryCodesDialog({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const t = useTranslations()
  const [copied, setCopied] = useState(false)
  const text = codes.join('\n')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('Security.codesTitle')} description={t('Security.codesBody')} closeLabel={t('Common.close')}>
      <ul aria-label={t('Security.codesTitle')} className="grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-surface-2 p-3 font-mono text-[14px]">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button onClick={async () => { await navigator.clipboard?.writeText(text); setCopied(true) }}><Copy size={14} /> {copied ? t('Invite.copied') : t('Invite.copyShort')}</Button>
        <a
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 font-medium hover:bg-surface-2"
          download="scraptron-recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(text + '\n')}`}
        >
          <Download size={14} /> {t('Security.download')}
        </a>
      </div>
      <DialogFooter><Button variant="primary" onClick={onClose}>{t('Security.saved')}</Button></DialogFooter>
    </Dialog>
  )
}
