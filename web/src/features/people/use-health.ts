import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Admins: the server's health (checked every 30 seconds) and clearing the list of recent errors. */
export function useHealth() {
  const { people } = useRepositories()
  const t = useTranslations('Health')
  const q = useQuery({ queryKey: ['health'], queryFn: async () => unwrap(await people.health()), refetchInterval: 30_000 })
  return {
    health: q.data,
    clear: useAction(async () => unwrap(await people.clearErrors()), () => t('cleared')),
  } as const
}
