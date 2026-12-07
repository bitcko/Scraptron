import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { NewWorker, WorkerInput } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Workers: this Mac plus other machines joined with a token over the worker network. */
export function useWorkersViewModel() {
  const { workers, people } = useRepositories()
  const t = useTranslations('Workers')
  const list = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()) })
  const network = useQuery({ queryKey: ['workers', 'network'], queryFn: async () => unwrap(await workers.network()) })
  /** A token that is on screen right now (shown once after adding a machine or making a new token). */
  const [secret, setSecret] = useState<NewWorker | null>(null)

  const add = useAction(async (i: WorkerInput) => {
    const r = unwrap(await workers.create(i))
    setSecret(r)
    return r
  }, (r) => t('added', { name: r.worker.name }))
  const rotate = useAction(async (id: string) => {
    const r = unwrap(await workers.rotate(id))
    setSecret(r)
    return r
  }, () => t('rotated'))

  return {
    loading: list.isPending,
    error: list.error,
    retry: () => list.refetch(),
    workers: list.data ?? [],
    network: network.data ?? null,
    secret,
    closeSecret: () => setSecret(null),
    add,
    rotate,
    update: useAction(async (id: string, i: WorkerInput) => unwrap(await workers.update(id, i)), () => t('saved')),
    remove: useAction(async (id: string) => unwrap(await workers.remove(id)), () => t('removed')),
    /** Stop using a worker someone shared with you. */
    leave: useAction(async (id: string, me: string) => unwrap(await people.removeShare(id, me)), () => t('left')),
    setNetwork: useAction(
      async (enabled: boolean, address?: string) => unwrap(await workers.setNetwork(enabled, address)),
      (n) => (n.enabled ? t('networkOn') : t('networkOff')),
    ),
  } as const
}
