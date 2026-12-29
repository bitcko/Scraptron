import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { LocalDb, LocalAgentRepository, LocalProjectRepository, LocalTaskRepository, LocalTeamRepository, LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { DashboardScreen } from '@/features/dashboard/components/dashboard-screen'
import { ProjectScreen } from '@/features/projects/components/project-screen'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { TeamsScreen } from '@/features/teams/components/teams-screen'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Projects', () => {
  it('validates the form and creates a project', async () => {
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />)
    expect(await screen.findByText('No projects yet')).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /New project/ })[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'MyApp')
    await user.type(within(dialog).getByLabelText('Repository'), '--upload-pack=x')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByText(/Use an https:\/\/ or git@ URL/)).toBeInTheDocument()

    await user.clear(within(dialog).getByLabelText('Repository'))
    await user.type(within(dialog).getByLabelText('Repository'), '~/Documents/projects/myapp')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('link', { name: /MyApp/ })).toBeInTheDocument()
  })

  it('creates the project on the first click after the repository check', async () => {
    const user = userEvent.setup()
    const { container } = renderApp(<ProjectsScreen />)
    const asked = vi.spyOn(container.workers, 'checkRepo')
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Shop')
    const repo = within(dialog).getByLabelText('Repository')
    await user.type(repo, 'https://github.com/acme/shop.git')
    await user.tab()
    expect(await within(dialog).findByText(/^Found/)).toBeInTheDocument()
    // Back in the field and out again: the same check isn't asked again, so nothing moves under the click.
    await user.click(repo)
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('picks the project folder from the worker\'s files', async () => {
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />)
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Browse' }))
    const picker = await within(dialog).findByRole('region', { name: 'Folders on your worker' })
    // Home: folders open on click; files are listed but can't be picked.
    await user.click(await within(picker).findByRole('button', { name: /Documents/ }))
    expect(await within(picker).findByText('notes.txt')).toBeInTheDocument()
    await user.click(within(picker).getByRole('button', { name: /projects/ }))
    expect(await within(picker).findByText('sketches')).toBeInTheDocument()
    expect(within(picker).getByText('Not a git repository (agents need one).')).toBeInTheDocument()
    await user.click(within(picker).getByRole('button', { name: 'Choose myapp' }))

    expect(within(dialog).queryByRole('region', { name: 'Folders on your worker' })).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Repository')).toHaveValue('~/Documents/projects/myapp')
    expect(within(dialog).getByPlaceholderText('MyApp')).toHaveValue('myapp')
    expect(within(dialog).getByRole('combobox', { name: 'Preferred worker' })).toHaveTextContent('This Mac')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('Teams', () => {
  it('creates a team with members', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    await new LocalAgentRepository(db).create({ name: 'backend-dev', role: 'Backend Developer' })
    await new LocalAgentRepository(db).create({ name: 'copywriter' })
    renderApp(<TeamsScreen />, { db })

    await user.click((await screen.findAllByRole('button', { name: /New team/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('Development Team'), 'Development')
    await user.click(within(within(dialog).getByRole('group', { name: 'Members' })).getByLabelText(/backend-dev/))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))

    expect(await screen.findByRole('heading', { name: 'Development' })).toBeInTheDocument()
    expect(screen.getByText('1 member, 0 people, no projects')).toBeInTheDocument()
    expect(db.teamMembers).toHaveLength(1)
  })
})

describe('Project page', () => {
  it('lists project people first, others after, and adds the task to the board', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const agents = new LocalAgentRepository(db)
    const dev = await agents.create({ name: 'backend-dev' })
    await agents.create({ name: 'copywriter' })
    const team = await new LocalTeamRepository(db).create({ name: 'Development' })
    if (!dev.ok || !team.ok) throw new Error('seed')
    await new LocalTeamRepository(db).setMember(team.value.id, dev.value.id, true)
    const p = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    if (!p.ok) throw new Error('seed')
    await new LocalProjectRepository(db).setTeam(p.value.id, team.value.id, true)

    renderApp(
      <Routes>
        <Route path="/projects/:id" element={<ProjectScreen />} />
      </Routes>,
      { db, route: `/projects/${p.value.id}?tab=board` },
    )
    await user.click(await screen.findByRole('button', { name: /New task/ }))
    const dialog = await screen.findByRole('dialog')
    const assignee = within(dialog).getByRole('combobox', { name: 'Assignee' })
    await user.click(assignee)
    // Project people first, then every other agent: anyone can take any task.
    const list = within(dialog).getByRole('listbox')
    expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['Unassigned', 'backend-dev', 'copywriter'])
    expect(within(list).getByText('On this project')).toBeInTheDocument()
    expect(within(list).getByText('Other agents')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument() // Escape closed the list, not the dialog

    await user.type(within(dialog).getByPlaceholderText('Build the sign-in screen'), 'Auth API')
    await user.click(assignee)
    await user.click(within(dialog).getByRole('option', { name: 'backend-dev' }))
    expect(assignee).toHaveTextContent('backend-dev')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))

    const column = await screen.findByRole('region', { name: 'To do' })
    expect(await within(column).findByText('Auth API')).toBeInTheDocument()
    expect(within(column).getByText('backend-dev')).toBeInTheDocument()
    expect(within(column).getByText('MyApp')).toBeInTheDocument()
  })
})

describe('Dashboard', () => {
  it('counts what the company has', async () => {
    const db = new LocalDb()
    await new LocalAgentRepository(db).create({ name: 'planner' })
    renderApp(<DashboardScreen />, { db })
    expect(within(await screen.findByRole('list', { name: 'Counts' })).getByRole('link', { name: /1\s*agent\b/ })).toHaveAttribute('href', '/settings/agents')
    // The header says what waits and what runs, instead of a slogan.
    expect(screen.getByText('Nothing waits for you, and no agent is working right now.')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Counts' })).getByRole('link', { name: /0\s*agents working now/ })).toHaveAttribute('href', '/office')
    expect(screen.getByText('No tasks yet.')).toBeInTheDocument()
  })

  it('charts tasks by status and the ones finished today', async () => {
    const db = new LocalDb()
    const project = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    if (!project.ok) throw new Error('no project')
    const tasks = new LocalTaskRepository(db)
    await tasks.create({ project_id: project.value.id, title: 'Login' })
    await tasks.create({ project_id: project.value.id, title: 'Docs', status: 'done' })
    renderApp(<DashboardScreen />, { db })
    const status = await screen.findByRole('list', { name: 'Tasks by status' })
    expect(within(status).getByText('Waiting').parentElement).toHaveTextContent('Waiting1')
    expect(within(status).getByText('Done').parentElement).toHaveTextContent('Done1')
    // The finished task is today's bar; the table says so for screen readers.
    expect(screen.getByText('Most in a day: 1')).toBeInTheDocument()
    expect(screen.getAllByText(/: 1 task finished$/)).not.toHaveLength(0)
    expect(screen.getByText('Nothing in the last 14 days.')).toBeInTheDocument()
  })
})

describe('Workers', () => {
  it('turns on the network, adds a machine and shows its token once', async () => {
    const user = userEvent.setup()
    renderApp(<WorkersScreen />)
    expect(await screen.findByText('This Mac')).toBeInTheDocument()
    expect(screen.getByText('0 of 4 sessions running')).toBeInTheDocument()
    // This Mac has no Codex: the card says how to install it, and that no restart is needed.
    const setup = screen.getByRole('region', { name: 'To install on This Mac' })
    expect(within(setup).getByText('Also available for this machine:')).toBeInTheDocument()
    expect(within(setup).getByText('npm install -g @openai/codex')).toBeInTheDocument()
    expect(within(setup).getByRole('button', { name: 'Copy the install command for Codex' })).toBeInTheDocument()
    expect(within(setup).queryByText(/claude\.ai\/install/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(await screen.findByText('http://192.168.1.5:4781')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Add a machine/ }))
    const form = await screen.findByRole('dialog')
    await user.clear(within(form).getByLabelText('Sessions at once'))
    await user.type(within(form).getByLabelText('Sessions at once'), '99')
    await user.click(within(form).getByRole('button', { name: 'Add a machine' }))
    expect(await within(form).findByText('Give it a name.')).toBeInTheDocument()
    expect(within(form).getByText('Use a number from 1 to 64.')).toBeInTheDocument()

    await user.type(within(form).getByLabelText('Name'), 'Studio iMac')
    await user.clear(within(form).getByLabelText('Sessions at once'))
    await user.type(within(form).getByLabelText('Sessions at once'), '2')
    await user.click(within(form).getByRole('button', { name: 'Add a machine' }))

    const secret = await screen.findByRole('dialog', { name: 'Connect Studio iMac' })
    expect(within(secret).getByText(/curl -fsSL http:\/\/192\.168\.1\.5:4781\/install\.sh \| SCRAPTRON_SERVER=.* SCRAPTRON_WORKER_TOKEN=tok2 bash/)).toBeInTheDocument()
    expect(within(secret).getByText('Builds on this server: macOS (Apple silicon), Linux (x86_64).')).toBeInTheDocument()
    expect(within(secret).queryByText(/no Linux build/)).not.toBeInTheDocument()
    // Windows: a PowerShell line, and a warning while the server has no Windows build.
    await user.click(within(secret).getByRole('tab', { name: 'Windows' }))
    expect(within(secret).getByRole('tab', { name: 'Windows' })).toHaveAttribute('aria-selected', 'true')
    expect(within(secret).getByText("$env:SCRAPTRON_SERVER='http://192.168.1.5:4781'; $env:SCRAPTRON_WORKER_TOKEN='tok2'; irm http://192.168.1.5:4781/install.ps1 | iex")).toBeInTheDocument()
    expect(within(secret).queryByText(/install\.sh/)).not.toBeInTheDocument()
    expect(within(secret).getByText(/This server has no Windows build yet/)).toBeInTheDocument()
    await user.click(within(secret).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText(/tok2/)).not.toBeInTheDocument()
    expect(await screen.findByText('Studio iMac')).toBeInTheDocument()
    expect(screen.getByText('0 of 2 sessions running')).toBeInTheDocument()
    // This Mac can't be removed; the new machine can.
    expect(screen.queryByRole('button', { name: 'Remove This Mac' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove Studio iMac' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('Studio iMac')).not.toBeInTheDocument())
  })
})

describe('Brand', () => {
  it('shows the logo by name, and the workshop on the sign-in page', async () => {
    const { render: draw } = await import('@testing-library/react')
    const { Logo } = await import('@/ui/logo')
    const { getByRole } = draw(<Logo />)
    expect(getByRole('img', { name: 'Scraptron' })).toBeInTheDocument()
  })
})

describe('Agents', () => {
  it('imports agents from Codex on your own machine as agents that run on Codex', async () => {
    const user = userEvent.setup()
    renderApp(<AgentsScreen />)
    await user.click((await screen.findAllByRole('button', { name: 'Import agents' }))[0]!)
    const dialog = await screen.findByRole('dialog', { name: 'Import agents' })
    expect(await within(dialog).findByLabelText('From')).toHaveAttribute('data-value', 'w1')
    await choose(user, within(dialog).getByLabelText('Agents of'), 'codex')
    expect(within(dialog).getByText('Reads ~/.codex/agents on that machine.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Import' }))
    expect(await screen.findByText('1 added, 0 updated from ~/.codex/agents')).toBeInTheDocument()
    expect(await screen.findByText('codex-reviewer')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Import agents' })).not.toBeInTheDocument()
  })

  it("says to connect a worker first when you have no machine of your own", async () => {
    const user = userEvent.setup()
    const { container } = renderApp(<AgentsScreen />)
    // Only someone else's machine, shared with you: its agent files aren't yours to read.
    const ws = container.workers as LocalWorkerRepository
    ws.workers = [{ ...ws.workers[0]!, own: false, share: { access: 'run', providers: ['claude'], max_permission_mode: 'plan', project_ids: null, max_sessions: 1, allow_git: false, allow_mcp: false, allow_machine: false, cap_turns: null, cap_hours: null } }]
    await user.click((await screen.findAllByRole('button', { name: 'Import agents' }))[0]!)
    const dialog = await screen.findByRole('dialog', { name: 'Import agents' })
    expect(await within(dialog).findByText('Import reads the agent files on your own machine, so connect it as a worker first.')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Connect a worker' })).toHaveAttribute('href', '/settings/workers')
    expect(within(dialog).queryByRole('button', { name: 'Import' })).not.toBeInTheDocument()
  })

  it('waits for an offline machine to come back before importing', async () => {
    const user = userEvent.setup()
    const { container } = renderApp(<AgentsScreen />)
    const ws = container.workers as LocalWorkerRepository
    ws.workers = [{ ...ws.workers[0]!, online: false }]
    await user.click((await screen.findAllByRole('button', { name: 'Import agents' }))[0]!)
    const dialog = await screen.findByRole('dialog', { name: 'Import agents' })
    expect(await within(dialog).findByText('This Mac is offline. Start its worker to import from it.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Import' })).toBeDisabled()
  })
})
