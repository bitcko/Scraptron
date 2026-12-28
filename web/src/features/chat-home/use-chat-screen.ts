import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useRepositories } from '@/composition/repositories'
import { AppError } from '@/domain/errors/app-error'
import { AgentSchema, type Agent, type SessionDetail } from '@/domain/models'
import { unwrap } from '@/domain/result'
import type { ChatViewModel } from '@/features/chat/use-chat-panel'
import { useOpenChat } from '@/features/chat/use-open-chat'
import { useAction, useCatalog } from '@/features/shared/use-action'
import { routes } from '@/lib/routes'

/** An agent you can't open (a teammate's, or one that is gone), as far as its chat tells. */
const stranger = (s: SessionDetail): Agent => AgentSchema.parse({ id: s.agent_id, name: s.agent_name, provider: s.provider, created_at: s.created_at, updated_at: s.updated_at })

/** One chat on its own page: the chat, its agent, and where a new one like it starts. */
export function useChatScreen(id: string) {
  const { sessions, agents } = useRepositories()
  const catalog = useCatalog()
  const navigate = useNavigate()
  const chat = useOpenChat(id)
  const s = chat.session
  const listed = s && catalog.agents.find((a) => a.id === s.agent_id)
  const other = useQuery({ queryKey: ['agents', s?.agent_id], queryFn: async () => unwrap(await agents.get(s!.agent_id)), enabled: !!s && !catalog.loading && !listed, retry: false })
  const agent = listed ?? other.data ?? (s && other.isError ? stranger(s) : undefined)
  // Only the CEO Manager's chats have no project.
  const isBoss = !!s && !s.project_id
  // The Product Owner and the Scrum Master: not in the list of agents, and started from their project.
  const assistant = !!s && !isBoss && !listed && !!other.data
  const newChatLink = !s ? routes.home : assistant ? `${routes.project(s.project_id!)}?tab=plan` : routes.newChat(s.agent_id, s.project_id ?? undefined)
  const send = useAction(async (prompt: string, uploads: string[] = []) => unwrap(await sessions.send(id, prompt, uploads)))
  const vm: ChatViewModel = { ...chat, sessionId: id, projectId: s?.project_id ?? undefined, newChat: () => void navigate(newChatLink), send }
  const e = chat.error
  return {
    vm,
    agent,
    isBoss,
    assistant,
    newChatLink,
    projects: catalog.projects,
    loading: chat.loading || catalog.loading || (!!s && !agent),
    missing: e instanceof AppError && (e.code === 'not_found' || e.code === 'validation'),
    error: e ?? catalog.error,
    retry: () => { chat.retry(); void catalog.refetch() },
  } as const
}
