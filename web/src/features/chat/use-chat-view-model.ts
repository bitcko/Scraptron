import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { Agent, Project } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { hasWorkspace } from '@/domain/services'
import { useAction } from '@/features/shared/use-action'
import { useChatPicks } from './use-chat-picks'
import { useOpenChat } from './use-open-chat'
import { useStartChat } from './use-start-chat'

/**
 * Chat beside another page (the office, a project's planning): pick a project, start or continue a chat, follow it
 * live. `fixedProjectId` pins the project; `open` starts on one chat; `pickers: false` for the assistants whose
 * machine and model are in their settings.
 */
export function useChatViewModel(agent: Agent, projects: readonly Project[], { fixedProjectId, manager = false, open, pickers = true }: { fixedProjectId?: string; manager?: boolean; open?: { projectId?: string; sessionId?: string }; pickers?: boolean } = {}) {
  const { sessions } = useRepositories()
  const start = useStartChat()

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

  const chat = useOpenChat(sessionId)
  const picks = useChatPicks(agent, projectId, manager, pickers && !sessionId)
  const send = useAction(async (prompt: string, uploads: string[] = []) => {
    if (sessionId) return unwrap(await sessions.send(sessionId, prompt, uploads))
    const s = await start({ agentId: agent.id, projectId, manager }, prompt, uploads, picks.picks)
    setSelectedId(s.id)
    picks.clear()
    return s
  })
  return {
    ...chat,
    projects: manager ? projects : withRepo,
    projectId,
    setProjectId: fixedProjectId || manager ? undefined : setProjectId,
    sessions: list.data ?? [],
    sessionId,
    selectSession: setSelectedId,
    newChat: () => setSelectedId(null),
    send,
    picks,
  }
}
export type SideChat = ReturnType<typeof useChatViewModel>
