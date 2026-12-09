import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Project, ProjectInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useActivityFeed } from '@/features/shared/use-activity-feed'
import { projectOwnerLabel } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { useAction, useCatalog } from '@/features/shared/use-action'
import { useSearchList } from '@/features/shared/use-paged'

export function useProjectsViewModel() {
  const { projects } = useRepositories()
  const t = useTranslations('Projects')
  const catalog = useCatalog()
  const create = useAction(async (i: ProjectInput) => unwrap(await projects.create(i)), () => t('created'))
  const me = useMe()
  /** The owner's name for a project someone else owns, null for your own. */
  const ownerOf = (p: Project) => projectOwnerLabel(p, me?.id)
  const list = useSearchList(catalog.projects, (p) => [p.name, p.description, p.repo_url, p.folder, projectOwnerLabel(p, me?.id)])
  return { ...catalog, create, ownerOf, list } as const
}

export function useProjectViewModel(id: string) {
  const { projects, tasks } = useRepositories()
  const t = useTranslations('Projects')
  const catalog = useCatalog()
  const project = useQuery({ queryKey: ['projects', id], queryFn: async () => unwrap(await projects.get(id)) })
  const projectTasks = useQuery({ queryKey: ['tasks', { project_id: id }], queryFn: async () => unwrap(await tasks.list({ project_id: id })) })
  const activity = useActivityFeed({ project_id: id }, 30)

  const p = project.data
  const me = useMe()
  return {
    loading: project.isPending || catalog.loading,
    error: project.error ?? catalog.error,
    notFound: (project.error as { code?: string } | null)?.code === 'not_found',
    retry: () => project.refetch(),
    project: p,
    /** The owner's name when the project is someone else's (a workspace you were let into), null for yours. */
    owner: p ? projectOwnerLabel(p, me?.id) : null,
    teams: catalog.teams,
    agents: catalog.agents,
    projectTeams: catalog.teams.filter((tm) => p?.team_ids.includes(tm.id)),
    projectAgents: catalog.agents.filter((a) => p?.agent_ids.includes(a.id)),
    tasks: projectTasks.data ?? [],
    activity,
    update: useAction(async (i: ProjectInput) => unwrap(await projects.update(id, i)), () => t('saved')),
    remove: useAction(async () => unwrap(await projects.remove(id)), () => t('deleted')),
    toggleTeam: useAction(async (teamId: string, on: boolean) => unwrap(await projects.setTeam(id, teamId, on))),
    toggleAgent: useAction(async (agentId: string, on: boolean) => unwrap(await projects.setAgent(id, agentId, on))),
  } as const
}
