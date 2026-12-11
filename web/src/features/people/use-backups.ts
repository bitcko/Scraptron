import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Admins: the daily backup setting and its files, saving the setting, and a backup now. */
export function useBackups() {
  const { people } = useRepositories()
  const t = useTranslations('Backups')
  const q = useQuery({ queryKey: ['backups'], queryFn: async () => unwrap(await people.backups()) })
  return {
    data: q.data,
    save: useAction(async (s: { enabled: boolean; folder: string; keep: number }) => unwrap(await people.setBackups({ ...s, folder: s.folder.trim() })), () => t('saved')),
    now: useAction(async () => unwrap(await people.backupNow()), (r) => r.message),
  } as const
}
