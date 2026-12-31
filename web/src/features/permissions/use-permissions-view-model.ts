import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { AgentPermissions, PermissionChange } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { matchesSearch } from '@/domain/services'
import { useAction } from '@/features/shared/use-action'

/** What each of your agents may do in the app and on machines, and changing it (each change counts at once). */
export function usePermissionsViewModel() {
  const { agents } = useRepositories()
  const t = useTranslations('Permissions')
  const [search, setSearch] = useState('')
  const q = useQuery({ queryKey: ['agents', 'permissions'], queryFn: async () => unwrap(await agents.permissions()) })
  const all = q.data ?? []
  return {
    loading: q.isPending,
    error: q.error,
    retry: () => q.refetch(),
    search,
    setSearch,
    all,
    shown: all.filter((a) => matchesSearch(search, a.display_name, a.name, a.role)),
    change: useAction(
      async (a: AgentPermissions, c: PermissionChange) => unwrap(await agents.setPermissions(a.id, c)),
      (a) => t('saved', { name: a.display_name || a.name }),
    ),
  } as const
}
