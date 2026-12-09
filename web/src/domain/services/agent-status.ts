// What an agent is doing now, from its chats (sessions): working, waiting for you, or not running.
import type { Session } from '../models'

/**
 * `working`: a chat is starting or running a turn. `active`: a chat is open and waiting for a message (idle and
 * awake). `inactive`: no chat is running (none, or all stopped, failed or asleep).
 */
export const AGENT_STATES = ['working', 'active', 'inactive'] as const
export type AgentState = (typeof AGENT_STATES)[number]

export interface AgentStatus {
  state: AgentState
  /** Chats working now (for `working`) or open (for `active`). */
  count: number
  /** The chat that decides the state: the latest working one, else the latest open one. */
  sessionId: string | null
  /** What it works on: the task's title, else the chat's. */
  title: string
  project: string
  projectId: string | null
  /** When that chat last changed. */
  since: string
}

const INACTIVE: AgentStatus = { state: 'inactive', count: 0, sessionId: null, title: '', project: '', projectId: null, since: '' }

const rank = (s: Pick<Session, 'status' | 'asleep'>): AgentState =>
  s.status === 'starting' || s.status === 'running' ? 'working' : s.status === 'idle' && !s.asleep ? 'active' : 'inactive'

/** Every agent with a chat that is working or open; an agent not in the map is inactive (`agentStatusOf`). */
export function agentStatuses(sessions: readonly Session[]): Map<string, AgentStatus> {
  const out = new Map<string, AgentStatus>()
  // Newest first, so the first chat of the winning state is the one shown.
  const sorted = [...sessions].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  // The same chat may come in more than one list (all chats, and the running ones).
  const seen = new Set<string>()
  for (const s of sorted) {
    if (seen.has(s.id)) continue
    seen.add(s.id)
    const state = rank(s)
    if (state === 'inactive') continue
    const cur = out.get(s.agent_id)
    if (cur && cur.state === 'working' && state === 'active') continue
    if (cur && cur.state === state) {
      cur.count++
      continue
    }
    out.set(s.agent_id, { state, count: 1, sessionId: s.id, title: s.task_title || s.title, project: s.project_name, projectId: s.project_id, since: s.updated_at })
  }
  return out
}

export const agentStatusOf = (m: ReadonlyMap<string, AgentStatus>, agentId: string): AgentStatus => m.get(agentId) ?? INACTIVE

/** How many agents are in each state, of these agents. */
export function countStates(m: ReadonlyMap<string, AgentStatus>, agentIds: readonly string[]): Record<AgentState, number> {
  const n: Record<AgentState, number> = { working: 0, active: 0, inactive: 0 }
  for (const id of agentIds) n[agentStatusOf(m, id).state]++
  return n
}

/**
 * The agent to follow when none is picked: the one that changed last among those working, else among those
 * open, else the fallback (the CEO Manager).
 */
export function liveAgentId(m: ReadonlyMap<string, AgentStatus>, fallback: string | null): string | null {
  let best: [string, AgentStatus] | null = null
  for (const e of m) {
    if (!best) best = e
    else if (e[1].state === 'working' && best[1].state !== 'working') best = e
    else if (e[1].state === best[1].state && e[1].since > best[1].since) best = e
  }
  return best?.[0] ?? fallback
}
