import { useQuery } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import { unwrap } from '@/domain/result'

/**
 * A project's files, read from the machine they are on while the card is open: the folder at `path`, and the
 * chosen `file`'s content when there is one.
 */
export function useProjectFiles(projectId: string, path: string, file: string | null, open: boolean) {
  const { projects } = useRepositories()
  const list = useQuery({ queryKey: ['files', projectId, path], queryFn: async () => unwrap(await projects.files(projectId, path, false)), enabled: open, retry: false })
  const read = useQuery({ queryKey: ['file', projectId, file], queryFn: async () => unwrap(await projects.files(projectId, file!, true)), enabled: open && !!file, retry: false })
  return { list, read } as const
}
