import { useRepositories } from '@/composition/repositories'
import type { NewIssue } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/** Opens a GitHub issue on a project's repository, with the person's own `gh` on a machine of theirs. */
export function useNewIssue(projectId: string) {
  const { projects } = useRepositories()
  return useAction(async (i: NewIssue) => unwrap(await projects.createIssue(projectId, i)), (r) => r.message)
}
