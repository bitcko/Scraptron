import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { createContainer } from '@/composition/container'
import { renderApp } from '@/test/render-app'

async function setup(gitAccess: boolean, role: Project['my_role'] = 'manager') {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara', git_access: gitAccess })
  if (!p.ok || !a.ok) throw new Error('setup')
  const project = { ...(p.value as Project), my_role: role, default_branch: 'main' }
  return { db, project, agent: a.value as Agent }
}

/** A chat with Sara that has a branch, then its Changes dialog. */
async function openChanges(db: LocalDb, project: Project, agent: Agent) {
  const user = userEvent.setup()
  const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
  await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Build the login API{Enter}')
  await screen.findByText('Hi, I am Sara.')
  await user.click(screen.getByRole('button', { name: 'Changes' }))
  const dialog = await screen.findByRole('dialog', { name: 'Changes by Sara' })
  return { user, dialog, sessions: r.container.sessions as LocalSessionRepository }
}

describe('Chat: bringing the work home', () => {
  it('merges the branch into main after you confirm, and shows it on the chat', async () => {
    const { db, project, agent } = await setup(false)
    const { user, dialog, sessions } = await openChanges(db, project, agent)
    await user.click(within(dialog).getByRole('button', { name: 'Merge into main' }))
    const ask = await screen.findByRole('dialog', { name: 'Merge scraptron/backend-dev/1 into main?' })
    expect(within(ask).getByText(/Nothing changes if it conflicts/)).toBeInTheDocument()
    await user.click(within(ask).getByRole('button', { name: 'Merge into main' }))
    expect(await screen.findByText('Merged scraptron/backend-dev/1 into main (fast-forward).')).toBeInTheDocument()
    await waitFor(() => expect(sessions.sessions[0]!.merged_at).not.toBeNull())
    expect(await screen.findByText('Merged into main')).toBeInTheDocument()
  })

  it("commits what was left and closes the chat's task in review when merging", async () => {
    const { db, project, agent } = await setup(false)
    const { user, dialog, sessions } = await openChanges(db, project, agent)
    const chat = sessions.sessions[0]!
    db.tasks.push({ ...db.tasks[0]!, id: 'task-login', project_id: project.id, title: 'Build the login API', status: 'review', session_id: chat.id, parent_id: null, work: { commits: 0, dirty: true, pushed: null } })
    await user.click(within(dialog).getByRole('button', { name: 'Merge into main' }))
    const ask = await screen.findByRole('dialog', { name: 'Merge scraptron/backend-dev/1 into main?' })
    expect(within(ask).getByText(/committed first, as you/)).toBeInTheDocument()
    await user.click(within(ask).getByRole('button', { name: 'Merge into main' }))
    expect(await screen.findByText(/Committed your changes on .* Merged .* "Build the login API" is done\./)).toBeInTheDocument()
    const task = db.tasks.find((t) => t.id === 'task-login')!
    expect(task.status).toBe('done')
    expect(task.work?.dirty).toBe(false)
  })

  it('refuses a pull request for an agent without git access, and says what to do', async () => {
    const { db, project, agent } = await setup(false)
    const { user, dialog } = await openChanges(db, project, agent)
    await user.click(within(dialog).getByRole('button', { name: 'Open pull request' }))
    expect(await screen.findByText('Turn on git access for Sara first (Agents → Edit): its work then may go to GitHub.')).toBeInTheDocument()
  })

  it('opens a pull request for an agent with git access, and links it', async () => {
    const { db, project, agent } = await setup(true)
    const { user, dialog } = await openChanges(db, project, agent)
    await user.click(within(dialog).getByRole('button', { name: 'Open pull request' }))
    expect(await screen.findByText('Pull request: https://github.com/acme/app/pull/1')).toBeInTheDocument()
    expect(await within(dialog).findByRole('button', { name: 'Update pull request' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    const link = await screen.findByRole('link', { name: /Pull request/ })
    expect(link).toHaveAttribute('href', 'https://github.com/acme/app/pull/1')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it("offers neither to a project's viewers", async () => {
    const { db, project, agent } = await setup(true, 'viewer')
    const { dialog } = await openChanges(db, project, agent)
    expect(within(dialog).queryByRole('button', { name: 'Merge into main' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Open pull request' })).not.toBeInTheDocument()
  })
})
