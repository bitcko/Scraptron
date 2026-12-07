import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'

export function useDashboardViewModel() {
  const { dashboard } = useRepositories()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: async () => unwrap(await dashboard.get()), refetchInterval: 15_000 })
  const d = q.data
  return {
    loading: q.isPending,
    error: q.error,
    retry: () => q.refetch(),
    counts: d?.counts,
    activeSessions: d?.active_sessions.length ?? 0,
    pending: d?.pending ?? [],
    inProgress: d?.in_progress ?? [],
    completed: d?.completed ?? [],
    activity: d?.activity ?? [],
    /** First steps for a new account: what is done so far (each ticks itself). */
    setup: d
      ? { worker: !!d.setup.worker, agentTool: !!d.setup.agent_tool, agents: !!d.setup.agents, projects: !!d.setup.projects, chats: !!d.setup.chats }
      : null,
  } as const
}
