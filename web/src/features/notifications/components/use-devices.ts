import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { DeviceKind } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Which kinds of notifications your own machines show as system notifications, and changing them. */
export function useDevices() {
  const { notifications } = useRepositories()
  const t = useTranslations('Notifications.devices')
  const q = useQuery({ queryKey: ['notifications', 'devices'], queryFn: async () => unwrap(await notifications.devices()) })
  return {
    kinds: q.data,
    save: useAction(async (kinds: DeviceKind[]) => unwrap(await notifications.setDevices(kinds)), () => t('saved')),
  } as const
}
