import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { HistoryFilter } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { useHistory, useSettled } from './use-history'

/** What a chat is doing, as people say it, and the statuses that mean it. */
export const STATES = { working: 'starting,running', waiting: 'idle', stopped: 'stopped', failed: 'failed' } as const
export type State = keyof typeof STATES

type Picks = { agent: string; person: string; worker: string; state: State | '' }
const NONE: Picks = { agent: '', person: '', worker: '', state: '' }

/** Every chat of a project you may see, whoever or whatever started it, narrowed by what you pick. */
export function useProjectChats(projectId: string) {
  const { sessions } = useRepositories()
  const [picks, setPicks] = useState(NONE)
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const q = useSettled(query).trim()
  const filter: HistoryFilter = {
    project_id: projectId,
    archived,
    limit: 30,
    ...(picks.agent && { agent_id: picks.agent }),
    ...(picks.person && { user_id: picks.person }),
    ...(picks.worker && { worker_id: picks.worker }),
    ...(picks.state && { status: STATES[picks.state] }),
    ...(q && { q }),
  }
  const choices = useQuery({ queryKey: ['history', 'filters', projectId], queryFn: async () => unwrap(await sessions.filters(projectId)) })
  return {
    ...useHistory(filter),
    choices: choices.data ?? { agents: [], people: [], workers: [] },
    picks,
    pick: (change: Partial<Picks>) => setPicks({ ...picks, ...change }),
    query,
    setQuery,
    archived,
    setArchived,
    narrowed: !!q || Object.values(picks).some(Boolean),
    clear: () => { setPicks(NONE); setQuery('') },
  } as const
}
