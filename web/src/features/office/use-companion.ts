import { useQueries, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { Agent } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { agentStatusOf, liveAgentId, type AgentStatus } from '@/domain/services'
import { routes } from '@/lib/routes'
import { useCatalog } from '@/features/shared/use-action'
import { useAgentStatuses } from '@/features/shared/use-agent-status'

const PIN_KEY = 'scraptron.companion.agent'
const HIDE_KEY = 'scraptron.companion.hidden'

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* private mode: it just isn't remembered */
  }
}

/** Another agent at work or with a chat open, to switch to. */
export interface BusyAgent {
  agent: Agent
  status: AgentStatus
  /** Its chat (or its page, when the chat has no project). */
  link: string
}

/**
 * The floating agent in the page's corner: which agent it shows (the one you picked, else whoever worked last,
 * else the CEO Manager), what that agent does now, where its chat is, and the others who are busy.
 */
export function useCompanion() {
  const { agents, manager } = useRepositories()
  const catalog = useCatalog()
  const live = useAgentStatuses()
  const boss = useQuery({ queryKey: ['manager'], queryFn: async () => unwrap(await manager.info()) })
  const bossId = boss.data?.agent_id ?? null
  const [pinned, setPinned] = useState<string | null>(() => read(PIN_KEY))
  const [hidden, setHidden] = useState(() => read(HIDE_KEY) === '1')

  // The CEO Manager, the Product Owner and the Scrum Master aren't in the agents list, yet they work and chat
  // like the others: each one that shows up here is asked for on its own (the office asks for the manager the same way).
  const listed = (id: string) => catalog.agents.find((a) => a.id === id)
  const extraIds = catalog.loading ? [] : [...new Set([bossId, pinned, ...live.statuses.keys()])].filter((id): id is string => !!id && !listed(id))
  const extras = useQueries({
    queries: extraIds.map((id) => ({ queryKey: ['agents', id], queryFn: async () => unwrap(await agents.get(id)), retry: false })),
  })
  const extra = (id: string) => extras[extraIds.indexOf(id)]
  const known = (id: string): Agent | undefined => listed(id) ?? extra(id)?.data

  // A picked agent that is gone (removed, or no longer shared) is let go.
  const pin = pinned && (catalog.loading || known(pinned) || extra(pinned)?.isPending) ? pinned : null
  const followed = pin ?? liveAgentId(live.statuses, bossId)
  const agent = followed ? (known(followed) ?? null) : null
  const status = agentStatusOf(live.statuses, followed ?? '')

  /** Its chat: the one it works in, else the CEO page for the manager, else its page. */
  const linkOf = (id: string, s: AgentStatus) => (s.sessionId && s.projectId ? routes.agentChat(id, s.projectId, s.sessionId) : id === bossId ? routes.ceo : routes.agent(id))
  const busy: BusyAgent[] = [...live.statuses]
    .filter(([id]) => id !== followed)
    .map(([id, s]) => ({ agent: known(id), status: s, link: linkOf(id, s) }))
    .filter((x): x is BusyAgent => !!x.agent)
    .sort((a, b) => Number(b.status.state === 'working') - Number(a.status.state === 'working') || b.status.since.localeCompare(a.status.since))

  const isBoss = !!agent && agent.id === bossId
  const chatLink = agent ? linkOf(agent.id, status) : null

  return {
    ready: live.ready && !catalog.loading,
    agent,
    status,
    isBoss,
    chatLink,
    pageLink: !agent ? null : isBoss ? routes.ceo : routes.agent(agent.id),
    busy,
    /** Everyone else at work now, for the row beside the robot. */
    working: busy.filter((b) => b.status.state === 'working'),
    /** It shows the agent you picked rather than following whoever works. */
    pinned: !!pin,
    pick: (id: string | null) => {
      setPinned(id)
      write(PIN_KEY, id)
    },
    hidden,
    setHidden: (on: boolean) => {
      setHidden(on)
      write(HIDE_KEY, on ? '1' : null)
    },
  } as const
}
