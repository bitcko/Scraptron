import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { agentStatuses, agentStatusOf } from '@/domain/services'

/** Everyone's recent chats (the sidebar's tree reads the same list). Session events refresh every `sessions` key. */
export const SESSIONS_ALL_KEY = ['sessions', 'all'] as const
/** Chats starting or running a turn (the office reads the same list). */
export const SESSIONS_ACTIVE_KEY = ['sessions', { active: true }] as const

/**
 * What each agent is doing now (working, active or inactive), from its chats. Live session events keep it
 * current; the timer is a fallback for a lost event stream.
 */
export function useAgentStatuses() {
  const { sessions } = useRepositories()
  const all = useQuery({ queryKey: SESSIONS_ALL_KEY, queryFn: async () => unwrap(await sessions.list()), refetchInterval: 60_000 })
  // The recent list stops at 200 chats; the running ones come on their own so none is missed.
  const running = useQuery({ queryKey: SESSIONS_ACTIVE_KEY, queryFn: async () => unwrap(await sessions.list({ active: true })), refetchInterval: 20_000 })
  const statuses = useMemo(() => agentStatuses([...(running.data ?? []), ...(all.data ?? [])]), [running.data, all.data])
  return {
    statuses,
    /** Both lists came in, so "inactive" is known and not just "not loaded yet". */
    ready: all.isSuccess && running.isSuccess,
    of: (agentId: string) => agentStatusOf(statuses, agentId),
  } as const
}
