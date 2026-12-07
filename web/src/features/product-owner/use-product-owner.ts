import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { PlanDecision } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** The Product Owner on a project: its agent (made on first use) and the stories it proposed, waiting. */
export function useProductOwner(projectId: string) {
  const { manager, agents } = useRepositories()
  const t = useTranslations('ProductOwner')
  const po = useQuery({ queryKey: ['product-owner'], queryFn: async () => unwrap(await manager.productOwner()) })
  const agent = useQuery({ queryKey: ['agents', po.data?.agent_id], queryFn: async () => unwrap(await agents.get(po.data!.agent_id)), enabled: !!po.data })
  const plans = useQuery({ queryKey: ['plans'], queryFn: async () => unwrap(await manager.plans()) })
  const decide = useAction(
    async (planId: string, decisions: PlanDecision[]) => unwrap(await manager.decide(planId, decisions)),
    (p) => {
      const n = p.tasks.filter((x) => x.kind === 'story' && x.status === 'backlog').length
      return n ? t('added', { n }) : t('rejected')
    },
  )
  return {
    agent: agent.data,
    loading: po.isPending || agent.isPending,
    proposals: (plans.data ?? []).filter((p) => p.kind === 'stories' && p.project_id === projectId && p.status === 'pending'),
    decide,
  } as const
}
