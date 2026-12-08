import { useTranslations } from 'use-intl'
import type { Project } from '@/domain/models'
import { projectOwnerLabel } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import type { ComboOption } from '@/ui/molecules'

type Pickable = Pick<Project, 'id' | 'name'> & Partial<Pick<Project, 'owner_id' | 'owner_name'>>

/**
 * Projects as dropdown options, with a "none / all" choice first when `first` is given. A project of
 * someone else's (a workspace you were let into) says whose it is, so two "Website"s can be told apart.
 */
export function useProjectOptions(): (projects: readonly Pickable[], first?: string) => ComboOption[] {
  const me = useMe()
  const t = useTranslations('Projects')
  return (projects, first) => [
    ...(first ? [{ value: '', label: first }] : []),
    ...projects.map((p) => {
      const owner = projectOwnerLabel(p, me?.id)
      return { value: p.id, label: p.name, hint: owner ? t('ownedBy', { name: owner }) : undefined }
    }),
  ]
}
