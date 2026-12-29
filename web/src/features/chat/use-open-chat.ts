import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRepositories } from '@/composition/repositories'
import type { QueuedMessage, RunningApp, SessionDetail } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { isActiveSession, isOwnWorker, reduceSession } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { useReadWhileOpen } from '@/features/notifications/use-notifications'
import { useLiveEvent } from '@/features/shared/live-context'
import { useAction } from '@/features/shared/use-action'

const NONE: QueuedMessage[] = []
const NO_APPS: RunningApp[] = []

/** One chat by its id (null: none yet), live, with everything a person does in it but the first message. */
export function useOpenChat(sessionId: string | null) {
  const { sessions, workers } = useRepositories()
  const me = useMe()
  const qc = useQueryClient()
  useReadWhileOpen(sessionId)
  const detailKey = ['session', sessionId]
  const detail = useQuery({ queryKey: detailKey, queryFn: async () => unwrap(await sessions.get(sessionId!)), enabled: !!sessionId, retry: false })
  useLiveEvent((e) => {
    if (!sessionId) return
    qc.setQueryData<SessionDetail>(detailKey, (d) => (d ? reduceSession(d, e) : d))
  })

  const stop = useAction(async () => sessionId && unwrap(await sessions.stop(sessionId)))
  const sendQueued = useAction(async () => sessionId && unwrap(await sessions.sendQueued(sessionId)))
  const removeQueued = useAction(async (q: number) => sessionId && unwrap(await sessions.removeQueued(sessionId, q)))
  const stopApp = useAction(async (app: string) => {
    if (!sessionId) return
    unwrap(await sessions.stopApp(sessionId, app))
    await detail.refetch()
  })
  const diff = useQuery({ queryKey: ['diff', sessionId], queryFn: async () => unwrap(await sessions.diff(sessionId!)), enabled: false, retry: false })
  // Bringing the chat's work home: into the project's base branch, or as a pull request.
  const merge = useAction(async () => unwrap(await sessions.merge(sessionId!)), (r) => r.message)
  const pullRequest = useAction(async () => unwrap(await sessions.pullRequest(sessionId!)), (r) => r.message)
  // A project without git: put the folder back as it was before the last turn.
  const undo = useAction(async () => unwrap(await sessions.undo(sessionId!)), (r) => r.message)
  // What the agent left uncommitted, committed as you; the Changes then show what's on the branch.
  const commit = useAction(async () => {
    const r = unwrap(await sessions.commit(sessionId!))
    await diff.refetch()
    return r
  }, (r) => r.message)
  /** The model it goes on with from the next message (null: the agent's own). */
  const setModel = useAction(async (model: string | null) => unwrap(await sessions.update(sessionId!, { model })))

  const d = sessionId ? detail.data : undefined
  // Someone else's chat goes on only on a machine of yours (the server's `require_driver`), so say so
  // instead of offering a box that would be refused.
  const others = !!d?.user_id && !!me && d.user_id !== me.id
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: others })
  const readOnly = others && !!ws.data && !(d?.project_id && (!d.worker_id || ws.data.some((w) => w.id === d.worker_id && isOwnWorker(w))))
  return {
    session: d,
    loading: !!sessionId && detail.isPending,
    error: sessionId ? detail.error : null,
    retry: () => void detail.refetch(),
    working: !!d && sessionId === d.id && isActiveSession(d),
    readOnly,
    queued: d?.queued ?? NONE,
    apps: d?.apps ?? NO_APPS,
    pictureUrl: (picture: string) => sessions.pictureUrl(sessionId ?? '', picture),
    stopApp,
    stop,
    sendQueued,
    removeQueued,
    diff,
    merge,
    pullRequest,
    undo,
    commit,
    setModel,
  } as const
}
export type OpenChat = ReturnType<typeof useOpenChat>
