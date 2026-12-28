import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useRepositories } from '@/composition/repositories'
import type { Project } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { hasWorkspace } from '@/domain/services'
import type { ChatViewModel } from '@/features/chat/use-chat-panel'
import { useChatPicks } from '@/features/chat/use-chat-picks'
import { useOpenChat } from '@/features/chat/use-open-chat'
import { useStartChat } from '@/features/chat/use-start-chat'
import { useAction, useCatalog } from '@/features/shared/use-action'
import { routes } from '@/lib/routes'

const AGENT_KEY = 'scraptron.chat.agent'
const PROJECT_KEY = 'scraptron.chat.project'
const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode: it just isn't remembered */
  }
}

/** Your CEO Manager as an agent (made by the server when it is first asked for). */
export function useBoss() {
  const { agents, manager } = useRepositories()
  const info = useQuery({ queryKey: ['manager'], queryFn: async () => unwrap(await manager.info()) })
  const id = info.data?.agent_id
  const agent = useQuery({ queryKey: ['agents', id], queryFn: async () => unwrap(await agents.get(id!)), enabled: !!id })
  return { id, agent: agent.data, loading: info.isPending || (!!id && agent.isPending), error: info.error ?? agent.error, retry: () => void Promise.all([info.refetch(), agent.refetch()]) }
}

/** Projects a chat can be started in: with somewhere to work, and yours to change. */
const startable = (p: Project) => hasWorkspace(p) && p.status !== 'archived' && p.my_role !== 'viewer'

/**
 * The home page: the first message of a new chat, and who gets it. The agent and project are the link's
 * (`/?agent=…&project=…`), else the ones you used last on this browser, else the CEO Manager.
 */
export function useChatHome(agentId?: string) {
  const catalog = useCatalog()
  const boss = useBoss()
  const start = useStartChat()
  const navigate = useNavigate()
  const [link] = useSearchParams()
  const [picked, setPicked] = useState<{ agent?: string; project?: string }>({})

  const people = boss.agent ? [boss.agent, ...catalog.agents] : catalog.agents
  const wanted = [picked.agent, agentId, link.get('agent'), read(AGENT_KEY)]
  const agent = wanted.map((id) => people.find((a) => a.id === id)).find(Boolean) ?? people[0]
  const isBoss = !!agent && agent.id === boss.id
  const own = catalog.projects.filter(startable)
  const projects = agent ? [...own].sort((a, b) => Number(agent.project_ids.includes(b.id)) - Number(agent.project_ids.includes(a.id))) : own
  const project = isBoss ? undefined : ([picked.project, link.get('project'), read(PROJECT_KEY)].map((id) => projects.find((p) => p.id === id)).find(Boolean) ?? projects[0])

  const chat = useOpenChat(null)
  const picks = useChatPicks(agent, project?.id, isBoss)
  const send = useAction(async (prompt: string, uploads: string[] = []) => {
    const s = await start({ agentId: agent!.id, projectId: project?.id, manager: isBoss }, prompt, uploads, picks.picks)
    write(AGENT_KEY, agent!.id)
    if (project) write(PROJECT_KEY, project.id)
    void navigate(routes.chat(s.id))
    return s
  })
  const vm: ChatViewModel = { ...chat, sessionId: null, projectId: project?.id, newChat: () => {}, send, picks }
  return {
    loading: catalog.loading || boss.loading,
    error: catalog.error ?? boss.error,
    retry: () => { boss.retry(); void catalog.refetch() },
    agent,
    agents: catalog.agents,
    boss: boss.agent,
    isBoss,
    setAgent: (id: string) => setPicked({ ...picked, agent: id }),
    projects,
    allProjects: catalog.projects,
    project,
    setProject: (id: string) => setPicked({ ...picked, project: id }),
    vm,
  } as const
}
