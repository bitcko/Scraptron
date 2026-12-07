import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { canEditTeam, checkEmail } from '@/domain/services'
import { useQuery } from '@tanstack/react-query'
import { LogOut, Trash2, UserPlus } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { PROJECT_ROLES, type Agent, type ProjectRole, type Team } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useMe } from '@/features/auth/use-auth'
import { AgentAvatar } from '@/features/shared/status'
import { useAction } from '@/features/shared/use-action'
import { Badge, Button, Input } from '@/ui/atoms'
import { Field, Select } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'

/**
 * Who works in a team and in what role. People's role applies on every project the team works on
 * (or their own, if higher); an agent's role is what it does in this team ("Lead", "Reviewer").
 */
export function TeamRolesDialog({ team, agents, onClose }: { team: Team; agents: readonly Agent[]; onClose: () => void }) {
  const t = useTranslations()
  const { people, teams } = useRepositories()
  const me = useMe()
  const editable = canEditTeam(team, me)
  const list = useQuery({ queryKey: ['team-people', team.id], queryFn: async () => unwrap(await people.teamPeople(team.id)) })
  const add = useAction(async (email: string, role: ProjectRole) => unwrap(await people.addTeamPerson(team.id, email, role)), () => t('TeamRoles.added'))
  const setRole = useAction(async (uid: string, role: ProjectRole) => unwrap(await people.setTeamPersonRole(team.id, uid, role)), () => t('TeamRoles.saved'))
  const remove = useAction(async (uid: string) => unwrap(await people.removeTeamPerson(team.id, uid)), () => t('TeamRoles.removed'))
  const agentRole = useAction(async (aid: string, role: string) => unwrap(await teams.setMemberRole(team.id, aid, role)), () => t('TeamRoles.saved'))
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<{ email: string; role: ProjectRole }>({ defaultValues: { email: '', role: 'editor' } })
  const role = useWatch({ control, name: 'role' })
  const members = agents.filter((a) => team.member_ids.includes(a.id))

  const submit = handleSubmit(async (v) => {
    if ((await add.execute(v.email.trim(), v.role)) !== undefined) reset({ email: '', role: v.role })
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('TeamRoles.title', { name: team.name })} description={t('TeamRoles.sub')} closeLabel={t('Common.close')} wide>
      <section aria-labelledby="team-people">
        <h3 id="team-people" className="mb-2 text-[13.5px] font-semibold">{t('TeamRoles.people')}</h3>
        <ul className="divide-y divide-line rounded-lg border border-line text-[13px]">
          {(list.data ?? []).map((p) => {
            const self = p.user_id === me?.id
            return (
              <li key={p.user_id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate"><span className="font-medium">{p.name}</span> <span className="text-muted">{p.email}</span></span>
                {editable ? (
                  <Select aria-label={t('Members.roleOf', { name: p.name })} value={p.role} className="w-28" onChange={(e) => setRole.execute(p.user_id, e.target.value as ProjectRole)}>
                    {PROJECT_ROLES.map((r) => <option key={r} value={r}>{t(`Roles.${r}`)}</option>)}
                  </Select>
                ) : (
                  <Badge>{t(`Roles.${p.role}`)}</Badge>
                )}
                {(editable || self) && (
                  <Button size="icon" variant="ghost" aria-label={self ? t('TeamRoles.leave') : t('Members.removeLabel', { name: p.name })} onClick={() => remove.execute(p.user_id)}>
                    {self ? <LogOut size={14} /> : <Trash2 size={14} />}
                  </Button>
                )}
              </li>
            )
          })}
          {list.data?.length === 0 && <li className="px-3 py-2.5 text-muted">{t('TeamRoles.noPeople')}</li>}
        </ul>
        {editable && (
          <form onSubmit={submit} className="mt-3 flex flex-wrap items-start gap-2" noValidate>
            <Field label={t('Auth.email')} className="min-w-56 flex-1" error={errors.email?.message}>
              <Input type="email" placeholder="sara@example.com" aria-invalid={!!errors.email} {...register('email', { validate: (v) => !checkEmail(v) || t('Errors.email') })} />
            </Field>
            <Field label={t('Members.role')}>
              <Select className="w-28" {...register('role')}>
                {PROJECT_ROLES.map((r) => <option key={r} value={r}>{t(`Roles.${r}`)}</option>)}
              </Select>
            </Field>
            <div className="flex flex-col gap-1.5">
              <span aria-hidden className="text-[13px]">&nbsp;</span>
              <Button type="submit" variant="primary" loading={add.isRunning}><UserPlus size={15} /> {t('TeamRoles.add')}</Button>
            </div>
          </form>
        )}
        <p className="mt-2 text-[12px] text-muted">{t(`Roles.${role}Hint`)} {t('TeamRoles.appliesTo', { n: team.project_ids.length })}</p>
      </section>

      <section aria-labelledby="team-agents" className="mt-6">
        <h3 id="team-agents" className="mb-2 text-[13.5px] font-semibold">{t('TeamRoles.agents')}</h3>
        <ul className="divide-y divide-line rounded-lg border border-line text-[13px]">
          {members.map((a) => (
            <AgentRoleRow key={a.id} agent={a} value={team.member_roles[a.id] ?? ''} editable={editable} onSave={(r) => agentRole.execute(a.id, r)} />
          ))}
          {members.length === 0 && <li className="px-3 py-2.5 text-muted">{t('Teams.noAgents')}</li>}
        </ul>
      </section>
      <DialogFooter><Button onClick={onClose}>{t('Common.close')}</Button></DialogFooter>
    </Dialog>
  )
}

/** The agent's role in the team, saved when you leave the field. */
function AgentRoleRow({ agent, value, editable, onSave }: { agent: Agent; value: string; editable: boolean; onSave: (role: string) => void }) {
  const t = useTranslations()
  const [v, setV] = useState(value)
  const [saved, setSaved] = useState(value)
  if (saved !== value) {
    setSaved(value)
    setV(value)
  }
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <AgentAvatar agent={agent} size={26} />
      <span className="min-w-0 flex-1 truncate font-medium">{agent.display_name || agent.name}</span>
      {editable ? (
        <Input
          aria-label={t('TeamRoles.roleOf', { name: agent.display_name || agent.name })}
          className="h-8 w-44 text-[13px]"
          placeholder={agent.role || t('TeamRoles.rolePlaceholder')}
          value={v}
          maxLength={60}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => v.trim() !== value && onSave(v.trim())}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      ) : (
        <span className="text-muted">{value || agent.role}</span>
      )}
    </li>
  )
}
