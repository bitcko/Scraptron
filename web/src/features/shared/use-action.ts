import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslations } from 'use-intl'
import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { errorMessage } from '@/ui/error-message'
import { useCommand } from './use-command'

/**
 * A write action: runs, shows a toast (success text or the error), then refreshes every query
 * (the data is local and small, so refetching everything is simplest and always right). `execute` answers as soon
 * as the write worked: a dialog closes then, not when every list has come back.
 */
export function useAction<A extends unknown[], R>(fn: (...a: A) => Promise<R>, success?: (r: R) => string | null) {
  const qc = useQueryClient()
  const t = useTranslations()
  return useCommand(async (...a: A) => {
    try {
      const r = await fn(...a)
      const msg = success?.(r)
      if (msg) toast.success(msg)
      return r
    } catch (e) {
      // Errors stay until closed: a toast that arrives after (a notification) would otherwise cover it
      // and its short timer would take it away before anyone reads what went wrong.
      toast.error(errorMessage(e, t), { duration: Infinity })
      throw e
    }
  }, () => qc.invalidateQueries())
}

/**
 * The empty list while a catalog query loads: one array, so screens that memoize on these lists
 * (or reset state when they change) see the same value on every render, not a new [] each time.
 */
const NONE: never[] = []

/** Projects, teams and agents: the lists most screens need for names, pickers and relations. */
export function useCatalog() {
  const { projects, teams, agents } = useRepositories()
  const p = useQuery({ queryKey: ['projects'], queryFn: async () => unwrap(await projects.list()) })
  const tm = useQuery({ queryKey: ['teams'], queryFn: async () => unwrap(await teams.list()) })
  const a = useQuery({ queryKey: ['agents'], queryFn: async () => unwrap(await agents.list()) })
  return {
    projects: p.data ?? NONE,
    teams: tm.data ?? NONE,
    agents: a.data ?? NONE,
    loading: p.isPending || tm.isPending || a.isPending,
    error: p.error ?? tm.error ?? a.error,
    refetch: () => Promise.all([p.refetch(), tm.refetch(), a.refetch()]),
  }
}
