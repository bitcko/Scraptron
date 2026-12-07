import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalPeople } from '@/data/repositories/people-repository.local'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { InviteScreen } from '@/features/auth/auth-screens'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { renderApp } from '@/test/render-app'

async function setup(agent: { name: string; display_name: string; provider?: string }, project: { name: string; repo_url?: string; workspace_kind?: string; preferred_worker_id?: string }) {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create(project as never)
  const a = await c.agents.create(agent as never)
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, agent: a.value as Agent, project: p.value as Project }
}

describe('An empty chat says what it runs on', () => {
  it('names Codex and the folder for a Codex agent on a folder project', async () => {
    const { db, agent, project } = await setup({ name: 'researcher', display_name: 'Rae', provider: 'codex' }, { name: 'Notes', workspace_kind: 'scratch', preferred_worker_id: 'w1' })
    renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    expect(await screen.findByText("Ask me anything about this project. Each new chat is a real Codex session in the project's folder.")).toBeInTheDocument()
  })

  it('names Claude Code and the worktree on a git project', async () => {
    const { db, agent, project } = await setup({ name: 'backend-dev', display_name: 'Sara' }, { name: 'MyApp', repo_url: '~/code/myapp' })
    renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    expect(await screen.findByText('Ask me anything about this project. Each new chat is a real Claude Code session in its own git worktree.')).toBeInTheDocument()
  })
})

describe("Someone else's chat on a machine that isn't yours", () => {
  it('says only they can go on with it, and offers a new chat instead of a box that would be refused', async () => {
    const { db, agent, project } = await setup({ name: 'backend-dev', display_name: 'Sara' }, { name: 'MyApp', repo_url: '~/code/myapp' })
    const user = userEvent.setup()
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    // Now the chat is Rami's, on Rami's machine (not one of yours).
    const ws = r.container.workers as LocalWorkerRepository
    ws.workers = [...ws.workers, { ...ws.workers[0]!, id: 'w9', name: 'Rami PC', is_local: false, mine: true, own: false }]
    Object.assign((r.container.sessions as LocalSessionRepository).sessions[0]!, { user_id: 'u2', user_name: 'Rami', worker_id: 'w9' })
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'And tests{Enter}')
    expect(await screen.findByText("Rami started this chat on a machine that isn't yours, so only they can go on with it. Start your own chat with Sara.")).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'New chat' }))
    expect(await screen.findByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })
})

describe('A machine invite', () => {
  it('says what the share allows before it is accepted', async () => {
    const people = new LocalPeople()
    const { path } = people.invite('worker', 'Lina PC', 'ceo@example.com', '', { access: 'run', providers: ['codex'], max_permission_mode: 'acceptEdits', project_ids: null, max_sessions: 1, allow_git: false, allow_mcp: false, cap_turns: 2, cap_hours: null })
    renderApp(<Routes><Route path="/invite/:token" element={<InviteScreen />} /></Routes>, { people, route: path })
    expect(await screen.findByText(/shared the worker Lina PC with you\. You may run Codex · up to Accept edits · 1 at once · any project · cap 2 turns a month\./)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument())
  })
})
