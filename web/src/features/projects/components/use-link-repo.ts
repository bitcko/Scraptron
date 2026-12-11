import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Creating a GitHub repository for a project's local folder and pushing it, from the worker that checked it. */
export function useLinkRepo(projectId: string, workerId: string) {
  const { projects } = useRepositories()
  const t = useTranslations()
  return useAction(
    async (v: { owner: string; name: string; private: boolean }) => unwrap(await projects.linkRepo(projectId, { worker_id: workerId, owner: v.owner, name: v.name.trim(), private: v.private })),
    (r) => t('Link.done', { repo: r.github }),
  )
}
