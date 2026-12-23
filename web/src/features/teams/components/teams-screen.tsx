import { Pencil, Plus, Trash2, UserCog, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import type { Team } from '@/domain/models'
import { canEditTeam, checkColor, checkName } from '@/domain/services'
import { routes } from '@/lib/routes'
import { QueryState } from '@/features/shared/page'
import { AgentAvatar } from '@/features/shared/status'
import { Button, Input, Textarea } from '@/ui/atoms'
import { Card, CheckList, Empty, Field, LoadMore, NoResults, PageHeader, SearchInput } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { useTeamsViewModel } from '../use-teams-view-model'
import { TeamRolesDialog } from './team-roles-dialog'
import { useMe } from '@/features/auth/use-auth'
import { Badge } from '@/ui/atoms'
import { PageGuide } from '@/features/shared/page-guide'

const COLORS = ['#4f6bed', '#e0663a', '#16a34a', '#7c3aed', '#0891b2', '#db2777', '#ca8a04', '#475569']

export function TeamsScreen() {
  const t = useTranslations()
  const vm = useTeamsViewModel()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<Team | 'new' | null>(null)
  const [roles, setRoles] = useState<string | null>(null)
  const me = useMe()
  const rolesTeam = roles ? vm.teams.find((x) => x.id === roles) : undefined
  const current = editing && editing !== 'new' ? vm.teams.find((x) => x.id === editing.id) : undefined

  const del = async (team: Team) => {
    if (await confirm({ title: t('Teams.deleteTitle', { name: team.name }), body: t('Teams.deleteBody'), confirm: t('Common.delete'), cancel: t('Common.cancel'), danger: true })) vm.remove.execute(team.id)
  }

  return (
    <>
      <PageHeader guide={<PageGuide page="teams" />} title={t('Teams.title')} sub={t('Teams.sub')} actions={<Button variant="primary" onClick={() => setEditing('new')}><Plus size={16} /> {t('Teams.new')}</Button>} />
      <QueryState skeleton="cards" loading={vm.loading} error={vm.error} onRetry={vm.refetch}>
        {vm.teams.length === 0 ? (
          <Card>
            <Empty icon={<Users size={28} />} title={t('Teams.emptyTitle')} action={<Button variant="primary" onClick={() => setEditing('new')}>{t('Teams.new')}</Button>}>
              {t('Teams.emptyBody')}
            </Empty>
          </Card>
        ) : (
          <>
          {vm.teams.length > 1 && <SearchInput className="mb-5 w-full max-w-sm" label={t('Teams.search')} placeholder={t('Teams.searchPlaceholder')} value={vm.list.query} onChange={vm.list.setQuery} />}
          {vm.list.found.length === 0 && <NoResults query={vm.list.query} onClear={() => vm.list.setQuery('')} />}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {vm.list.page.items.map((team) => {
              const members = vm.agents.filter((a) => team.member_ids.includes(a.id))
              return (
                <Card key={team.id} className="overflow-hidden">
                  <div className="h-1.5" style={{ background: team.color }} />
                  <div className="p-4">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-[16px] font-semibold">{team.name}</h2>
                        <p className="text-[12px] text-muted">
                          {t('Teams.membersCount', { n: members.length })}, {t('Teams.peopleCount', { n: team.people_count })}, {t('Teams.projectsCount', { n: team.project_ids.length })}
                        </p>
                      </div>
                      <Button size="icon" variant="ghost" title={t('TeamRoles.open')} aria-label={t('TeamRoles.openFor', { name: team.name })} onClick={() => setRoles(team.id)}><UserCog size={15} /></Button>
                      {canEditTeam(team, me) && (
                        <>
                          <Button size="icon" variant="ghost" aria-label={t('Common.edit')} onClick={() => setEditing(team)}><Pencil size={15} /></Button>
                          <Button size="icon" variant="ghost" aria-label={t('Common.delete')} onClick={() => del(team)}><Trash2 size={15} /></Button>
                        </>
                      )}
                    </div>
                    {team.description && <p className="mt-2 text-[13px] text-muted">{team.description}</p>}
                    <ul className="mt-3 flex flex-col gap-1.5">
                      {members.map((a) => (
                        <li key={a.id}>
                          <Link to={routes.agent(a.id)} className="flex items-center gap-2.5 rounded-lg px-1 py-1 hover:bg-surface-2">
                            <AgentAvatar agent={a} size={26} />
                            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{a.name}</span>
                            {team.member_roles[a.id] ? <Badge tone="violet">{team.member_roles[a.id]}</Badge> : <span className="truncate text-[12px] text-muted">{a.role}</span>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Card>
              )
            })}
          </div>
          <LoadMore shown={vm.list.page.shown} total={vm.list.page.total} more={vm.list.page.more} onMore={vm.list.page.showMore} />
          </>
        )}
      </QueryState>
      {rolesTeam && <TeamRolesDialog team={rolesTeam} agents={vm.agents} onClose={() => setRoles(null)} />}
      <TeamDialog
        key={editing === 'new' ? 'new' : current?.id ?? 'none'}
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        team={current}
        vm={vm}
      />
    </>
  )
}

function TeamDialog({ open, onOpenChange, team, vm }: { open: boolean; onOpenChange: (o: boolean) => void; team?: Team; vm: ReturnType<typeof useTeamsViewModel> }) {
  const t = useTranslations()
  const defaults = { name: team?.name ?? '', description: team?.description ?? '', color: team?.color ?? COLORS[vm.teams.length % COLORS.length] }
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm({ defaultValues: defaults })
  const [members, setMembers] = useState<string[]>(team?.member_ids ?? [])
  // react-hook-form's reset loads the form's own store when the dialog opens (an outside store, so an effect),
  // and the dialog's other state starts over with it.
  /* oxlint-disable react/set-state-in-effect */
  useEffect(() => {
    if (open) {
      reset(defaults)
      setMembers(team?.member_ids ?? [])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  /* oxlint-enable react/set-state-in-effect */
  const color = useWatch({ control, name: 'color' })
  const busy = vm.create.isRunning || vm.update.isRunning

  const submit = handleSubmit(async (v) => {
    const saved = team ? await vm.update.execute(team.id, v) : await vm.create.execute(v)
    if (!saved) return
    const before = team?.member_ids ?? []
    for (const id of members.filter((m) => !before.includes(m))) await vm.toggleMember.execute(saved.id, id, true)
    for (const id of before.filter((m) => !members.includes(m))) await vm.toggleMember.execute(saved.id, id, false)
    onOpenChange(false)
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={team ? t('Teams.editTitle') : t('Teams.new')} closeLabel={t('Common.close')}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('Teams.name')} error={errors.name?.message}>
          <Input autoFocus placeholder={t('Teams.namePlaceholder')} aria-invalid={!!errors.name}
            {...register('name', { validate: (v) => { const k = checkName(v); return k ? t(`Errors.${k}`) : true } })} />
        </Field>
        <Field label={t('Teams.description')}>
          <Textarea rows={2} {...register('description')} />
        </Field>
        <Field group label={t('Teams.color')} error={errors.color?.message}>
          <div className="flex flex-wrap items-center gap-2">
            {COLORS.map((c) => (
              <button key={c} type="button" aria-label={c} aria-pressed={color === c} onClick={() => setValue('color', c)}
                className="h-8 w-8 cursor-pointer rounded-full ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-fg" style={{ background: c }} />
            ))}
            <Input aria-label={t('Teams.color')} aria-invalid={!!errors.color} className="w-28 font-mono" {...register('color', { validate: (v) => (checkColor(v) ? t('Errors.color') : true) })} />
          </div>
        </Field>
        <Field group label={t('Teams.members')}>
          <CheckList label={t('Teams.members')} items={vm.agents} selected={members} empty={t('Teams.noAgents')}
            onToggle={(id, on) => setMembers((m) => (on ? [...m, id] : m.filter((x) => x !== id)))}
            render={(a) => (<><AgentAvatar agent={a} size={24} /><span className="flex-1 text-[13px]">{a.name}</span><span className="text-[12px] text-muted">{a.role}</span></>)} />
        </Field>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{t('Common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={busy}>{team ? t('Common.save') : t('Common.create')}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
