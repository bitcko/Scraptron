import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { TeamInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction, useCatalog } from '@/features/shared/use-action'
import { useSearchList } from '@/features/shared/use-paged'

export function useTeamsViewModel() {
  const { teams } = useRepositories()
  const t = useTranslations('Teams')
  const catalog = useCatalog()
  // Search a team by its name and description, and by its members' names and roles.
  const list = useSearchList(catalog.teams, (tm) => [
    tm.name, tm.description,
    ...catalog.agents.filter((a) => tm.member_ids.includes(a.id)).flatMap((a) => [a.name, a.display_name, a.role, tm.member_roles[a.id]]),
  ])
  return {
    ...catalog,
    list,
    create: useAction(async (i: TeamInput) => unwrap(await teams.create(i)), () => t('created')),
    update: useAction(async (id: string, i: TeamInput) => unwrap(await teams.update(id, i)), () => t('saved')),
    remove: useAction(async (id: string) => unwrap(await teams.remove(id)), () => t('deleted')),
    toggleMember: useAction(async (id: string, agentId: string, on: boolean) => unwrap(await teams.setMember(id, agentId, on))),
  } as const
}
