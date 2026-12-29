import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppRoutes } from '@/app/app'
import { createContainer } from '@/composition/container'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { LocalLiveEvents } from '@/data/http/event-stream'
import type { SessionDetail } from '@/domain/models'
import { groupChats } from '@/features/history/group-chats'
import { choose } from '@/test/choose'
import { renderApp } from '@/test/render-app'

async function company() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'Storefront', repo_url: '~/code/shop' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara', model: 'sonnet' })
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, project: p.value, agent: a.value }
}
let n = 0
const chat = (over: Partial<SessionDetail>): SessionDetail => {
  n++
  const at = new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString()
  return {
    id: `c${n}`, agent_id: 'a1', agent_name: 'backend-dev', project_id: 'p1', project_name: 'Storefront', task_id: null, worker_id: 'w1', worker_name: 'This Mac', provider: 'claude',
    title: `Chat ${n}`, status: 'idle', branch: '', worktree: '', base_commit: '', cost_usd: 0, error: '', merged_at: null, pr_url: '', asleep: false, created_at: at, updated_at: at, live: '', queued: [], apps: [], messages: [], ...over,
  }
}
const sidebar = () => within(screen.getByRole('region', { name: 'Your chats' }))
const box = () => screen.findByRole('textbox', { name: 'Message' }, { timeout: 4000 })

describe('Chat home', () => {
  beforeEach(() => localStorage.clear())

  it('shows what the agent left running, on the main chat page', async () => {
    const { db, project, agent } = await company()
    const container = createContainer({ mode: 'local', db })
    ;(container.sessions as LocalSessionRepository).sessions.push(chat({ id: 'c-run', agent_id: agent.id, project_id: project.id, apps: [{ id: 'a1', command: 'npm run dev', url: 'http://localhost:5200', here: true }] }))
    renderApp(<AppRoutes />, { container, route: '/chat/c-run' })
    const list = await screen.findByRole('list', { name: 'Running for this chat' }, { timeout: 4000 })
    expect(within(list).getByRole('button', { name: 'Stop npm run dev' })).toBeInTheDocument()
  })

  it('opens on a new chat with the CEO Manager, and goes to the chat once sent', async () => {
    const user = userEvent.setup()
    const { db } = await company()
    const r = renderApp(<AppRoutes />, { db })
    expect(await screen.findByRole('heading', { name: /Who should work on this/ })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveTextContent('CEO Manager')
    // The CEO Manager works for the whole company: no project to pick.
    expect(screen.getByText('All projects')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument()
    await user.type(await box(), 'Plan the launch{Enter}')
    expect(await screen.findByText('Hi, I am your CEO Manager.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Plan the launch' })).toBeInTheDocument()
    expect((r.container.sessions as LocalSessionRepository).sessions).toHaveLength(1)
    expect(await sidebar().findByRole('link', { name: /Plan the launch/ })).toHaveAttribute('aria-current', 'page')
  })

  it('starts a chat on the machine and model picked, and says which stays', async () => {
    const user = userEvent.setup()
    const { db } = await company()
    const r = renderApp(<AppRoutes />, { db })
    await choose(user, await screen.findByRole('combobox', { name: 'Agent' }), 'Sara')
    expect(await screen.findByRole('combobox', { name: 'Project' })).toHaveTextContent('Storefront')
    expect(await screen.findByText('Default (sonnet)')).toBeInTheDocument()
    await choose(user, screen.getByRole('combobox', { name: 'Worker' }), 'This Mac')
    await choose(user, screen.getByRole('combobox', { name: 'Model' }), 'opus')
    await user.type(await box(), 'Fix the cart{Enter}')
    expect(await screen.findByText('Hi, I am Sara.')).toBeInTheDocument()
    const s = (r.container.sessions as LocalSessionRepository).sessions[0]!
    expect([s.worker_id, s.model]).toEqual(['w1', 'opus'])
    // In the chat the machine is fixed; the model can still change.
    expect(screen.queryByRole('combobox', { name: 'Worker' })).not.toBeInTheDocument()
    expect(screen.getByText(/This chat stays on This Mac/)).toBeInTheDocument()
    await choose(user, screen.getByRole('combobox', { name: 'Model' }), 'haiku')
    await waitFor(() => expect(s.model).toBe('haiku'))
    await choose(user, screen.getByRole('combobox', { name: 'Model' }), 'Default (sonnet)')
    await waitFor(() => expect(s.model).toBeNull())
  })

  it('takes a model by name, and starts another agent from its own model', async () => {
    const user = userEvent.setup()
    const { db } = await company()
    renderApp(<AppRoutes />, { db })
    await choose(user, await screen.findByRole('combobox', { name: 'Agent' }), 'Sara')
    await choose(user, await screen.findByRole('combobox', { name: 'Model' }), 'Other model…')
    await user.type(screen.getByRole('textbox', { name: 'Model name' }), 'opus-next{Enter}')
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('opus-next')
    await choose(user, screen.getByRole('combobox', { name: 'Agent' }), 'CEO Manager')
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveAttribute('data-value', ''))
  })

  it('says why no chat can start, with the way out', async () => {
    const { db } = await company()
    const r = renderApp(<AppRoutes />, { db })
    ;(r.container.workers as LocalWorkerRepository).workers[0]!.online = false
    expect(await screen.findByText(/No worker is online/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Workers' })).toHaveAttribute('href', '/settings/workers')
  })

  it('opens with the agent and project of a link', async () => {
    const { db, agent, project } = await company()
    const c = createContainer({ mode: 'local', db })
    await c.projects.create({ name: 'Admin', repo_url: '~/code/admin' })
    renderApp(<AppRoutes />, { db, route: `/?agent=${agent.id}&project=${project.id}` })
    expect(await screen.findByRole('combobox', { name: 'Agent' })).toHaveTextContent('Sara')
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveTextContent('Storefront')
  })
})

describe('A chat’s page', () => {
  beforeEach(() => localStorage.clear())

  async function open(over: Partial<SessionDetail> = {}, route?: string) {
    const { db, agent, project } = await company()
    const r = renderApp(<AppRoutes />, { db, route: route ?? '/chat/x1' })
    const sessions = r.container.sessions as LocalSessionRepository
    await screen.findByText("This chat isn't here", {}, { timeout: 4000 })
    sessions.sessions.push(chat({ id: 'x1', title: 'Fix the cart', agent_id: agent.id, project_id: project.id, ...over }))
    await r.queryClient.invalidateQueries()
    return { ...r, sessions, agent, project }
  }

  it('opens old links to a chat on its agent’s page', async () => {
    await open({}, '/agents/whoever?project=p&chat=x1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Fix the cart' }, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Storefront' })).toBeInTheDocument()
  })

  it('is renamed by clicking its name; Escape leaves it', async () => {
    const user = userEvent.setup()
    const r = await open()
    await user.click(await screen.findByRole('button', { name: 'Fix the cart' }, { timeout: 4000 }))
    await user.keyboard('Never mind{Escape}')
    expect(r.sessions.sessions[0]!.title).toBe('Fix the cart')
    await user.click(screen.getByRole('button', { name: 'Fix the cart' }))
    await user.keyboard('Cart totals{Enter}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Cart totals' })).toBeInTheDocument()
    expect(await sidebar().findByRole('link', { name: /Cart totals/ })).toBeInTheDocument()
  })

  it('says so when it isn’t there, and offers a new one', async () => {
    const { db } = await company()
    renderApp(<AppRoutes />, { db, route: '/chat/nope' })
    expect(await screen.findByText("This chat isn't here", {}, { timeout: 4000 })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'New chat' })).toHaveAttribute('href', '/')
  })

  it('keeps the model of a chat that is locked to it', async () => {
    await open({ provider: 'codex', model_lock: 'Update this worker to change the model.' })
    expect(await screen.findByText('Update this worker to change the model.', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Model' })).not.toBeInTheDocument()
  })

  it('sends a new chat with the Product Owner to its project’s planning', async () => {
    const r = await open()
    const po = await r.container.manager.productOwner()
    if (!po.ok) throw new Error('po')
    r.sessions.sessions[0]!.agent_id = po.value.agent_id
    await r.queryClient.invalidateQueries()
    await waitFor(() => expect(within(screen.getByRole('main')).getByRole('link', { name: 'New chat' })).toHaveAttribute('href', `/projects/${r.project.id}?tab=plan`), { timeout: 4000 })
    expect(screen.queryByRole('combobox', { name: 'Model' })).not.toBeInTheDocument()
  })
})

describe('Chat history', () => {
  beforeEach(() => localStorage.clear())

  const seeded = async (...chats: Partial<SessionDetail>[]) => {
    const { db } = await company()
    const r = renderApp(<AppRoutes />, { db, route: '/projects' })
    const sessions = r.container.sessions as LocalSessionRepository
    await screen.findByText('Your chats will be here.')
    sessions.sessions.push(...chats.map((c) => chat(c)))
    await r.queryClient.invalidateQueries()
    return { ...r, sessions }
  }

  it('groups by project or agent, newest first, with the CEO Manager on its own', () => {
    const rows = [chat({ project_id: 'p2', project_name: 'Admin' }), chat({ project_id: null, project_name: '' }), chat({ project_id: 'p2', project_name: 'Admin', agent_id: 'a2' })].map((c) => ({ ...c, pinned: false, archived: false }))
    const names = { ceo: 'CEO Manager', agent: (c: { agent_id: string }) => c.agent_id }
    expect(groupChats(rows, 'project', names).map((g) => [g.name, g.chats.length])).toEqual([['Admin', 2], ['CEO Manager', 1]])
    expect(groupChats(rows, 'agent', names).map((g) => g.name)).toEqual(['a1', 'CEO Manager', 'a2'])
  })

  it('shows your chats, not what agents started among themselves', async () => {
    const user = userEvent.setup()
    await seeded({ title: 'Mine' }, { title: 'From a task', origin: 'task', status: 'running' }, { title: 'An agent asked', origin: 'agent' }, { title: 'A review', origin: 'auto' })
    expect(await sidebar().findByRole('link', { name: /Mine/ })).toBeInTheDocument()
    expect(sidebar().getByRole('link', { name: /^From a task.*Working.*Backend dev$/ })).toBeInTheDocument()
    expect(sidebar().queryByRole('link', { name: /An agent asked|A review/ })).not.toBeInTheDocument()
    expect(sidebar().getByRole('button', { name: 'Storefront' })).toHaveAttribute('aria-expanded', 'true')
    await user.click(sidebar().getByRole('radio', { name: 'Agent' }))
    expect(sidebar().getByRole('button', { name: 'Backend dev' })).toBeInTheDocument()
    expect(localStorage.getItem('scraptron.history.by')).toBe('agent')
  })

  it('finds, pins, renames and archives a chat', async () => {
    const user = userEvent.setup()
    const r = await seeded({ id: 'one', title: 'Fix the cart' }, { id: 'two', title: 'Write the docs' })
    await user.click(await sidebar().findByRole('button', { name: 'Actions for Fix the cart' }))
    await user.click(screen.getByRole('menuitem', { name: 'Pin' }))
    expect(await sidebar().findByRole('heading', { name: 'Pinned' })).toBeInTheDocument()
    // Pinned, it isn't listed a second time.
    expect(sidebar().getAllByRole('link', { name: /Fix the cart/ })).toHaveLength(1)

    await user.click(sidebar().getByRole('button', { name: 'Actions for Write the docs' }))
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }))
    await user.keyboard('Docs for the API{Enter}')
    expect(await sidebar().findByRole('link', { name: /Docs for the API/ })).toBeInTheDocument()

    await user.type(sidebar().getByRole('searchbox', { name: 'Search chats' }), 'api')
    await waitFor(() => expect(sidebar().queryByRole('link', { name: /Fix the cart/ })).not.toBeInTheDocument())
    expect(sidebar().getByRole('link', { name: /Docs for the API/ })).toBeInTheDocument()
    await user.clear(sidebar().getByRole('searchbox', { name: 'Search chats' }))

    await user.click(await sidebar().findByRole('button', { name: 'Actions for Fix the cart' }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(sidebar().queryByRole('link', { name: /Fix the cart/ })).not.toBeInTheDocument())
    await user.click(sidebar().getByRole('button', { name: 'Show archived chats' }))
    expect(await sidebar().findByRole('link', { name: /Fix the cart/ })).toBeInTheDocument()
    expect(r.sessions.marks.get('one')).toEqual({ pinned: true, archived: true })
  })

  it('shows older chats a page at a time, and hears of a pin made in another tab', async () => {
    const user = userEvent.setup()
    const r = await seeded(...Array.from({ length: 61 }, (_, i) => ({ id: `n${i}`, title: `Number ${i}` })))
    await sidebar().findByRole('link', { name: /Number 60/ })
    expect(sidebar().queryByRole('link', { name: /^Number 0\b.*Waiting/ })).not.toBeInTheDocument()
    await user.click(sidebar().getByRole('button', { name: 'Show more' }))
    expect(await sidebar().findByRole('link', { name: /^Number 0\b.*Waiting/ })).toBeInTheDocument()
    r.sessions.marks.set('n5', { pinned: true, archived: false })
    ;(r.container.live as LocalLiveEvents).emit({ type: 'mark', user_id: 'me', session_id: 'n5', pinned: true, archived: false })
    expect(await sidebar().findByRole('heading', { name: 'Pinned' })).toBeInTheDocument()
  })
})
