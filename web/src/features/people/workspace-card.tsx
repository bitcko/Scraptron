import { useState } from 'react'
import { LogOut, Mail, Trash2, UserPlus, X } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { PROJECT_ROLES, type ProjectRole } from '@/domain/models'
import { Badge, Button } from '@/ui/atoms'
import { Card, CardHeader, Select } from '@/ui/molecules'
import { useConfirm } from '@/ui/organisms/confirm'
import { MemberInviteDialog } from './members-card'
import { useWorkspaceViewModel } from './use-people'

/** People you let into your whole workspace (one role over all your projects), and the workspaces you are in. */
export function WorkspaceCard() {
  const t = useTranslations()
  const vm = useWorkspaceViewModel()
  const confirm = useConfirm()
  const [inviting, setInviting] = useState(false)
  const d = vm.data

  const remove = async (userId: string, name: string) => {
    const yes = await confirm({ title: t('Workspace.removeTitle', { name }), body: t('Workspace.removeBody'), confirm: t('Workspace.remove'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.remove.execute(userId)
  }
  const leave = async (ownerId: string, name: string) => {
    const yes = await confirm({ title: t('Workspace.leaveTitle', { name }), body: t('Workspace.leaveBody'), confirm: t('Workspace.leave'), cancel: t('Common.cancel'), danger: true })
    if (yes) await vm.leave.execute(ownerId)
  }

  return (
    <Card>
      <CardHeader
        title={t('Workspace.title')}
        sub={t('Workspace.sub')}
        action={<Button size="sm" variant="ghost" onClick={() => setInviting(true)}><UserPlus size={14} /> {t('Workspace.invite')}</Button>}
      />
      <ul aria-label={t('Workspace.title')} className="divide-y divide-line text-[13px]">
        {d?.members.map((m) => (
          <li key={m.user_id} className="flex items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 truncate"><span className="font-medium">{m.name}</span> <span className="text-muted">{m.email}</span></span>
            <Select aria-label={t('Workspace.roleOf', { name: m.name })} value={m.role} className="w-28" onChange={(e) => vm.setRole.execute(m.user_id, e.target.value as ProjectRole)}>
              {PROJECT_ROLES.map((r) => <option key={r} value={r}>{t(`Roles.${r}`)}</option>)}
            </Select>
            <Button size="sm" variant="ghost" aria-label={t('Workspace.removeLabel', { name: m.name })} title={t('Workspace.removeLabel', { name: m.name })} onClick={() => remove(m.user_id, m.name)}>
              <Trash2 size={14} />
            </Button>
          </li>
        ))}
        {d?.invites.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-4 py-2.5 text-muted">
            <Mail size={14} />
            <span className="flex-1 truncate">{t('Workspace.invited', { email: i.email, role: t(`Roles.${i.role || 'viewer'}`) })}</span>
            <Button size="sm" variant="ghost" aria-label={t('Workspace.cancelInvite', { email: i.email })} title={t('Workspace.cancelInvite', { email: i.email })} onClick={() => vm.cancel.execute(i.id)}><X size={14} /></Button>
          </li>
        ))}
        {d && !d.members.length && !d.invites.length && <li className="px-4 py-3 text-muted">{t('Workspace.alone')}</li>}
      </ul>
      {!!d?.member_of.length && (
        <>
          <p className="border-t border-line px-4 pt-3 text-[12.5px] font-medium text-muted">{t('Workspace.memberOf')}</p>
          <ul aria-label={t('Workspace.memberOf')} className="divide-y divide-line text-[13px]">
            {d.member_of.map((w) => (
              <li key={w.owner_id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate font-medium">{t('Workspace.memberOfItem', { name: w.owner_name })}</span>
                <Badge>{t(`Roles.${w.role}`)}</Badge>
                <Button size="sm" variant="ghost" aria-label={t('Workspace.leaveLabel', { name: w.owner_name })} title={t('Workspace.leaveLabel', { name: w.owner_name })} onClick={() => leave(w.owner_id, w.owner_name)}>
                  <LogOut size={14} />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <MemberInviteDialog open={inviting} onOpenChange={setInviting} title={t('Workspace.inviteTitle')} busy={vm.invite.isRunning} onInvite={(e, r) => vm.invite.execute(e, r)} />
    </Card>
  )
}
