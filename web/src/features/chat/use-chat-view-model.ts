import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { Agent, Project, SessionDetail } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { hasWorkspace, isActiveSession, isOwnWorker, reduceSession } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { useAction } from '@/features/shared/use-action'
import { useLiveEvent } from '@/features/shared/live-context'
import { useReadWhileOpen } from '@/features/notifications/use-notifications'

/**
 * Direct chat with one agent: pick a project, start or continue a session, follow it live.
 * `fixedProjectId` pins the project (the office of a project); `open` starts on one chat (a link to it).
 */
export function useChatViewModel(agent: Agent, projects: readonly Project[], fixedProjectId?: string, manager = false, open?: { projectId?: string; sessionId?: string }) {
  const { sessions, manager: managerRepo, workers } = useRepositories()
  const me = useMe()
  const qc = useQueryClient()
  const t = useTranslations('Chat')

  const withRepo = projects.filter(hasWorkspace)
  const preferred = withRepo.find((p) => agent.project_ids.includes(p.id)) ?? withRepo[0]
  const [projectId, setProjectId] = useState<string | undefined>(fixedProjectId ?? open?.projectId ?? preferred?.id)
  // Follow a pinned project, or fall back to the preferred one (set while rendering: no extra pass through an effect).
  if (fixedProjectId && projectId !== fixedProjectId) setProjectId(fixedProjectId)
  else if (!fixedProjectId && !projectId && preferred) setProjectId(preferred.id)

  // The manager's conversations are not tied to a project.
  const filter = manager ? { agent_id: agent.id } : { agent_id: agent.id, project_id: projectId }
  const list = useQuery({ queryKey: ['sessions', filter], queryFn: async () => unwrap(await sessions.list(filter)), enabled: manager || !!projectId })
  const [selectedId, setSelectedId] = useState<string | null | undefined>(open?.sessionId) // undefined: not chosen yet; null: new chat
  // Open the latest session by default.
  const sessionId = selectedId === undefined ? list.data?.[0]?.id ?? null : selectedId
  // Another agent or project: its latest chat. Not on the first render, which may open a linked chat.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setSelectedId(undefined)
  }, [agent.id, projectId])

  useReadWhileOpen(sessionId)
  const detailKey = ['session', sessionId]
  const detail = useQuery({ queryKey: detailKey, queryFn: async () => unwrap(await sessions.get(sessionId!)), enabled: !!sessionId })
  useLiveEvent((e) => {
    if (!sessionId) return
    qc.setQueryData<SessionDetail>(detailKey, (d) => (d ? reduceSession(d, e) : d))
  })

  const send = useAction(async (prompt: string, uploads: string[] = []) => {
    if (sessionId) return unwrap(await sessions.send(sessionId, prompt, uploads))
    if (manager) {
      const s = unwrap(await managerRepo.chat(prompt, undefined, uploads))
      setSelectedId(s.id)
      return s
    }
    if (!projectId) throw new Error(t('needProject'))
    const s = unwrap(await sessions.start({ agent_id: agent.id, project_id: projectId, prompt, ...(uploads.length ? { uploads } : {}) }))
    setSelectedId(s.id)
    return s
  })
  const stop = useAction(async () => sessionId && unwrap(await sessions.stop(sessionId)))
  const sendQueued = useAction(async () => sessionId && unwrap(await sessions.sendQueued(sessionId)))
  const removeQueued = useAction(async (q: number) => sessionId && unwrap(await sessions.removeQueued(sessionId, q)))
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

  const d = detail.data
  // Someone else's chat goes on only on a machine of yours (the server's `require_driver`), so say so
  // instead of offering a box that would be refused.
  const others = !!d?.user_id && !!me && d.user_id !== me.id
  const ws = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()), enabled: others })
  const readOnly = others && !!ws.data && !(d?.project_id && (!d.worker_id || ws.data.some((w) => w.id === d.worker_id && isOwnWorker(w))))
  return useMemo(
    () => ({
      projects: manager ? projects : withRepo,
      projectId,
      setProjectId: fixedProjectId || manager ? undefined : setProjectId,
      sessions: list.data ?? [],
      sessionId,
      selectSession: setSelectedId,
      newChat: () => setSelectedId(null),
      readOnly,
      session: sessionId ? d : undefined,
      loading: !!sessionId && detail.isPending,
      working: !!d && sessionId === d.id && isActiveSession(d),
      send,
      stop,
      sendQueued,
      removeQueued,
      queued: (sessionId && d?.queued) || [],
      diff,
      merge,
      pullRequest,
      undo,
      commit,
    }),
    [withRepo, projects, manager, projectId, fixedProjectId, list.data, sessionId, d, detail.isPending, send, stop, sendQueued, removeQueued, diff, merge, pullRequest, undo, commit, readOnly],
  )
}
