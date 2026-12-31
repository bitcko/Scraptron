import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AgentInput, AgentTool, ImportResult } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { agentStatusOf, agentsByTeam, countStates, matchesSearch, type AgentState } from '@/domain/services'
import { useAgentStatuses } from '@/features/shared/use-agent-status'
import { usePaged } from '@/features/shared/use-paged'
import { useActivityFeed } from '@/features/shared/use-activity-feed'
import { useAction, useCatalog } from '@/features/shared/use-action'

export function useAgentsViewModel() {
  const { agents } = useRepositories()
  const t = useTranslations('Agents')
  const catalog = useCatalog()
  const live = useAgentStatuses()
  const [search, setSearch] = useState('')
  const [state, setState] = useState<AgentState | ''>('')
  // Search by name, person name, role, when to use and tool; then by state.
  const found = useMemo(
    () => catalog.agents.filter((a) => matchesSearch(search, a.display_name, a.name, a.role, a.description, a.provider)),
    [catalog.agents, search],
  )
  const filtered = useMemo(() => (state ? found.filter((a) => agentStatusOf(live.statuses, a.id).state === state) : found), [found, state, live.statuses])
  const page = usePaged(filtered, `${search.trim()}|${state}`)
  return {
    ...catalog,
    search,
    setSearch,
    /** Only agents in this state ('' for all). */
    state,
    setState,
    /** How many of the agents the search found are in each state. */
    counts: countStates(live.statuses, found.map((a) => a.id)),
    statusOf: live.of,
    statusReady: live.ready,
    /** The agents shown, after search and state; `page` holds the ones on screen. */
    filtered,
    page,
    groups: agentsByTeam(catalog.teams, page.items),
    create: useAction(async (i: AgentInput) => unwrap(await agents.create(i)), () => t('created')),
    update: useAction(async (id: string, i: AgentInput) => unwrap(await agents.update(id, i)), () => t('saved')),
    remove: useAction(async (id: string) => unwrap(await agents.remove(id)), () => t('deleted')),
  } as const
}

/** Another model for an agent ('' for its tool's default), without opening its form. */
export function useSetAgentModel() {
  const { agents } = useRepositories()
  const t = useTranslations('Agents')
  return useAction(async (id: string, model: string) => unwrap(await agents.update(id, { model })), (a) => (a.model ? t('modelSet', { model: a.model }) : t('modelSetDefault')))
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
  const { agents, tasks } = useRepositories()
  const t = useTranslations('Agents')
  const catalog = useCatalog()
  const agent = useQuery({ queryKey: ['agents', id], queryFn: async () => unwrap(await agents.get(id)) })
  const agentTasks = useQuery({ queryKey: ['tasks', { assignee_id: id }], queryFn: async () => unwrap(await tasks.list({ assignee_id: id })) })
  const activity = useActivityFeed({ agent_id: id })
  const live = useAgentStatuses()
  const a = agent.data
  return {
    /** What it does now, from its chats. */
    status: live.of(id),
    statusReady: live.ready,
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
    activity,
    update: useAction(async (i: AgentInput) => unwrap(await agents.update(id, i)), () => t('saved')),
    remove: useAction(async () => unwrap(await agents.remove(id)), () => t('deleted')),
  } as const
}
