import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { createContainer } from '@/composition/container'
import { renderApp } from '@/test/render-app'

async function setup() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, project: p.value as Project, agent: a.value as Agent }
}

/** The panel reads sessions from its own container: start one there, already working. */
function renderWorking(db: LocalDb, project: Project, agent: Agent) {
  const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
  const sessions = r.container.sessions as LocalSessionRepository
  return { ...r, sessions }
}

describe('Chat: several messages while the agent works', () => {
  it('queues messages, lets you take one back, and sends the rest after a stop', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    const { sessions } = renderWorking(db, project, agent)
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    sessions.sessions[0]!.status = 'running' // Sara is still at work
    const box = screen.getByRole('textbox', { name: 'Message' })
    await user.type(box, 'Use JWT{Enter}')
    await screen.findByPlaceholderText('Add another message for Sara… it goes with the next turn')
    const waiting = await screen.findByRole('region', { name: 'Waiting messages' })
    expect(within(waiting).getByText('1 message waits for Sara to finish, then goes together.')).toBeInTheDocument()
    await user.type(box, 'Add tests too{Enter}')
    await user.type(box, 'And a README{Enter}')
    await waitFor(() => expect(within(waiting).getByText('3 messages wait for Sara to finish, then go together.')).toBeInTheDocument())

    await user.click(within(waiting).getAllByRole('button', { name: 'Remove this message' })[2]!)
    await waitFor(() => expect(within(waiting).queryByText('And a README')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByText('2 messages are waiting.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send now' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Waiting messages' })).not.toBeInTheDocument())
    expect(screen.getByText('Use JWT')).toBeInTheDocument()
    expect(screen.getByText('Add tests too')).toBeInTheDocument()
    expect(sessions.sessions[0]!.messages.map((m) => m.text)).toContain('Add tests too')
  })

  it('keeps the cursor in the message box after Send, Stop and a new chat', async () => {
    const user = userEvent.setup()
    const { db, project, agent } = await setup()
    const { sessions } = renderWorking(db, project, agent)
    const box = await screen.findByRole('textbox', { name: 'Message' })
    await user.type(box, 'Build the login API')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByText('Hi, I am Sara.')
    expect(box).toHaveFocus()

    sessions.sessions[0]!.status = 'running'
    await user.type(box, 'Use JWT{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(box).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'New chat' }))
    await waitFor(() => expect(box).toHaveFocus())
  })
})
