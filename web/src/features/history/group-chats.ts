import type { HistoryChat } from '@/domain/models'

/** How the sidebar arranges your chats. */
export const GROUPINGS = ['project', 'agent'] as const
export type Grouping = (typeof GROUPINGS)[number]

export interface ChatGroup {
  /** The project's or agent's id; `ceo` for the CEO Manager's chats, which have no project. */
  key: string
  name: string
  chats: HistoryChat[]
}

/** Chats under their project or agent, in the order they come: the group with the newest chat first. */
export function groupChats(chats: readonly HistoryChat[], by: Grouping, names: { ceo: string; agent: (c: HistoryChat) => string }): ChatGroup[] {
  const groups = new Map<string, ChatGroup>()
  for (const c of chats) {
    const key = !c.project_id ? 'ceo' : by === 'project' ? c.project_id : c.agent_id
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { key, name: key === 'ceo' ? names.ceo : by === 'project' ? c.project_name : names.agent(c), chats: [] }))
    g.chats.push(c)
  }
  return [...groups.values()]
}

/** What a chat's dot says: working, waiting for you, failed, or nothing. */
export function chatState(s: Pick<HistoryChat, 'status' | 'asleep'>): 'working' | 'waiting' | 'failed' | 'quiet' {
  if (s.status === 'running' || s.status === 'starting') return 'working'
  if (s.status === 'failed') return 'failed'
  return s.status === 'idle' && !s.asleep ? 'waiting' : 'quiet'
}

/** The dot beside a chat, by its state. */
export const DOT = { working: 'scraptron-live bg-ok', waiting: 'border border-muted/70', failed: 'bg-danger', quiet: '' } as const
