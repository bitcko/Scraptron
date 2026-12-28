import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { PLAN_PAGE, type ManagerChange, type Plan, type PlanDecision } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { matchesSearch, planMatches, planOutcome } from '@/domain/services'
import { useAction, useCatalog } from '@/features/shared/use-action'

/** Approving and rejecting what the CEO Manager proposes: its plans, and its changes to the company. */
export function useDecisions() {
  const { manager } = useRepositories()
  const t = useTranslations('Manager')
  const decide = useAction(
    async (planId: string, decisions: PlanDecision[]) => unwrap(await manager.decide(planId, decisions)),
    (p) => {
      const { key, started, waiting, after } = planOutcome(p)
      return t(key, { n: started, waiting, after })
    },
  )
  const decideChange = useAction(
    async (id: string, approve: boolean) => unwrap(await manager.decideChange(id, approve)),
    (c) => (c.status === 'approved' ? c.result || t('changeApproved') : t('changeRejected')),
  )
  return { decide, decideChange } as const
}

/** The Product Owner's stories wait on their project's page. */
const isWork = (p: Plan) => p.kind !== 'stories'

/** What the CEO Manager proposed in one of its chats, to show there. */
export function useChatPlans(sessionId: string, on: boolean) {
  const { manager } = useRepositories()
  const f = { session_id: sessionId }
  const plans = useQuery({ queryKey: ['plans', 'chat', sessionId], queryFn: async () => unwrap(await manager.plans(f)), enabled: on })
  const changes = useQuery({ queryKey: ['manager-changes', 'chat', sessionId], queryFn: async () => unwrap(await manager.changes(f)), enabled: on })
  return { plans: (plans.data ?? []).filter(isWork), changes: changes.data ?? [] } as const
}

/** How much waits for you, from every chat, and in which chats. */
export function usePlansWaiting(on = true) {
  const { manager } = useRepositories()
  const plans = useQuery({ queryKey: ['plans', 'pending'], queryFn: async () => unwrap(await manager.plans({ status: 'pending' })), enabled: on })
  const changes = useQuery({ queryKey: ['manager-changes', 'pending'], queryFn: async () => unwrap(await manager.changes({ status: 'pending' })), enabled: on })
  const waiting = [...(plans.data ?? []).filter(isWork), ...(changes.data ?? [])]
  return { count: waiting.length, chats: waiting.map((x) => x.pm_session_id), loading: on && (plans.isPending || changes.isPending) } as const
}

/** The last decided one of a full page: there may be more after it. */
const next = (page: readonly (Plan | ManagerChange)[]) => {
  const decided = page.filter((x) => x.status !== 'pending')
  return decided.length >= PLAN_PAGE ? decided.at(-1)!.id : undefined
}

/** Every plan and company change: all that wait, and the past ones a page at a time. */
export function usePlansPanel() {
  const { manager } = useRepositories()
  const catalog = useCatalog()
  const plans = useInfiniteQuery({ queryKey: ['plans', 'all'], queryFn: async ({ pageParam }) => unwrap(await manager.plans({ before: pageParam })), initialPageParam: undefined as string | undefined, getNextPageParam: next })
  const changes = useInfiniteQuery({ queryKey: ['manager-changes', 'all'], queryFn: async ({ pageParam }) => unwrap(await manager.changes({ before: pageParam })), initialPageParam: undefined as string | undefined, getNextPageParam: next })
  // What the search box narrows the plans and changes to.
  const [query, setQuery] = useState('')
  const allPlans = (plans.data?.pages.flat() ?? []).filter(isWork)
  const allChanges = changes.data?.pages.flat() ?? []
  const plansFound = allPlans.filter((p) => planMatches(query, p))
  const changesFound = allChanges.filter((c) => matchesSearch(query, c.summary, c.result))
  return {
    ...useDecisions(),
    loading: catalog.loading || plans.isPending || changes.isPending,
    error: catalog.error ?? plans.error ?? changes.error,
    retry: () => void Promise.all([catalog.refetch(), plans.refetch(), changes.refetch()]),
    agents: catalog.agents,
    query,
    setQuery,
    /** Something waits or was decided before: worth a search box. */
    anything: allPlans.length + allChanges.length > 0,
    pending: plansFound.filter((p) => p.status === 'pending'),
    others: plansFound.filter((p) => p.status !== 'pending'),
    pendingChanges: changesFound.filter((c) => c.status === 'pending'),
    decidedChanges: changesFound.filter((c) => c.status !== 'pending'),
    morePlans: plans,
    moreChanges: changes,
  } as const
}
