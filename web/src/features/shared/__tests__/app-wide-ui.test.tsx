import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Session, SessionDetail } from '@/domain/models'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { AgentCompanion } from '@/features/office/components/agent-companion'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { renderApp } from '@/test/render-app'

// jsdom has no WebGL: the 3D robot is a stand-in that records what it was told.
const scene = vi.hoisted(() => ({ looks: [] as unknown[], moods: [] as string[], pokes: 0 }))
vi.mock('@/features/office/scene/companion', () => ({
  CompanionScene: class {
    setLook(l: unknown) { scene.looks.push(l) }
    setMood(m: string) { scene.moods.push(m) }
    setPointer() {}
    poke() { scene.pokes++ }
    dispose() {}
  },
}))

const NOW = '2026-12-09T10:00:00.000Z'
function seed() {
  const db = new LocalDb()
  const agent = (id: string, name: string, display_name = '', role = '', provider: 'claude' | 'codex' = 'claude') =>
    db.agents.push({ id, name, display_name, avatar: '', color: '#4f6bed', role, description: '', instructions: '', provider, model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app', created_at: NOW, updated_at: NOW })
  agent('a1', 'backend-dev', 'José', 'Backend engineer')
  agent('a2', 'reviewer', 'Linus', 'Reviewer', 'codex')
  agent('a3', 'writer', 'Grace', 'Docs')
  return db
}
let n = 0
function chat(p: Partial<Session>): SessionDetail {
  n++
  return {
    id: `s${n}`, agent_id: 'a1', agent_name: 'backend-dev', project_id: 'p1', project_name: 'Billing', task_id: null, task_title: null, worker_id: 'w1', worker_name: 'Mac',
    user_id: null, user_name: null, provider: 'claude', title: `Chat ${n}`, status: 'running', branch: '', worktree: '', base_commit: '', cost_usd: 0,
    error: '', merged_at: null, pr_url: '', asleep: false, created_at: NOW, updated_at: NOW, messages: [], live: '', queued: [], apps: [], ...p,
  }
}
/** Chats appear after the screen loaded, as a live event would bring them. */
const withChats = async (r: ReturnType<typeof renderApp>, chats: SessionDetail[]) => {
  await waitFor(() => expect(r.queryClient.isFetching()).toBe(0))
  ;(r.container.sessions as LocalSessionRepository).sessions.push(...chats)
  await act(() => r.queryClient.invalidateQueries({ queryKey: ['sessions'] }))
}

beforeEach(() => {
  localStorage.clear()
  scene.looks = []
  scene.moods = []
  scene.pokes = 0
})

describe('Agents page', () => {
  it('finds agents by person name without accents, by tool, and says when nothing matches', async () => {
    const user = userEvent.setup()
    renderApp(<AgentsScreen />, { db: seed() })
    const box = await screen.findByRole('searchbox', { name: 'Search agents' })

    await user.type(box, '  jose ')
    expect(screen.getByText('José')).toBeInTheDocument()
    expect(screen.queryByText('Linus')).not.toBeInTheDocument()

    await user.clear(box)
    await user.type(box, 'CODEX')
    expect(screen.getByText('Linus')).toBeInTheDocument()
    expect(screen.queryByText('José')).not.toBeInTheDocument()

    await user.clear(box)
    await user.type(box, 'nobody here')
    expect(screen.getByText('Nothing matches “nobody here”')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Clear search' }).at(-1)!)
    expect(box).toHaveValue('')
    expect(screen.getByText('Grace')).toBeInTheDocument()
  })

  it('shows who works, who waits and who rests, and filters by it', async () => {
    const user = userEvent.setup()
    const r = renderApp(<AgentsScreen />, { db: seed() })
    await withChats(r, [chat({ agent_id: 'a1', status: 'running', task_title: 'Fix the invoice sync' }), chat({ agent_id: 'a2', status: 'idle' }), chat({ agent_id: 'a3', status: 'stopped' })])

    const group = await screen.findByRole('group', { name: 'Show agents by status' })
    await waitFor(() => expect(within(group).getByRole('button', { name: /Working\s*1/ })).toBeInTheDocument())
    expect(within(group).getByRole('button', { name: /Active\s*1/ })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /Inactive\s*1/ })).toBeInTheDocument()
    expect(screen.getByText('Working on Fix the invoice sync')).toBeInTheDocument()

    await user.click(within(group).getByRole('button', { name: /Working/ }))
    expect(screen.getByText('José')).toBeInTheDocument()
    expect(screen.queryByText('Linus')).not.toBeInTheDocument()
    await user.click(within(group).getByRole('button', { name: /Inactive/ }))
    expect(screen.getByText('Grace')).toBeInTheDocument()
    expect(screen.queryByText('José')).not.toBeInTheDocument()
  })
})

describe('Long lists', () => {
  it('shows projects a page at a time and starts over for a new search', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    for (let i = 1; i <= 30; i++)
      db.projects.push({ id: `p${i}`, name: `Project ${String(i).padStart(2, '0')}`, description: '', status: 'active', repo_url: '', default_branch: 'main', workspace_kind: 'scratch', folder: '', reviewer_id: null, wip_limits: {}, issue_writeback: false, worktrees_in_folder: false, template: '', preferred_worker_id: null, created_at: NOW, updated_at: NOW })
    renderApp(<ProjectsScreen />, { db })
    expect(await screen.findByText('Showing 24 of 30')).toBeInTheDocument()
    expect(screen.queryByText('Project 25')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(screen.getByText('Project 30')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()

    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'project 1')
    // "project 1" finds 10 to 19 (and 01): all on the first page.
    expect(screen.getByText('Project 19')).toBeInTheDocument()
    expect(screen.queryByText('Project 20')).not.toBeInTheDocument()
  })
})

describe('Floating agent', () => {
  it('follows the agent at work, shows what it does, and opens its chat', async () => {
    const user = userEvent.setup()
    const r = renderApp(<AgentCompanion />, { db: seed() })
    await withChats(r, [chat({ id: 'c1', agent_id: 'a2', status: 'running', task_title: 'Review the release', updated_at: '2026-12-09T09:00:00Z' }), chat({ agent_id: 'a3', status: 'idle' })])

    const robot = await screen.findByRole('button', { name: /^Linus, working/ })
    await waitFor(() => expect(scene.moods.at(-1)).toBe('working'))
    expect(scene.looks.at(-1)).toMatchObject({ color: '#4f6bed' })

    await user.click(robot)
    expect(scene.pokes).toBe(1)
    const card = screen.getByRole('dialog', { name: 'What Linus is doing' })
    expect(within(card).getByText('Working on Review the release')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Agent page' })).toHaveAttribute('href', '/settings/agents/a2')

    // Grace waits with a chat open: pick her, and it keeps showing her.
    await user.click(within(card).getByRole('button', { name: 'Show Grace' }))
    expect(await screen.findByRole('button', { name: /^Grace, waiting for a message/ })).toBeInTheDocument()
    await waitFor(() => expect(scene.moods.at(-1)).toBe('active'))
    expect(localStorage.getItem('scraptron.companion.agent')).toBe('a3')
    await user.click(screen.getByRole('button', { name: 'Follow who works' }))
    expect(await screen.findByRole('button', { name: /^Linus, working/ })).toBeInTheDocument()
  })

  it('lists every other agent at work or with a chat open, however many there are', async () => {
    const user = userEvent.setup()
    const db = seed()
    for (let i = 10; i < 22; i++)
      db.agents.push({ id: `b${i}`, name: `helper-${i}`, display_name: `Helper ${i}`, avatar: '', color: '#4f6bed', role: '', description: '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app', created_at: NOW, updated_at: NOW })
    const r = renderApp(<AgentCompanion />, { db })
    await withChats(r, [
      chat({ agent_id: 'a2', status: 'running', updated_at: '2026-12-09T09:30:00Z' }),
      ...Array.from({ length: 12 }, (_, k) => chat({ agent_id: `b${k + 10}`, status: k % 2 ? 'idle' : 'running', updated_at: '2026-12-09T09:00:00Z' })),
    ])
    await user.click(await screen.findByRole('button', { name: /^Linus, working/ }))
    const card = screen.getByRole('dialog', { name: 'What Linus is doing' })
    expect(within(card).getByText('Also busy (12)')).toBeInTheDocument()
    for (let i = 10; i < 22; i++) expect(within(card).getByRole('button', { name: `Show Helper ${i}` })).toBeInTheDocument()
  })

  it('puts everyone else at work in a row beside it, each a link to its chat', async () => {
    const user = userEvent.setup()
    const r = renderApp(<AgentCompanion />, { db: seed() })
    await withChats(r, [
      chat({ id: 'c1', agent_id: 'a2', status: 'running', task_title: 'Review the release', updated_at: '2026-12-09T09:30:00Z' }),
      chat({ id: 'c2', agent_id: 'a3', status: 'running', task_title: 'Write the tests', updated_at: '2026-12-09T09:00:00Z' }),
      chat({ id: 'c3', agent_id: 'a1', status: 'idle' }),
    ])
    const row = await screen.findByRole('region', { name: 'Agents working now' })
    expect(within(row).getByText('2 agents working')).toBeInTheDocument()
    // The one the robot shows and the one only waiting are not in it.
    expect(within(row).getAllByRole('link')).toHaveLength(1)
    expect(within(row).getByRole('link', { name: 'Grace, working on Write the tests. Open the chat' })).toHaveAttribute('href', '/chat/c2')
    // Minimised, it still says how many work.
    await user.click(screen.getByRole('button', { name: 'Hide the floating agent' }))
    expect(screen.getByRole('button', { name: 'Show Linus. 2 agents working' })).toBeInTheDocument()
  })

  it('follows the Product Owner too, though it is not in the agents list', async () => {
    const db = seed()
    db.agents.push({ id: 'po', name: 'product-owner-1', display_name: 'Product Owner', avatar: '🧩', color: '#0e9f6e', role: 'Product Owner', description: '', instructions: '', provider: 'claude', model: '', default_model: '', permission_mode: 'manual', git_access: false, local: '', source: 'app', created_at: NOW, updated_at: NOW })
    db.assistants.push('po')
    const r = renderApp(<AgentCompanion />, { db })
    await screen.findByRole('button', { name: /^CEO Manager, resting/ })
    await withChats(r, [chat({ agent_id: 'po', agent_name: 'product-owner-1', status: 'running', title: 'Stories for to-dos' })])
    expect(await screen.findByRole('button', { name: /^Product Owner, working/ })).toBeInTheDocument()
    await waitFor(() => expect(scene.looks.at(-1)).toMatchObject({ color: '#0e9f6e' }))
  })

  it('shows the CEO Manager resting when no one works, and can be minimised', async () => {
    const user = userEvent.setup()
    renderApp(<AgentCompanion />, { db: seed() })
    const robot = await screen.findByRole('button', { name: /^CEO Manager, resting/ })
    await waitFor(() => expect(scene.looks.at(-1)).toMatchObject({ shape: 'hexagon' }))
    await user.click(screen.getByRole('button', { name: 'Hide the floating agent' }))
    expect(robot).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show CEO Manager' }))
    expect(await screen.findByRole('button', { name: /^CEO Manager, resting/ })).toBeInTheDocument()
  })
})
