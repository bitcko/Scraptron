import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { checkEmail } from '@/domain/services'
import { Check, Copy, Globe, KeyRound, Mail, ShieldCheck, ShieldOff, Trash2, TriangleAlert, UserPlus, X } from 'lucide-react'
import { BackupsCard } from './backups-card'
import { HealthCard } from './health-card'
import { useTranslations } from 'use-intl'
import type { NewInvite, ResetLink, User } from '@/domain/models'
import { QueryState } from '@/features/shared/page'
import { Badge, Button, Input } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { BesideField, Card, CardHeader, Field, LoadMore, NoResults, PageHeader, SearchInput, Select } from '@/ui/molecules'
import { useSearchList } from '@/features/shared/use-paged'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { InviteLink } from './invite-link'
import { inviteLink, usePeopleViewModel } from './use-people'
import { PageGuide } from '@/features/shared/page-guide'

/** Admins: who has an account, invites, and opening Scraptron to other computers. */
export function PeopleScreen() {
  const t = useTranslations()
  const vm = usePeopleViewModel()
  const users = useSearchList(vm.users, (u) => [u.name, u.email, u.role])
  const confirm = useConfirm()
  const [inviting, setInviting] = useState(false)
  const [link, setLink] = useState<{ user: User | { name: string; email: string }; link: ResetLink } | null>(null)
  const makeLink = async (u: { user_id?: string; id?: string; name: string; email: string }) => {
    const r = await vm.resetLink.execute(u.id ?? u.user_id!)
    if (r) setLink({ user: u as User, link: r })
  }
  const offTwoFactor = async (u: User) => {
    const yes = await confirm({ title: t('People.twoFactorOffTitle', { name: u.name }), body: t('People.twoFactorOffBody'), confirm: t('People.twoFactorOff'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.twoFactorOff.execute(u.id)
  }

  if (vm.me?.role !== 'admin')
    return (
      <>
        <PageHeader guide={<PageGuide page="people" />} title={t('People.title')} />
        <Card className="p-6 text-muted">{t('People.adminsOnly')}</Card>
      </>
    )

  const remove = async (u: User) => {
    const yes = await confirm({ title: t('People.removeTitle', { name: u.name }), body: t('People.removeBody'), confirm: t('People.remove'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.remove.execute(u.id)
  }

  return (
    <>
      <PageHeader guide={<PageGuide page="people" />} title={t('People.title')} sub={t('People.sub')} actions={<Button variant="primary" onClick={() => setInviting(true)}><UserPlus size={16} /> {t('People.invite')}</Button>} />
      <AppNetworkCard network={vm.network} busy={vm.setNetwork.isRunning} onSet={(on, a) => vm.setNetwork.execute(on, a)} />
      <HealthCard />
      <BackupsCard />
      {vm.resets.length > 0 && (
        <Card className="mb-4 border-warn/40">
          <CardHeader title={<span className="flex items-center gap-2"><KeyRound size={16} className="text-warn" /> {t('People.resetsTitle')}</span>} sub={t('People.resetsSub')} />
          <ul className="divide-y divide-line">
            {vm.resets.map((r) => (
              <li key={r.user_id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
                <span className="min-w-0 flex-1"><span className="font-medium">{r.name}</span> <span className="text-muted">{r.email} · {timeAgo(r.created_at)}</span></span>
                <Button size="sm" variant="primary" loading={vm.resetLink.isRunning} onClick={() => makeLink(r)}>{t('People.makeResetLink')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <QueryState loading={vm.loading} error={vm.error} onRetry={vm.retry}>
        <Card>
          <CardHeader
            title={t('People.usersTitle')}
            action={vm.users.length > 5 && <SearchInput className="w-full sm:w-64" label={t('People.search')} placeholder={t('People.searchPlaceholder')} value={users.query} onChange={users.setQuery} />}
          />
          {users.found.length === 0 && <NoResults className="m-4" query={users.query} onClear={() => users.setQuery('')} />}
          <ul className="divide-y divide-line">
            {users.page.items.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 font-medium">
                    {u.name} {u.id === vm.me?.id && <span className="text-muted">({t('People.you')})</span>}
                    {u.two_factor && <span title={t('People.twoFactorOn')} aria-label={t('People.twoFactorOn')}><ShieldCheck size={14} className="text-ok" /></span>}
                  </p>
                  <p className="text-[12px] text-muted">{u.email} · {t('People.joined', { when: timeAgo(u.created_at) })}</p>
                </div>
                <Select aria-label={t('People.roleOf', { name: u.name })} value={u.role} className="w-32" onChange={(e) => vm.setRole.execute(u.id, e.target.value as 'admin' | 'member')}>
                  <option value="admin">{t('People.role.admin')}</option>
                  <option value="member">{t('People.role.member')}</option>
                </Select>
                {u.id !== vm.me?.id && (
                  <>
                    <Button variant="ghost" size="icon" title={t('People.resetLinkFor', { name: u.name })} aria-label={t('People.resetLinkFor', { name: u.name })} onClick={() => makeLink(u)}><KeyRound size={15} /></Button>
                    {u.two_factor && (
                      <Button variant="ghost" size="icon" title={t('People.twoFactorOffFor', { name: u.name })} aria-label={t('People.twoFactorOffFor', { name: u.name })} onClick={() => offTwoFactor(u)}><ShieldOff size={15} /></Button>
                    )}
                    <Button variant="ghost" size="icon" title={t('People.removeLabel', { name: u.name })} aria-label={t('People.removeLabel', { name: u.name })} onClick={() => remove(u)}><Trash2 size={15} /></Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <LoadMore className="border-t border-line" shown={users.page.shown} total={users.page.total} more={users.page.more} onMore={users.page.showMore} />
          {vm.invites.length > 0 && (
            <>
              <h3 className="border-t border-line px-4 pt-3 text-[12px] font-semibold tracking-wide text-muted uppercase">{t('People.pending')}</h3>
              <ul className="divide-y divide-line">
                {vm.invites.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <Mail size={14} className="text-muted" />
                    <span className="flex-1">{i.email}</span>
                    <Button size="sm" variant="ghost" aria-label={t('People.cancelInvite', { email: i.email })} onClick={() => vm.cancel.execute(i.id)}><X size={14} /></Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </QueryState>
      {link && <ResetLinkDialog name={link.user.name} email={link.user.email} path={link.link.path} urls={vm.network?.enabled ? vm.network.urls : undefined} onClose={() => setLink(null)} />}
      <InviteDialog open={inviting} onOpenChange={setInviting} onInvite={(email) => vm.invite.execute(email)} busy={vm.invite.isRunning} />
    </>
  )
}

/** A reset link, shown once, to pass on to the person (Scraptron sends no email). */
function ResetLinkDialog({ name, email, path, urls, onClose }: { name: string; email: string; path: string; urls: readonly string[] | undefined; onClose: () => void }) {
  const t = useTranslations()
  const full = inviteLink(path, urls)
  const [copied, setCopied] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('People.resetLinkTitle', { name })} description={t('People.resetLinkBody', { email })} closeLabel={t('Common.close')}>
      <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-2">
        <code className="min-w-0 flex-1 font-mono text-[12px] break-all">{full}</code>
        <Button aria-label={t('Invite.copy')} onClick={async () => { await navigator.clipboard?.writeText(full); setCopied(true) }}>
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? t('Invite.copied') : t('Invite.copyShort')}
        </Button>
      </div>
      <DialogFooter><Button variant="primary" onClick={onClose}>{t('Workers.done')}</Button></DialogFooter>
    </Dialog>
  )
}

function InviteDialog({ open, onOpenChange, onInvite, busy }: { open: boolean; onOpenChange: (o: boolean) => void; onInvite: (email: string) => Promise<NewInvite | undefined>; busy: boolean }) {
  const t = useTranslations()
  const [made, setMade] = useState<NewInvite | null>(null)
  const { register, handleSubmit, reset, formState: { errors } } = useForm<{ email: string }>({ mode: 'onTouched', defaultValues: { email: '' } })
  // react-hook-form's reset loads the form's own store when the dialog opens (an outside store, so an effect),
  // and the dialog's other state starts over with it.
  /* oxlint-disable react/set-state-in-effect */
  useEffect(() => {
    if (open) {
      reset({ email: '' })
      setMade(null)
    }
  }, [open, reset])
  /* oxlint-enable react/set-state-in-effect */
  const submit = handleSubmit(async (v) => {
    const r = await onInvite(v.email.trim())
    if (r) setMade(r)
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('People.inviteTitle')} description={made ? undefined : t('People.inviteSub')} closeLabel={t('Common.close')}>
      {made ? (
        <>
          <InviteLink path={made.path} email={made.invite.email} />
          <DialogFooter><Button variant="primary" onClick={() => onOpenChange(false)}>{t('Workers.done')}</Button></DialogFooter>
        </>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field label={t('Auth.email')} error={errors.email?.message}>
            <Input autoFocus type="email" placeholder="sara@example.com" aria-invalid={!!errors.email} {...register('email', { validate: (v) => !checkEmail(v) || t('Errors.email') })} />
          </Field>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={busy}>{t('People.makeLink')}</Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}

function AppNetworkCard({ network, busy, onSet }: { network: { enabled: boolean; address: string; urls: string[]; hosted?: boolean } | null; busy: boolean; onSet: (on: boolean, address?: string) => void }) {
  const t = useTranslations('People')
  const [address, setAddress] = useState('')
  // Show the saved address whenever it changes.
  const [shown, setShown] = useState<string | null>(null)
  if (network && network.address !== shown) {
    setShown(network.address)
    setAddress(network.address)
  }
  if (!network) return null
  if (network.hosted)
    return (
      <Card className="mb-4 flex items-start gap-3 p-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Globe size={20} /></span>
        <div>
          <h2 className="font-semibold">{t('hostedTitle')}</h2>
          <p className="text-[13px] text-muted">{t('hostedBody', { url: network.address })}</p>
        </div>
      </Card>
    )
  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Globe size={20} /></span>
        <div className="min-w-60 flex-1">
          <h2 className="font-semibold">{t('networkTitle')}</h2>
          <p className="text-[13px] text-muted">{network.enabled ? t('networkOnBody') : t('networkOffBody')}</p>
        </div>
        <Badge tone={network.enabled ? 'green' : 'slate'}>{network.enabled ? t('open') : t('closed')}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-3">
        <Field label={t('address')} hint={t('addressHint')} className="w-64">
          <Input value={address} disabled={network.enabled} onChange={(e) => setAddress(e.target.value)} className="font-mono" />
        </Field>
        <BesideField>
          <Button variant={network.enabled ? 'secondary' : 'primary'} disabled={busy} onClick={() => onSet(!network.enabled, network.enabled ? undefined : address.trim())}>
            {network.enabled ? t('close') : t('openButton')}
          </Button>
        </BesideField>
      </div>
      {network.enabled && network.urls.length > 0 && (
        <p className="mt-3 text-[13px]">
          {t('reachAt')}{' '}
          {network.urls.map((u) => (
            <code key={u} className="mr-2 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[12px]">{u}</code>
          ))}
        </p>
      )}
      <p className="mt-3 flex items-start gap-2 text-[12px] text-muted">
        <TriangleAlert size={14} className="mt-0.5 shrink-0 text-warn" /> {t('networkWarning')}
      </p>
    </Card>
  )
}
