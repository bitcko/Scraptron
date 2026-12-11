import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { personInitials } from '@/domain/services'
import { Badge, Button, Input } from '@/ui/atoms'
import { Card, CardHeader, Field, PageHeader } from '@/ui/molecules'
import { useAccountViewModel } from './use-people'
import { WorkspaceCard } from './workspace-card'
import { DevicesCard } from '@/features/notifications/components/devices-card'
import { PageGuide } from '@/features/shared/page-guide'

/** Your name; your email and role; the people in your workspace. Password and two-factor are on the Security page. */
export function AccountScreen() {
  const t = useTranslations()
  const vm = useAccountViewModel()
  const { register, control, handleSubmit, reset, formState: { errors, isDirty } } = useForm<{ name: string }>({ mode: 'onTouched', defaultValues: { name: '' } })
  useEffect(() => {
    if (vm.me) reset({ name: vm.me.name })
  }, [vm.me?.name]) // eslint-disable-line react-hooks/exhaustive-deps
  const name = useWatch({ control, name: 'name' })
  if (!vm.me) return null
  const me = vm.me

  const save = handleSubmit(async (v) => {
    if ((await vm.update.execute({ name: v.name.trim() })) !== undefined) reset({ name: v.name.trim() })
  })
  return (
    <>
      <PageHeader guide={<PageGuide page="account" />} title={t('Account.title')} sub={t('Account.sub')} />
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Card>
          <CardHeader title={t('Account.profile')} />
          <form onSubmit={save} className="flex flex-col gap-4 p-4" noValidate>
            <div className="flex items-center gap-3">
              <span aria-hidden className="grid h-12 w-12 place-items-center rounded-full bg-accent-soft text-[16px] font-semibold text-accent">{personInitials(name || me.name)}</span>
              <div className="min-w-0">
                <p className="truncate font-medium">{me.email}</p>
                <Badge tone={me.role === 'admin' ? 'violet' : 'slate'}>{t(`People.role.${me.role}`)}</Badge>
              </div>
            </div>
            <Field label={t('Auth.name')} error={errors.name?.message}>
              <Input autoComplete="name" aria-invalid={!!errors.name} {...register('name', { validate: (v) => !!v.trim() || t('Auth.nameError') })} />
            </Field>
            <Button type="submit" variant="primary" className="self-start" loading={vm.update.isRunning} disabled={!isDirty || name.trim() === me.name}>{t('Common.save')}</Button>
          </form>
        </Card>
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck size={16} className="text-muted" /> {t('Account.security')}</h2>
          <p className="text-[13px] text-muted">{me.two_factor ? t('Account.securityOn') : t('Account.securityOff')}</p>
          <Link to={routes.security} className="inline-flex h-9 items-center self-start rounded-lg border border-line px-3.5 font-medium hover:bg-surface-2">{t('Account.openSecurity')}</Link>
        </Card>
        <div className="lg:col-span-2">
          <DevicesCard />
        </div>
        <div className="lg:col-span-2">
          <WorkspaceCard />
        </div>
      </div>
    </>
  )
}
