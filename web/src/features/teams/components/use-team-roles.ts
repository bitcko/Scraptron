import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { ProjectRole } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** A team's people and their roles (add, change, remove), and setting an agent's role in the team. */
export function useTeamRoles(teamId: string) {
  const { people, teams } = useRepositories()
  const t = useTranslations()
  const list = useQuery({ queryKey: ['team-people', teamId], queryFn: async () => unwrap(await people.teamPeople(teamId)) })
  return {
    list,
    add: useAction(async (email: string, role: ProjectRole) => unwrap(await people.addTeamPerson(teamId, email, role)), () => t('TeamRoles.added')),
    setRole: useAction(async (uid: string, role: ProjectRole) => unwrap(await people.setTeamPersonRole(teamId, uid, role)), () => t('TeamRoles.saved')),
    remove: useAction(async (uid: string) => unwrap(await people.removeTeamPerson(teamId, uid)), () => t('TeamRoles.removed')),
    agentRole: useAction(async (aid: string, role: string) => unwrap(await teams.setMemberRole(teamId, aid, role)), () => t('TeamRoles.saved')),
  } as const
}
