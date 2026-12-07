import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { TaskFilter, TaskInput, TaskMove } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { groupTasksByStatus } from '@/domain/services'
import { useAction, useCatalog } from '@/features/shared/use-action'

/** Task actions, shared by the Tasks board and the project page. */
export function useTaskActions() {
  const { tasks, sessions } = useRepositories()
  const t = useTranslations('Tasks')
  const r = useTranslations('Review')
  return {
    create: useAction(async (i: TaskInput) => unwrap(await tasks.create(i)), () => t('created')),
    update: useAction(async (id: string, i: TaskInput) => unwrap(await tasks.update(id, i)), () => t('saved')),
    remove: useAction(async (id: string) => unwrap(await tasks.remove(id)), () => t('deleted')),
    // A board move says what it did when it was more than a move (started, queued, accepted…).
    move: useAction(async (id: string, m: TaskMove) => unwrap(await tasks.move(id, m)), (r) => r.message || null),
    accept: useAction(async (id: string, merge: boolean) => unwrap(await tasks.accept(id, merge)), (r) => r.message),
    requestChanges: useAction(async (id: string, comment: string) => unwrap(await tasks.requestChanges(id, comment)), (r) => r.message),
    // What its agent left uncommitted, committed as you, so it can be merged.
    commit: useAction(async (sessionId: string) => unwrap(await sessions.commit(sessionId)), (x) => x.message),
    reviewAgain: useAction(async (id: string) => unwrap(await tasks.reviewAgain(id)), (x) => r('askedAgain', { name: x.review_by || r('reviewer') })),
  } as const
}

export function useTasksViewModel() {
  const { tasks } = useRepositories()
  const catalog = useCatalog()
  const [filter, setFilter] = useState<TaskFilter>({})
  const q = useQuery({ queryKey: ['tasks', filter], queryFn: async () => unwrap(await tasks.list(filter)) })
  return {
    ...catalog,
    loading: q.isPending || catalog.loading,
    error: q.error ?? catalog.error,
    retry: () => q.refetch(),
    filter,
    setFilter,
    tasks: q.data ?? [],
    columns: groupTasksByStatus(q.data ?? []),
    ...useTaskActions(),
  } as const
}
