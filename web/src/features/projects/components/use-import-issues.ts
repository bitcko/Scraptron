import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import type { Issue, IssueFilter } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useAction } from '@/features/shared/use-action'

/**
 * Importing GitHub issues into a project: the issues a worker lists for the filter last asked (only while the
 * dialog is open), and adding the picked ones as they are or for the Product Owner to refine.
 */
export function useImportIssues(projectId: string, asked: IssueFilter | null, open: boolean) {
  const { projects } = useRepositories()
  const list = useQuery({ queryKey: ['issues', projectId, asked], queryFn: async () => unwrap(await projects.issues(projectId, asked!)), enabled: open && !!asked, retry: false })
  const run = useAction(async (m: 'as_is' | 'refine', issues: Issue[]) => unwrap(await projects.importIssues(projectId, { repo: list.data!.repo, mode: m, issues })), (r) => r.message)
  return { list, run } as const
}
