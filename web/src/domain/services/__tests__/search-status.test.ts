import { describe, expect, it } from 'vitest'
import type { Session } from '@/domain/models'
import { agentStatuses, agentStatusOf, countStates, liveAgentId, matchesSearch, normalizeSearch } from '@/domain/services'

let n = 0
function chat(p: Partial<Session>): Session {
  n++
  return {
    id: `s${n}`, agent_id: 'a1', agent_name: 'ada', project_id: 'p1', project_name: 'Billing', task_id: null, task_title: null, worker_id: 'w1', worker_name: 'Mac',
    user_id: null, user_name: null, provider: 'claude', title: `Chat ${n}`, status: 'running', branch: '', worktree: '', base_commit: '', cost_usd: 0,
    error: '', merged_at: null, pr_url: '', asleep: false, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', ...p,
  }
}

describe('search', () => {
  it('ignores case, accents and extra spaces', () => {
    expect(normalizeSearch('  José   PÉREZ ')).toBe('jose perez')
    expect(matchesSearch('jose', 'José')).toBe(true)
    expect(matchesSearch('  SARA ', 'Sara', 'backend-dev')).toBe(true)
  })

  it('needs every word, in any order and in any field', () => {
    expect(matchesSearch('fix login', 'Login page fix')).toBe(true)
    expect(matchesSearch('login codex', 'Login page', null, 'codex')).toBe(true)
    expect(matchesSearch('login rust', 'Login page', 'codex')).toBe(false)
  })

  it('matches everything when the query is empty', () => {
    expect(matchesSearch('', 'x')).toBe(true)
    expect(matchesSearch('   ', undefined)).toBe(true)
  })
})

describe('agent status', () => {
  it('is working with a running chat, active with an awake idle one, else inactive', () => {
    const m = agentStatuses([
      chat({ agent_id: 'w', status: 'starting', title: 'Start' }),
      chat({ agent_id: 'a', status: 'idle' }),
      chat({ agent_id: 'z', status: 'idle', asleep: true }),
      chat({ agent_id: 'f', status: 'failed' }),
      chat({ agent_id: 's', status: 'stopped' }),
    ])
    expect(agentStatusOf(m, 'w').state).toBe('working')
    expect(agentStatusOf(m, 'a').state).toBe('active')
    for (const id of ['z', 'f', 's', 'nobody']) expect(agentStatusOf(m, id).state).toBe('inactive')
  })

  it('prefers working over open, counts chats once, and names the latest task', () => {
    const m = agentStatuses([
      chat({ id: 'x1', status: 'idle', updated_at: '2026-12-01T12:00:00Z' }),
      chat({ id: 'x2', status: 'running', task_title: 'Older task', updated_at: '2026-12-01T09:00:00Z' }),
      chat({ id: 'x3', status: 'running', task_title: 'Newer task', updated_at: '2026-12-01T11:00:00Z' }),
      // The same chat again (it comes in both lists).
      chat({ id: 'x3', status: 'running', task_title: 'Newer task', updated_at: '2026-12-01T11:00:00Z' }),
    ])
    expect(agentStatusOf(m, 'a1')).toMatchObject({ state: 'working', count: 2, title: 'Newer task', sessionId: 'x3', projectId: 'p1' })
  })

  it('counts states and picks whom to follow', () => {
    const m = agentStatuses([
      chat({ agent_id: 'old', status: 'running', updated_at: '2026-12-01T08:00:00Z' }),
      chat({ agent_id: 'new', status: 'running', updated_at: '2026-12-01T09:00:00Z' }),
      chat({ agent_id: 'open', status: 'idle', updated_at: '2026-12-01T10:00:00Z' }),
    ])
    expect(countStates(m, ['old', 'new', 'open', 'idle'])).toEqual({ working: 2, active: 1, inactive: 1 })
    expect(liveAgentId(m, 'boss')).toBe('new')
    expect(liveAgentId(agentStatuses([chat({ agent_id: 'open', status: 'idle' })]), 'boss')).toBe('open')
    expect(liveAgentId(new Map(), 'boss')).toBe('boss')
  })
})
