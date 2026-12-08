import { useState, type ReactNode } from 'react'
import { Controller, useForm, type UseFormReturn } from 'react-hook-form'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, ShieldCheck, TriangleAlert } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { ShareSchema } from '@/domain/models'
import { useShareSummary } from '@/features/people/use-share-summary'
import { unwrap } from '@/domain/result'
import { checkEmail } from '@/domain/services'
import { routes } from '@/lib/routes'
import { Button, CodeInput, Input, PasswordInput, Spinner } from '@/ui/atoms'
import { errorMessage } from '@/ui/error-message'
import { Card, Field } from '@/ui/molecules'
import { Logo } from '@/ui/logo'
import workshop from '@/assets/orbital-workshop.webp'
import { useAuthActions, useAuthStatus } from './use-auth'

function AuthCard({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  const t = useTranslations('Common')
  return (
    <div className="grid min-h-full bg-bg lg:grid-cols-[minmax(0,1fr)_minmax(420px,34%)]">
      <aside className="relative hidden overflow-hidden bg-[#12122a] lg:block">
        <img src={workshop} alt={t('workshopAlt')} loading="lazy" className="absolute inset-x-0 bottom-[6%] w-full [mask-image:linear-gradient(to_bottom,transparent,black_14%,black_88%,transparent),linear-gradient(to_right,transparent,black_8%,black_94%,transparent)] [mask-composite:intersect]" />
        <p className="absolute top-[8%] left-12 max-w-[18ch] font-[family-name:var(--display)] text-[clamp(24px,2.6vw,40px)] leading-[1.1] font-semibold tracking-[-0.025em] text-balance text-[#f1f2fa]">{t('tagline')}</p>
      </aside>
      <div className="grid place-items-center px-4 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex justify-center"><Logo size={36} /></div>
          <Card className="p-6 shadow-lg">
            <h1 className="text-[19px] font-semibold tracking-[-0.02em]">{title}</h1>
            {sub && <p className="mt-1 text-[13px] text-muted">{sub}</p>}
            <div className="mt-5">{children}</div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function FormError({ error }: { error: unknown }) {
  const t = useTranslations()
  if (!error) return null
  return (
    <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-2.5 text-[13px] text-danger">
      <TriangleAlert size={15} className="mt-0.5 shrink-0" /> {errorMessage(error, t)}
    </p>
  )
}

const EMAIL = { test: (v: string) => checkEmail(v) === null }

interface NewAccount {
  setup_code: string
  email: string
  name: string
  password: string
  again: string
}

/** One form for setup, invites and resets; each screen shows the fields it needs, and only those are checked. */
function useNewAccountForm() {
  return useForm<NewAccount>({ mode: 'onTouched', defaultValues: { setup_code: '', email: '', name: '', password: '', again: '' } })
}

function PasswordFields({ form, autoFocus, label }: { form: UseFormReturn<NewAccount>; autoFocus?: boolean; label?: string }) {
  const t = useTranslations('Auth')
  const { register, getValues, formState: { errors } } = form
  return (
    <>
      <Field label={label ?? t('password')} hint={t('passwordHint')} error={errors.password?.message}>
        <PasswordInput autoFocus={autoFocus} autoComplete="new-password" aria-invalid={!!errors.password} showLabel={t('showPassword')} hideLabel={t('hidePassword')}
          {...register('password', { minLength: { value: 10, message: t('passwordError') }, required: t('passwordError'), deps: ['again'] })} />
      </Field>
      <Field label={t('again')} error={errors.again?.message}>
        <PasswordInput autoComplete="new-password" aria-invalid={!!errors.again} showLabel={t('showPassword')} hideLabel={t('hidePassword')}
          {...register('again', { validate: (v) => v === getValues('password') || t('againError') })} />
      </Field>
    </>
  )
}

function NameField({ form }: { form: UseFormReturn<NewAccount> }) {
  const t = useTranslations('Auth')
  const { register, formState: { errors } } = form
  return (
    <Field label={t('name')} error={errors.name?.message}>
      <Input autoComplete="name" aria-invalid={!!errors.name} {...register('name', { validate: (v) => !!v.trim() || t('nameError') })} />
    </Field>
  )
}

/** First start: the owner makes their account. */
export function SetupScreen({ codeNeeded = false }: { codeNeeded?: boolean }) {
  const t = useTranslations()
  const { setup } = useAuthActions()
  const form = useNewAccountForm()
  const { register, handleSubmit, formState: { errors } } = form
  const submit = handleSubmit(async (v) => {
    await setup.execute({ email: v.email.trim(), name: v.name.trim(), password: v.password, ...(codeNeeded ? { setup_code: v.setup_code.trim() } : {}) })
  })
  return (
    <AuthCard title={t('Auth.setupTitle')} sub={codeNeeded ? t('Auth.setupSubHosted') : t('Auth.setupSub')}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {codeNeeded && (
          <Field label={t('Auth.code')} hint={t('Auth.codeHint')} error={errors.setup_code?.message}>
            <Input autoFocus autoComplete="off" className="font-mono" aria-invalid={!!errors.setup_code} {...register('setup_code', { validate: (v) => !!v.trim() || t('Auth.codeError') })} />
          </Field>
        )}
        <Field label={t('Auth.email')} error={errors.email?.message}>
          <Input autoFocus={!codeNeeded} type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email', { validate: (v) => EMAIL.test(v.trim()) || t('Auth.emailError') })} />
        </Field>
        <NameField form={form} />
        <PasswordFields form={form} />
        <FormError error={setup.error} />
        <Button type="submit" variant="primary" loading={setup.isRunning}>{t('Auth.setupButton')}</Button>
      </form>
    </AuthCard>
  )
}

export function LoginScreen({ sub }: { sub?: string }) {
  const t = useTranslations()
  const { login, loginCode } = useAuthActions()
  const status = useAuthStatus().data
  const demoDays = status?.demo_days
  const askUrl = status?.demo_request_url
  const [ticket, setTicket] = useState<string | null>(null)
  const [recovery, setRecovery] = useState(false)
  const form = useForm<{ email: string; password: string }>({ mode: 'onTouched', defaultValues: { email: '', password: '' } })
  const codeForm = useForm<{ code: string }>({ defaultValues: { code: '' } })
  const errors = form.formState.errors
  const submit = form.handleSubmit(async (v) => {
    const r = await login.execute(v.email.trim(), v.password)
    if (r?.kind === 'two_factor') setTicket(r.ticket)
  })
  const submitCode = codeForm.handleSubmit(async (v) => {
    if (ticket) await loginCode.execute(ticket, v.code.trim())
  })
  const codeError = codeForm.formState.errors.code?.message

  if (ticket)
    return (
      <AuthCard title={t('Auth.codeTitle')} sub={recovery ? t('Auth.recoverySub') : t('Auth.codeSub')}>
        <form onSubmit={submitCode} className="flex flex-col gap-4" noValidate>
          <Field label={recovery ? t('Auth.recoveryCode') : t('Auth.appCode')} error={codeError}>
            <Controller control={codeForm.control} name="code"
              rules={{ validate: (v) => (recovery ? v.trim().length >= 8 : v.length === 6) || (recovery ? t('Auth.recoveryError') : t('Auth.appCodeError')) }}
              render={({ field }) => <CodeInput autoFocus allowText={recovery} aria-invalid={!!codeError} {...field} onChange={(e) => field.onChange(recovery ? e.target.value : e.target.value.replace(/\D/g, ''))} />} />
          </Field>
          <FormError error={loginCode.error} />
          <Button type="submit" variant="primary" loading={loginCode.isRunning}>{t('Auth.verify')}</Button>
          <div className="flex justify-between text-[13px]">
            <button type="button" className="cursor-pointer text-accent hover:underline" onClick={() => { setRecovery(!recovery); codeForm.reset() }}>
              {recovery ? t('Auth.useApp') : t('Auth.useRecovery')}
            </button>
            <button type="button" className="cursor-pointer text-muted hover:text-fg" onClick={() => { setTicket(null); codeForm.reset() }}>{t('Auth.back')}</button>
          </div>
        </form>
      </AuthCard>
    )
  return (
    <AuthCard title={t('Auth.loginTitle')} sub={sub ?? t('Auth.loginSub')}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('Auth.email')} error={errors.email?.message}>
          <Input autoFocus type="email" autoComplete="email" aria-invalid={!!errors.email} {...form.register('email', { validate: (v) => EMAIL.test(v.trim()) || t('Auth.emailError') })} />
        </Field>
        <Field label={t('Auth.password')} error={errors.password?.message}>
          <PasswordInput autoComplete="current-password" aria-invalid={!!errors.password} showLabel={t('Auth.showPassword')} hideLabel={t('Auth.hidePassword')} {...form.register('password', { required: t('Auth.passwordRequired') })} />
        </Field>
        <FormError error={login.error} />
        <Button type="submit" variant="primary" loading={login.isRunning}>{t('Auth.signIn')}</Button>
        <Link to={routes.forgot} className="text-center text-[13px] text-accent hover:underline">{t('Auth.forgotLink')}</Link>
        {askUrl ? (
          <p className="border-t border-line pt-4 text-center text-[13px] text-muted">
            {t('Auth.signupPrompt')} <a href={askUrl} className="font-medium text-accent hover:underline">{t('Auth.askForDemo', { days: demoDays ?? 0 })}</a>
          </p>
        ) : demoDays ? (
          <p className="border-t border-line pt-4 text-center text-[13px] text-muted">
            {t('Auth.signupPrompt')} <Link to={routes.signup} className="font-medium text-accent hover:underline">{t('Auth.signupLink', { days: demoDays })}</Link>
          </p>
        ) : null}
      </form>
    </AuthCard>
  )
}

/** `/signup` (demo server): ask for an account by email; the link to finish it comes by email. */
export function SignupScreen() {
  const t = useTranslations()
  const { auth } = useRepositories()
  const status = useAuthStatus()
  const [sent, setSent] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<{ email: string }>({ mode: 'onTouched', defaultValues: { email: '' } })
  const days = status.data?.demo_days
  const submit = handleSubmit(async (v) => {
    setError(null)
    const r = await auth.signup(v.email.trim())
    if (r.ok) setSent(r.value)
    else setError(r.error)
  })
  if (status.isPending) return <div className="grid min-h-full place-items-center"><Spinner label={t('Common.loading')} /></div>
  const askUrl = status.data?.demo_request_url
  if (askUrl)
    return (
      <AuthCard title={t('Auth.signupAskTitle')} sub={t('Auth.signupAskSub')}>
        <a href={askUrl} className="text-[13px] font-medium text-accent hover:underline">{t('Auth.askForDemo', { days: days ?? 0 })}</a>
        <Link to={routes.dashboard} className="text-[13px] text-accent hover:underline">{t('Auth.toSignIn')}</Link>
      </AuthCard>
    )
  if (!days)
    return (
      <AuthCard title={t('Auth.signupClosedTitle')} sub={t('Auth.signupClosedSub')}>
        <Link to={routes.dashboard} className="text-[13px] text-accent hover:underline">{t('Auth.toSignIn')}</Link>
      </AuthCard>
    )
  return (
    <AuthCard title={t('Auth.signupTitle')} sub={sent ? undefined : t('Auth.signupSub', { days })}>
      {sent ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 text-[13.5px]"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-ok" /> {sent}</p>
          <p className="text-[12.5px] text-muted">{t('Auth.signupSpam')}</p>
          <Link to={routes.dashboard} className="text-[13px] text-accent hover:underline">{t('Auth.toSignIn')}</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field label={t('Auth.email')} error={errors.email?.message}>
            <Input autoFocus type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email', { validate: (v) => EMAIL.test(v.trim()) || t('Auth.emailError') })} />
          </Field>
          <p className="flex items-start gap-2 text-[12px] text-muted"><ShieldCheck size={14} className="mt-0.5 shrink-0" /> {t('Auth.signupNote', { days })}</p>
          <FormError error={error} />
          <Button type="submit" variant="primary" loading={isSubmitting}>{t('Auth.signupButton')}</Button>
          <Link to={routes.dashboard} className="text-center text-[13px] text-muted hover:text-fg">{t('Auth.haveAccount')}</Link>
        </form>
      )}
    </AuthCard>
  )
}

/** `/forgot`: ask for a reset. A server that sends email mails the link; otherwise admins see the request. */
export function ForgotScreen() {
  const t = useTranslations()
  const { auth } = useRepositories()
  const emails = useAuthStatus().data?.email ?? false
  const [sent, setSent] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<{ email: string }>({ mode: 'onTouched', defaultValues: { email: '' } })
  const submit = handleSubmit(async (v) => {
    const r = await auth.forgot(v.email.trim())
    if (r.ok) setSent(r.value)
    else setError(r.error)
  })
  return (
    <AuthCard title={t('Auth.forgotTitle')} sub={sent ? undefined : emails ? t('Auth.forgotSubEmail') : t('Auth.forgotSub')}>
      {sent ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 text-[13.5px]"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-ok" /> {sent}</p>
          <p className="text-[12.5px] text-muted">{emails ? t('Auth.signupSpam') : t('Auth.forgotOwner')}</p>
          <Link to={routes.dashboard} className="text-[13px] text-accent hover:underline">{t('Auth.toSignIn')}</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field label={t('Auth.email')} error={errors.email?.message}>
            <Input autoFocus type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email', { validate: (v) => EMAIL.test(v.trim()) || t('Auth.emailError') })} />
          </Field>
          <FormError error={error} />
          <Button type="submit" variant="primary" loading={isSubmitting}>{t('Auth.forgotButton')}</Button>
          <Link to={routes.dashboard} className="text-center text-[13px] text-muted hover:text-fg">{t('Auth.toSignIn')}</Link>
        </form>
      )}
    </AuthCard>
  )
}

/** `/reset/:token`: choose a new password from a reset link. */
export function ResetScreen() {
  const t = useTranslations()
  const { token = '' } = useParams()
  const { auth } = useRepositories()
  const preview = useQuery({ queryKey: ['reset', token], queryFn: async () => unwrap(await auth.resetPreview(token)), retry: false })
  const form = useNewAccountForm()
  const [error, setError] = useState<unknown>(null)
  const [done, setDone] = useState(false)
  const submit = form.handleSubmit(async (v) => {
    const r = await auth.reset(token, v.password)
    if (r.ok) setDone(true)
    else setError(r.error)
  })
  if (preview.isPending) return <div className="grid min-h-full place-items-center"><Spinner label={t('Common.loading')} /></div>
  if (preview.error || !preview.data)
    return (
      <AuthCard title={t('Auth.resetBadTitle')}>
        <FormError error={preview.error} />
        <Link to={routes.forgot} className="mt-4 inline-block text-[13px] text-accent hover:underline">{t('Auth.forgotAgain')}</Link>
      </AuthCard>
    )
  if (done)
    return (
      <AuthCard title={t('Auth.resetDoneTitle')} sub={t('Auth.resetDoneSub')}>
        <Link to={routes.dashboard} className="text-[13px] text-accent hover:underline">{t('Auth.toSignIn')}</Link>
      </AuthCard>
    )
  return (
    <AuthCard title={t('Auth.resetTitle')} sub={t('Auth.resetSub', { email: preview.data.email })}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <PasswordFields form={form} autoFocus label={t('Account.newPassword')} />
        <FormError error={error} />
        <Button type="submit" variant="primary" loading={form.formState.isSubmitting}>{t('Auth.resetButton')}</Button>
        <p className="flex items-start gap-2 text-[12px] text-muted"><ShieldCheck size={14} className="mt-0.5 shrink-0" /> {t('Auth.resetNote')}</p>
      </form>
    </AuthCard>
  )
}

/** `/invite/:token`: accept a project, worker or account invite (making the account if needed). */
export function InviteScreen() {
  const t = useTranslations()
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const { people } = useRepositories()
  const status = useAuthStatus()
  const { accept, logout } = useAuthActions()
  const preview = useQuery({ queryKey: ['invite', token], queryFn: async () => unwrap(await people.preview(token)), retry: false })
  const form = useNewAccountForm()
  const me = status.data?.user ?? null
  const summary = useShareSummary()

  if (preview.isPending || status.isPending) return <div className="grid min-h-full place-items-center"><Spinner label={t('Common.loading')} /></div>
  if (preview.error || !preview.data)
    return (
      <AuthCard title={t('Auth.inviteBadTitle')}>
        <FormError error={preview.error} />
        <Link to={routes.dashboard} className="mt-4 inline-block text-[13px] text-accent">{t('Auth.toApp')}</Link>
      </AuthCard>
    )
  const p = preview.data
  const what =
    p.kind === 'project' ? t('Auth.inviteProject', { from: p.from, target: p.target, role: t(`Roles.${p.role || 'viewer'}`) })
    : p.kind === 'worker' ? `${t('Auth.inviteWorker', { from: p.from, target: p.target })} ${summary(ShareSchema.parse(p.share))}.`
    : p.kind === 'workspace' ? t('Auth.inviteWorkspace', { from: p.from, role: t(`Roles.${p.role || 'viewer'}`) })
    : t('Auth.inviteAccount', { from: p.from })

  const done = (r: { kind: string; target_id: string | null } | undefined) => {
    if (!r) return
    navigate(r.kind === 'project' && r.target_id ? routes.project(r.target_id) : r.kind === 'worker' ? routes.workers : routes.dashboard, { replace: true })
  }
  const wrongPerson = me && me.email.toLowerCase() !== p.email.toLowerCase()

  if (me && !wrongPerson)
    return (
      <AuthCard title={t('Auth.inviteTitle')} sub={what}>
        <FormError error={accept.error} />
        <Button variant="primary" className="w-full" loading={accept.isRunning} onClick={async () => done(await accept.execute(token, {}))}>{t('Auth.accept')}</Button>
      </AuthCard>
    )
  if (wrongPerson)
    return (
      <AuthCard title={t('Auth.inviteTitle')} sub={what}>
        <p className="mb-4 text-[13px]">{t('Auth.wrongPerson', { email: p.email, me: me.email })}</p>
        <Button className="w-full" onClick={() => logout.execute()}>{t('Auth.signOut')}</Button>
      </AuthCard>
    )
  if (p.account_exists) return <LoginScreen sub={`${what} ${t('Auth.signInToAccept', { email: p.email })}`} />

  const submit = form.handleSubmit(async (v) => done(await accept.execute(token, { name: v.name.trim(), password: v.password })))
  return (
    <AuthCard title={t('Auth.inviteTitle')} sub={what}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('Auth.email')}>
          <Input value={p.email} disabled />
        </Field>
        <NameField form={form} />
        <PasswordFields form={form} />
        <FormError error={accept.error} />
        <Button type="submit" variant="primary" loading={accept.isRunning}>{t('Auth.acceptAndCreate')}</Button>
      </form>
    </AuthCard>
  )
}
