import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { checkEmail } from '@/domain/services'
import { LogOut, Mail, Trash2, UserPlus, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { PROJECT_ROLES, type NewInvite, type Project, type ProjectRole } from '@/domain/models'
import { routes } from '@/lib/routes'
import { Badge, Button, Input } from '@/ui/atoms'
import { Card, CardHeader, Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { InviteLink } from './invite-link'
import { useMembersViewModel } from './use-people'

/** Who works on a project and their roles. Managers invite, change roles and remove; members can leave. */
export function MembersCard({ project }: { project: Project }) {
  const t = useTranslations()
  const vm = useMembersViewModel(project.id)
  const confirm = useConfirm()
  const navigate = useNavigate()
  const [inviting, setInviting] = useState(false)
  const manager = (project.my_role ?? 'manager') === 'manager'
  const d = vm.data

  const remove = async (userId: string, name: string, self: boolean) => {
    const yes = await confirm({
      title: self ? t('Members.leaveTitle', { project: project.name }) : t('Members.removeTitle', { name }),
      body: t('Members.removeBody'),
      confirm: self ? t('Members.leave') : t('Members.remove'),
      cancel: t('Common.cancel'),
      danger: true,
    })
    if (yes && (await vm.remove.execute(userId)) !== undefined && self) navigate(routes.projects)
  }

  return (
    <Card>
      <CardHeader
        title={t('Members.title')}
        sub={t('Members.sub')}
        action={manager && <Button size="sm" variant="ghost" onClick={() => setInviting(true)}><UserPlus size={14} /> {t('Members.invite')}</Button>}
      />
      <ul className="divide-y divide-line text-[13px]">
        {d?.owner && (
          <li className="flex items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 truncate"><span className="font-medium">{d.owner.name}</span> <span className="text-muted">{d.owner.email}</span></span>
            <Badge tone="violet">{t('Members.owner')}</Badge>
          </li>
        )}
        {d?.members.map((m) => {
          const self = m.user_id === vm.me?.id
          return (
            <li key={m.user_id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1 truncate"><span className="font-medium">{m.name}</span> <span className="text-muted">{m.email}</span></span>
              {manager ? (
                <Select aria-label={t('Members.roleOf', { name: m.name })} value={m.role} className="w-28" onChange={(e) => vm.setRole.execute(m.user_id, e.target.value as ProjectRole)}>
                  {PROJECT_ROLES.map((r) => <option key={r} value={r}>{t(`Roles.${r}`)}</option>)}
                </Select>
              ) : (
                <Badge>{t(`Roles.${m.role}`)}</Badge>
              )}
              {(manager || self) && (
                <Button size="sm" variant="ghost" aria-label={self ? t('Members.leave') : t('Members.removeLabel', { name: m.name })} onClick={() => remove(m.user_id, m.name, self)}>
                  {self ? <LogOut size={14} /> : <Trash2 size={14} />}
                </Button>
              )}
            </li>
          )
        })}
        {d?.invites.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-4 py-2.5 text-muted">
            <Mail size={14} />
            <span className="flex-1 truncate">{t('Members.invited', { email: i.email, role: t(`Roles.${i.role || 'viewer'}`) })}</span>
            <Button size="sm" variant="ghost" aria-label={t('Members.cancelInvite', { email: i.email })} onClick={() => vm.cancel.execute(i.id)}><X size={14} /></Button>
          </li>
        ))}
        {d && !d.members.length && !d.invites.length && <li className="px-4 py-3 text-muted">{t('Members.alone')}</li>}
      </ul>
      <MemberInviteDialog open={inviting} onOpenChange={setInviting} title={t('Members.inviteTitle', { project: project.name })} busy={vm.invite.isRunning} onInvite={(e, r) => vm.invite.execute(e, r)} />
    </Card>
  )
}

/** Invite someone by link with a role (a project's people, or your workspace's). */
export function MemberInviteDialog({ open, onOpenChange, title, busy, onInvite }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  busy: boolean
  onInvite: (email: string, role: ProjectRole) => Promise<NewInvite | undefined>
}) {
  const t = useTranslations()
  const [made, setMade] = useState<NewInvite | null>(null)
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<{ email: string; role: ProjectRole }>({ mode: 'onTouched', defaultValues: { email: '', role: 'editor' } })
  // react-hook-form's reset loads the form's own store when the dialog opens (an outside store, so an effect),
  // and the dialog's other state starts over with it.
  /* oxlint-disable react/set-state-in-effect */
  useEffect(() => {
    if (open) {
      reset({ email: '', role: 'editor' })
      setMade(null)
    }
  }, [open, reset])
  /* oxlint-enable react/set-state-in-effect */
  const role = useWatch({ control, name: 'role' })
  const submit = handleSubmit(async (v) => {
    const r = await onInvite(v.email.trim(), v.role)
    if (r) setMade(r)
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} closeLabel={t('Common.close')}>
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
          <Field label={t('Members.role')} hint={t(`Roles.${role}Hint`)}>
            <Select {...register('role')}>
              {PROJECT_ROLES.map((r) => <option key={r} value={r}>{t(`Roles.${r}`)}</option>)}
            </Select>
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
