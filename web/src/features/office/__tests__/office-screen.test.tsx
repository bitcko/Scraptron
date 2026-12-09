import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { createContainer } from '@/composition/container'
import { AppProviders } from '@/composition/providers'
import { SessionDetailSchema } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { LocalAgentRepository, LocalDb, LocalProjectRepository, LocalTeamRepository, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { OfficeScreen } from '../components/office-screen'

// jsdom has no WebGL: a stand-in scene keeps what the screen gives it.
const scene = vi.hoisted(() => ({ sciFi: null as boolean | null, onPick: (_id: string) => {}, status: new Map<string, { working: boolean }>(), focused: [] as string[], planets: [] as { id: string; name: string }[], at: null as string | null }))
vi.mock('../scene/office-scene', () => ({
  MANAGER: '@manager',
  LOUNGE: '@lounge',
  HOME: '@home',
  OfficeScene: class {
    constructor(_host: HTMLElement, onPick: (id: string) => void) {
      scene.onPick = onPick
    }
    setRooms() {}
    setSystem(bodies: { id: string; name: string }[], focus: string | null) {
      scene.planets = bodies
      scene.at = focus
    }
    focusSystem() {}
    setSciFi(on: boolean) {
      scene.sciFi = on
    }
    setStatus(s: Map<string, { working: boolean }>) {
      scene.status = s
    }
    select() {}
    setInsetRight() {}
    focusLobby() {}
    focusRoom() {}
    focusAgent(id: string) {
      scene.focused.push(id)
    }
    dispose() {}
  },
}))

const running = (id: string, agent_id: string, title: string, status = 'running') =>
  SessionDetailSchema.parse({ id, agent_id, agent_name: agent_id, provider: 'claude', title, status, branch: '', worktree: '', base_commit: '', cost_usd: 0, error: '', created_at: '', updated_at: '' })

/** The office with one agent and the manager both at work (the local manager's agent id is "manager"). */
async function office(before?: (db: LocalDb) => Promise<void>) {
  const db = new LocalDb()
  await before?.(db)
  const team = unwrap(await new LocalTeamRepository(db).create({ name: 'Development' }))
  const agents = new LocalAgentRepository(db)
  const dev = unwrap(await agents.create({ name: 'backend-dev', team_ids: [team.id] }))
  const omar = unwrap(await agents.create({ name: 'frontend-dev', display_name: 'Omar', role: 'Builds the web app', team_ids: [team.id] }))
  unwrap(await agents.create({ name: 'designer', display_name: 'Dana', role: 'Draws the screens', team_ids: [team.id] }))
  // The local manager's agent id is "manager".
  const boss = unwrap(await agents.create({ name: 'ceo-manager', display_name: 'Manager' }))
  db.agents.find((a) => a.id === boss.id)!.id = 'manager'
  const container = createContainer({ mode: 'local', db })
  ;(container.sessions as LocalSessionRepository).sessions.push(running('s1', dev.id, 'Fix the login'), running('s2', 'manager', 'Plan the week'), running('s3', omar.id, 'Polish the header', 'idle'))
  render(
    <AppProviders container={container} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/office']}>
        <Routes>
          <Route path="/office" element={<OfficeScreen />} />
          <Route path="/ceo" element={<p>CEO page</p>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )
  return dev.id
}

describe('Office', () => {
  it("shows the manager at work on the deck, but counts only the agents' desks", async () => {
    const devId = await office()
    expect(await screen.findByText(/1 agent working/)).toBeInTheDocument()
    await waitFor(() => expect(scene.status.get('@manager')?.working).toBe(true))
    expect(scene.status.get(devId)?.working).toBe(true)
    expect(scene.status.has('manager')).toBe(false)
  })

  it("opens a chat with the manager when its robot is clicked, with a way to its page", async () => {
    await office()
    await screen.findByText(/working/)
    act(() => scene.onPick('@manager'))
    const panel = await screen.findByRole('complementary', { name: 'Chat with Manager' })
    expect(panel).toHaveTextContent('CEO Manager · plans the work, you approve')
    expect(scene.focused.at(-1)).toBe('@manager')
    await userEvent.click(screen.getByRole('link', { name: /Open the manager's page/ }))
    expect(await screen.findByText('CEO page')).toBeInTheDocument()
  })

  it('finds the manager too', async () => {
    await office()
    await userEvent.type(await screen.findByRole('combobox', { name: 'Find an agent' }), 'manag')
    await userEvent.click(await screen.findByRole('option', { name: /CEO Manager/ }))
    expect(await screen.findByRole('complementary', { name: 'Chat with Manager' })).toBeInTheDocument()
  })

  it('finds an agent by role, flies there and opens them', async () => {
    await office()
    const box = await screen.findByRole('combobox', { name: 'Find an agent' })
    await userEvent.type(box, 'web app')
    const option = await screen.findByRole('option', { name: /Omar/ })
    await waitFor(() => expect(option).toHaveTextContent('Active'))
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('complementary', { name: 'Chat with Omar' })).toBeInTheDocument()
    expect(scene.focused.at(-1)).toBeTruthy()
  })

  it('shows working, active and inactive as the Agents page does', async () => {
    await office()
    await userEvent.type(await screen.findByRole('combobox', { name: 'Find an agent' }), 'dev')
    // Omar has a chat open and waiting: active, not resting. The backend dev's chat runs.
    await waitFor(() => expect(screen.getByRole('option', { name: /Omar/ })).toHaveTextContent('Active'))
    expect(screen.getByRole('option', { name: /backend-dev/ })).toHaveTextContent('Working')
    await userEvent.clear(screen.getByRole('combobox', { name: 'Find an agent' }))
    await userEvent.type(screen.getByRole('combobox', { name: 'Find an agent' }), 'screens')
    expect(await screen.findByRole('option', { name: /Dana/ })).toHaveTextContent('Inactive')
  })

  it('says when no agent matches', async () => {
    await office()
    await userEvent.type(await screen.findByRole('combobox', { name: 'Find an agent' }), 'nobody here')
    expect(await screen.findByText('No agent matches “nobody here”')).toBeInTheDocument()
  })

  it("has a planet per project, and a click on one opens that project's office", async () => {
    let project = { id: '' }
    await office(async (db) => {
      project = unwrap(await new LocalProjectRepository(db).create({ name: 'Food app', repo_url: '/tmp/food' }))
    })
    await waitFor(() => expect(scene.planets.map((p) => p.name)).toContain('Food app'))
    expect(scene.at).toBeNull()
    act(() => scene.onPick(`@planet:${project.id}`))
    await waitFor(() => expect(scene.at).toBe(project.id))
    expect(await screen.findByRole('heading', { name: 'Food app office' })).toBeInTheDocument()
    act(() => scene.onPick('@planet:@home'))
    await waitFor(() => expect(scene.at).toBeNull())
  })

  it('renders while the teams still load after the projects arrived (a fresh reload)', async () => {
    const db = new LocalDb()
    unwrap(await new LocalProjectRepository(db).create({ name: 'Food app', repo_url: '/tmp/food' }))
    const container = createContainer({ mode: 'local', db })
    // Over the network the catalog's queries land one by one: the teams never do here.
    ;(container.teams as LocalTeamRepository).list = () => new Promise(() => {})
    render(
      <AppProviders container={container} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/office']}>
          <Routes><Route path="/office" element={<OfficeScreen />} /></Routes>
        </MemoryRouter>
      </AppProviders>,
    )
    await waitFor(() => expect(scene.planets.map((p) => p.name)).toContain('Food app'))
    expect(screen.getByRole('heading', { name: 'Office' })).toBeInTheDocument()
  })

  it('opens the navigator with rooms and agents, and a pick opens the chat', async () => {
    localStorage.removeItem('office.panel')
    await office()
    const nav = await screen.findByRole('navigation', { name: 'Navigator' })
    expect(await within(nav).findByRole('button', { name: /Development/ })).toBeInTheDocument()
    expect(within(nav).getByRole('button', { name: /Command deck/ })).toBeInTheDocument()
    await userEvent.click(await within(nav).findByRole('button', { name: /Omar/ }))
    expect(await screen.findByRole('complementary', { name: 'Chat with Omar' })).toBeInTheDocument()
    expect(scene.focused.at(-1)).toBeTruthy()
  })

  it('switches the left panel to tasks and closes it, and remembers it', async () => {
    localStorage.removeItem('office.panel')
    await office()
    const tools = await screen.findByRole('toolbar', { name: 'Office tools' })
    const tasks = within(tools).getByRole('button', { name: 'Tasks' })
    expect(tasks).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(tasks)
    expect(tasks).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('complementary', { name: 'Tasks' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Navigator' })).not.toBeInTheDocument()
    await userEvent.click(tasks)
    expect(screen.queryByRole('complementary', { name: 'Tasks' })).not.toBeInTheDocument()
    expect(localStorage.getItem('office.panel')).toBe('none')
    localStorage.removeItem('office.panel')
  })

  it("the rail's Find puts the cursor in the search box", async () => {
    await office()
    const tools = await screen.findByRole('toolbar', { name: 'Office tools' })
    await userEvent.click(within(tools).getByRole('button', { name: 'Find an agent' }))
    expect(screen.getByRole('combobox', { name: 'Find an agent' })).toHaveFocus()
  })

  it('turns the starships and rocks off and on, and remembers it', async () => {
    localStorage.removeItem('office.scifi')
    await office()
    const button = await screen.findByRole('button', { name: 'Sci-fi' })
    expect(button).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(scene.sciFi).toBe(true))
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(scene.sciFi).toBe(false)
    expect(localStorage.getItem('office.scifi')).toBe('off')
    localStorage.removeItem('office.scifi')
  })
})
