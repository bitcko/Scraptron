import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useActivityFeed } from '@/features/shared/use-activity-feed'

export function useDashboardViewModel() {
  const { dashboard } = useRepositories()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: async () => unwrap(await dashboard.get()), refetchInterval: 15_000 })
  const d = q.data
  const activity = useActivityFeed({})
  return {
    loading: q.isPending,
    error: q.error,
    retry: () => q.refetch(),
    counts: d?.counts,
    activeSessions: d?.active_sessions.length ?? 0,
    /** The last 14 days for the charts, oldest first. */
    daily: d?.daily ?? [],
    pending: d?.pending ?? [],
    inProgress: d?.in_progress ?? [],
    completed: d?.completed ?? [],
    /** Recent activity, with older lines a page at a time. */
    activity,
    /** First steps for a new account: what is done so far (each ticks itself). */
    setup: d
      ? { worker: !!d.setup.worker, agentTool: !!d.setup.agent_tool, agents: !!d.setup.agents, projects: !!d.setup.projects, chats: !!d.setup.chats }
      : null,
  } as const
}
