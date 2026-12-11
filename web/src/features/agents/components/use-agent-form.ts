import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'

/** The workers the agent form reads (while open) for the models each tool and model server offers. */
export function useAgentFormWorkers(open: boolean) {
  const { workers } = useRepositories()
  return useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: open }).data
}
