import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { PlanDecision } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { planOutcome } from '@/domain/services'
import { useAction, useCatalog } from '@/features/shared/use-action'

/** The CEO Manager: chat with the AI project manager, and approve or reject the plans and company changes it proposes. */
export function useManagerViewModel() {
  const { manager, agents } = useRepositories()
  const t = useTranslations('Manager')
  const catalog = useCatalog()
  const info = useQuery({ queryKey: ['manager'], queryFn: async () => unwrap(await manager.info()) })
  const agent = useQuery({
    queryKey: ['agents', info.data?.agent_id],
    queryFn: async () => unwrap(await agents.get(info.data!.agent_id)),
    enabled: !!info.data,
  })
  const plans = useQuery({ queryKey: ['plans'], queryFn: async () => unwrap(await manager.plans()), refetchInterval: 30_000 })
  const decide = useAction(
    async (planId: string, decisions: PlanDecision[]) => unwrap(await manager.decide(planId, decisions)),
    (p) => {
      const { key, started, waiting, after } = planOutcome(p)
      return t(key, { n: started, waiting, after })
    },
  )
  const changes = useQuery({ queryKey: ['manager-changes'], queryFn: async () => unwrap(await manager.changes()), refetchInterval: 30_000 })
  const decideChange = useAction(
    async (id: string, approve: boolean) => unwrap(await manager.decideChange(id, approve)),
    (c) => (c.status === 'approved' ? c.result || t('changeApproved') : t('changeRejected')),
  )
  // The Product Owner's stories wait on their project's page.
  const all = (plans.data ?? []).filter((p) => p.kind !== 'stories')
  return {
    loading: info.isPending || agent.isPending || catalog.loading,
    error: info.error ?? agent.error ?? catalog.error ?? plans.error ?? changes.error,
    retry: () => Promise.all([info.refetch(), plans.refetch(), changes.refetch()]),
    agent: agent.data,
    projects: catalog.projects,
    agents: catalog.agents,
    pending: all.filter((p) => p.status === 'pending'),
    others: all.filter((p) => p.status !== 'pending'),
    decide,
    pendingChanges: (changes.data ?? []).filter((c) => c.status === 'pending'),
    decidedChanges: (changes.data ?? []).filter((c) => c.status !== 'pending').slice(0, 10),
    decideChange,
  } as const
}
