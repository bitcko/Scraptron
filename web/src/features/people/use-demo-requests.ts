import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAuthStatus, useMe } from '@/features/auth/use-auth'
import { useAction } from '@/features/shared/use-action'

/** Admins: contact form requests, and on a demo server, a demo account made from one (the visitor is emailed; its first password is shown once, as a fallback). */
export function useDemoRequestsViewModel() {
  const { people } = useRepositories()
  const t = useTranslations('DemoRequests')
  const me = useMe()
  const admin = me?.role === 'admin'
  const q = useQuery({ queryKey: ['users', 'demo-requests'], queryFn: async () => unwrap(await people.demoRequests()), enabled: admin })
  return {
    admin,
    /** How long a demo account lasts; null when this isn't a demo server (then no accounts are made here). */
    demoDays: useAuthStatus().data?.demo_days ?? null,
    loading: admin && q.isPending,
    error: q.error,
    retry: () => q.refetch(),
    requests: q.data ?? [],
    makeAccount: useAction(async (id: string) => unwrap(await people.makeDemoAccount(id)), ),
    decline: useAction(async (id: string) => unwrap(await people.declineDemoRequest(id)), () => t('declined')),
  } as const
}
