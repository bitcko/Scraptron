import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { WorkerSchema, type Agent, type Project } from '@/domain/models'
import { AgentScreen } from '@/features/agents/components/agent-screen'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { ShareDialog, ShareSummary } from '@/features/people/share-dialog'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { renderApp } from '@/test/render-app'

describe('Project templates make agents that can work alone', () => {
  it('lets the software developer edit and commit, and keeps the reviewer asking', async () => {
    const db = new LocalDb()
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    const agents = within(dialog).getByRole('group', { name: 'Agents for it' })
    expect(within(agents).getByText(/Builds features and fixes bugs\. · Accept edits · commits with git/)).toBeInTheDocument()
    expect(within(agents).getByText(/Reviews finished work before the person does\. · Ask$/)).toBeInTheDocument()
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'App')
    await user.type(within(dialog).getByLabelText('Repository'), '~/code/app')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(db.agents).toHaveLength(2))
    const by = (n: string) => db.agents.find((a) => a.name === n)!
    expect([by('developer').permission_mode, by('developer').git_access]).toEqual(['acceptEdits', true])
    expect([by('code-reviewer').permission_mode, by('code-reviewer').git_access]).toEqual(['manual', false])
  })
})

describe('Runs on', () => {
  it("offers only machines you may run agents on, and says what to do when there are none", async () => {
    const user = userEvent.setup()
    const { container } = renderApp(<ProjectsScreen />)
    // An admin's view of someone else's machine: they manage it, but may not run on it.
    const ws = container.workers as LocalWorkerRepository
    ws.workers = [{ ...ws.workers[0]!, id: 'w2', name: 'Bob PC', mine: true, own: false, share: null }]
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('radio', { name: /^Writing/ }))
    expect(await within(dialog).findByText(/You have no machine to run its agents on yet/)).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Connect a worker' })).toHaveAttribute('href', '/settings/workers')
    await user.click(within(dialog).getByRole('combobox', { name: 'Runs on' }))
    expect(screen.queryByRole('option', { name: /Bob PC/ })).not.toBeInTheDocument()
  })
})

describe("Someone else's agent", () => {
  it('shows no Edit or Delete to someone who does not own it', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const a = await c.agents.create({ name: 'developer', display_name: 'Dev' })
    if (!a.ok) throw new Error('setup')
    db.agents[0]!.owner_id = 'u9'
    renderApp(<Routes><Route path="/agents/:id" element={<AgentScreen />} /></Routes>, { db, route: `/agents/${a.value.id}` })
    expect(await screen.findByRole('heading', { name: 'Dev' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  })
})

describe('Who wrote a chat message', () => {
  it("names the chat's person when it isn't you", async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
    const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const user = userEvent.setup()
    const r = renderApp(<ChatPanel agent={a.value as Agent} projects={[p.value as Project]} fixedProjectId={p.value.id} />, { db })
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    expect(screen.getByText('You')).toBeInTheDocument()
    const sessions = r.container.sessions as LocalSessionRepository
    Object.assign(sessions.sessions[0]!, { user_id: 'u2', user_name: 'Rami' })
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'And tests{Enter}')
    await waitFor(() => expect(screen.getAllByText('Rami').length).toBeGreaterThan(0))
    expect(screen.queryByText('You')).not.toBeInTheDocument()
  })
})

describe('What a share allows, in words', () => {
  const share = { access: 'run' as const, providers: ['codex'], max_permission_mode: 'acceptEdits', project_ids: null, max_sessions: 1, allow_git: false, allow_mcp: false, allow_machine: false, cap_turns: 5, cap_hours: null }

  it('tells the person what they may do, caps included', () => {
    renderApp(<p><ShareSummary share={share} /></p>)
    expect(screen.getByText('You may run Codex · up to Accept edits · 1 at once · any project · cap 5 turns a month')).toBeInTheDocument()
  })

  it("tells the owner what each person may do, and counts one turn as one", async () => {
    const people = new LocalPeople()
    people.shares.w1 = [{ user_id: 'u2', name: 'Rami', email: 'rami@example.com', ...share, cap_turns: 1, running: 0, turns_used: 1, hours_used: 0 }]
    renderApp(<ShareDialog worker={WorkerSchema.parse({ id: 'w1', name: 'Lina PC', mine: true })} projects={[]} onOpenChange={() => undefined} />, { people })
    expect(await screen.findByText('Rami may run Codex · up to Accept edits · 1 at once · any project · cap 1 turn a month')).toBeInTheDocument()
    expect(screen.getByText('This month: 1 turn, 0 h')).toBeInTheDocument()
  })
})
