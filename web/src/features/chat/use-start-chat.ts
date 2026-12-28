import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { ChatPicks, Session } from '@/domain/models'
import { unwrap } from '@/domain/result'

/** Sends the first message of a new chat: with your CEO Manager, or with an agent in a project. Throws what went wrong. */
export function useStartChat() {
  const { sessions, manager } = useRepositories()
  const t = useTranslations('Chat')
  return async (to: { agentId: string; projectId?: string; manager: boolean }, prompt: string, uploads: string[], picks: ChatPicks): Promise<Session> => {
    if (to.manager) return unwrap(await manager.chat(prompt, undefined, uploads, picks))
    if (!to.projectId) throw new Error(t('needProject'))
    return unwrap(await sessions.start({ agent_id: to.agentId, project_id: to.projectId, prompt, ...picks, ...(uploads.length ? { uploads } : {}) }))
  }
}
