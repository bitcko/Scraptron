import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AccessToken } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Your personal access tokens: the list, making one (its secret comes back once) and revoking one. */
export function useAccessTokens() {
  const { people } = useRepositories()
  const t = useTranslations('AccessTokens')
  const q = useQuery({ queryKey: ['access-tokens'], queryFn: async () => unwrap(await people.accessTokens()) })
  return {
    tokens: q.data ?? [],
    make: useAction(async (v: { name: string; scope: AccessToken['scope'] }) => unwrap(await people.makeAccessToken(v.name.trim(), v.scope))),
    revoke: useAction(async (id: string) => unwrap(await people.revokeAccessToken(id)), () => t('revoked')),
  } as const
}
