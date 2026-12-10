import { QueryClient } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { createContainer } from '@/composition/container'
import { AppProviders } from '@/composition/providers'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { MemoryRouter } from 'react-router-dom'
import { renderApp } from '@/test/render-app'

describe('Idle agents', () => {
  it('sets when a machine closes idle agents, and refuses what it cannot take', async () => {
    const user = userEvent.setup()
    const r = renderApp(<WorkersScreen />)
    await user.click(await screen.findByRole('button', { name: 'Edit This Mac' }))
    const form = await screen.findByRole('dialog', { name: 'Edit This Mac' })
    const field = within(form).getByLabelText('Close idle agents after (minutes)')
    expect(field).toHaveValue(30)
    await user.clear(field)
    await user.type(field, '2000')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await within(form).findByText('Use a number from 0 to 1440.')).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, '0')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await screen.findByText('This Mac')
    expect((r.container.workers as LocalWorkerRepository).workers[0]!.idle_minutes).toBe(0)
  })

  it('shows when a machine has an update waiting, or is installing one', async () => {
    const r = renderApp(<WorkersScreen />)
    await screen.findByText('This Mac')
    expect(screen.queryByText('Update ready')).not.toBeInTheDocument()
    r.unmount()
    for (const [update, text] of [['ready', 'Update ready'], ['updating', 'Updating']] as const) {
      const db = new LocalDb()
      const c = createContainer({ mode: 'local', db })
      ;(c.workers as LocalWorkerRepository).workers[0]!.update = update
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const view = render(<AppProviders container={c} queryClient={qc}><MemoryRouter><WorkersScreen /></MemoryRouter></AppProviders>)
      expect(await screen.findByText(text)).toBeInTheDocument()
      view.unmount()
    }
  })

  it('shows a chat whose agent was closed for being idle as asleep', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
    const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const project = { ...(p.value as Project), my_role: 'manager' as const }
    const user = userEvent.setup()
    const r = renderApp(<ChatPanel agent={a.value as Agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    expect(screen.getByText('ready')).toBeInTheDocument()
    // Its process is closed for being idle: opened again, the chat says so and how it wakes.
    const sessions = r.container.sessions as LocalSessionRepository
    sessions.sessions[0]!.asleep = true
    r.unmount()
    render(
      <AppProviders container={r.container} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <ChatPanel agent={a.value as Agent} projects={[project]} fixedProjectId={project.id} open={{ projectId: project.id, sessionId: sessions.sessions[0]!.id }} />
        </MemoryRouter>
      </AppProviders>,
    )
    expect(await screen.findByText('asleep')).toBeInTheDocument()
    expect(screen.getByText('asleep').closest('[title]')).toHaveAttribute('title', expect.stringContaining('Your next message wakes it'))
  })
})
