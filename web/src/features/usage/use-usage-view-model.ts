import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'

/** The Usage page's report: your last 30 days, and shares' use this month against their caps. */
export function useUsageViewModel() {
  const { usage } = useRepositories()
  const q = useQuery({ queryKey: ['usage'], queryFn: async () => unwrap(await usage.report()) })
  const r = q.data
  return {
    demo: usage.demo,
    loading: q.isPending,
    error: q.error,
    retry: () => q.refetch(),
    report: r,
    maxDay: r ? Math.max(...r.days.map((d) => d.turns), 0) : 0,
  } as const
}

/** The Usage page is always there; kept for callers that ask. */
export function useUsageAvailable() {
  return true
}
