import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AgentInput, AgentTool, ImportResult } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { agentsByTeam } from '@/domain/services'
import { useAction, useCatalog } from '@/features/shared/use-action'

export function useAgentsViewModel() {
  const { agents } = useRepositories()
  const t = useTranslations('Agents')
  const catalog = useCatalog()
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? catalog.agents.filter((a) => `${a.name} ${a.role} ${a.description}`.toLowerCase().includes(q)) : catalog.agents
  }, [catalog.agents, search])
  return {
    ...catalog,
    search,
    setSearch,
    groups: agentsByTeam(catalog.teams, filtered),
    create: useAction(async (i: AgentInput) => unwrap(await agents.create(i)), () => t('created')),
    update: useAction(async (id: string, i: AgentInput) => unwrap(await agents.update(id, i)), () => t('saved')),
    remove: useAction(async (id: string) => unwrap(await agents.remove(id)), () => t('deleted')),
  } as const
}

/** Importing agents from one of your own machines: the machines you may import from, and the import. */
export function useImportAgents(open: boolean) {
  const { agents, workers } = useRepositories()
  const t = useTranslations('Agents')
  const q = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open })
  // Your own machines only: agent files are their person's (an admin manages others' but doesn't read them).
  const own = (q.data ?? []).filter((w) => w.own !== false && !w.share)
  return {
    loading: q.isPending,
    machines: own,
    run: useAction(async (workerId: string, tool: AgentTool) => unwrap(await agents.importAgents(workerId, tool)), (r) => importText(t, r)),
  } as const
}

/** What an import did, for its toast. */
function importText(t: ReturnType<typeof useTranslations<'Agents'>>, r: ImportResult) {
  return r.added.length || r.updated.length ? t('imported', { added: r.added.length, updated: r.updated.length, folder: r.folder }) : t('importNothing', { folder: r.folder })
}

export function useAgentViewModel(id: string) {
  const { agents, tasks, dashboard } = useRepositories()
  const t = useTranslations('Agents')
  const catalog = useCatalog()
  const agent = useQuery({ queryKey: ['agents', id], queryFn: async () => unwrap(await agents.get(id)) })
  const agentTasks = useQuery({ queryKey: ['tasks', { assignee_id: id }], queryFn: async () => unwrap(await tasks.list({ assignee_id: id })) })
  const activity = useQuery({ queryKey: ['activity', { agent_id: id }], queryFn: async () => unwrap(await dashboard.activity({ agent_id: id, limit: 20 })) })
  const a = agent.data
  return {
    loading: agent.isPending || catalog.loading,
    error: agent.error ?? catalog.error,
    notFound: (agent.error as { code?: string } | null)?.code === 'not_found',
    retry: () => agent.refetch(),
    agent: a,
    teams: catalog.teams,
    agentTeams: catalog.teams.filter((tm) => a?.team_ids.includes(tm.id)),
    agentProjects: catalog.projects.filter((p) => a?.project_ids.includes(p.id)),
    projects: catalog.projects,
    usedNames: catalog.agents.map((x) => x.display_name).filter(Boolean),
    tasks: agentTasks.data ?? [],
    activity: activity.data ?? [],
    update: useAction(async (i: AgentInput) => unwrap(await agents.update(id, i)), () => t('saved')),
    remove: useAction(async () => unwrap(await agents.remove(id)), () => t('deleted')),
  } as const
}
