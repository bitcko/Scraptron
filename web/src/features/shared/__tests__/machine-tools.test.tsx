import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { reduceSession } from '@/domain/services'
import { createContainer } from '@/composition/container'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { ToolStep } from '@/features/chat/components/rich-messages'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { renderApp } from '@/test/render-app'

describe('Agents using the machine', () => {
  it('shows what runs for a chat, and stops it', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
    const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const project = { ...(p.value as Project), my_role: 'manager' as const }
    const started = await c.sessions.start({ agent_id: (a.value as Agent).id, project_id: project.id, prompt: 'Run the app' })
    if (!started.ok) throw new Error('start')
    const repo = c.sessions as LocalSessionRepository
    repo.sessions[0]!.apps = [
      { id: 'a1', command: 'npm run dev', url: 'http://localhost:5200', here: true },
      { id: 'a2', command: 'npm run docs', url: 'http://localhost:5201', here: false },
      { id: 'a3', command: 'evil', url: 'javascript:alert(1)', here: true },
    ]
    renderApp(<ChatPanel agent={a.value as Agent} projects={[project]} fixedProjectId={project.id} open={{ projectId: project.id, sessionId: started.value.id }} />, { container: c })
    const list = await screen.findByRole('list', { name: 'Running for this chat' })
    // Only the app on this machine is a link.
    expect(within(list).getAllByRole('link').map((x) => x.getAttribute('href'))).toEqual(['http://localhost:5200'])
    await userEvent.click(within(list).getByRole('button', { name: 'Stop npm run dev' }))
    await waitFor(() => expect(within(list).queryByText('npm run dev')).not.toBeInTheDocument())
    const d = repo.sessions[0]!
    expect(reduceSession(d, { type: 'apps', session_id: d.id, apps: [] }).apps).toEqual([])
    expect(reduceSession(d, { type: 'apps', session_id: 'other', apps: [] }).apps).toHaveLength(2)
  })

  it('shows a picture the agent took', async () => {
    renderApp(<ToolStep text="Looked at the page" data={{ name: 'picture', picture: 'p1' }} pictureUrl={(id) => `/pic/${id}`} />)
    expect(await screen.findByRole('img', { name: 'Looked at the page' })).toHaveAttribute('src', '/pic/p1')
  })

  it('says what a machine has, and lets its owner switch it off', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const r = renderApp(<WorkersScreen />, { db })
    const repo = r.container.workers as LocalWorkerRepository
    repo.workers[0]!.tools.dev = [{ id: 'browser', version: '159' }, { id: 'simulators', version: '26.5' }]
    await user.click(await screen.findByRole('button', { name: 'Edit This Mac' }))
    const form = await screen.findByRole('dialog', { name: 'Edit This Mac' })
    expect(within(form).getByRole('switch', { name: 'Let my agents install their own apps on iOS Simulators' })).not.toBeChecked()
    await user.click(within(form).getByRole('switch', { name: 'Let my agents install their own apps on iOS Simulators' }))
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Browser 159, iOS Simulators 26.5/)).toBeInTheDocument()
    expect(screen.getByText(/can't tap or type on iOS Simulators/)).toBeInTheDocument()
    expect(repo.workers[0]).toMatchObject({ allow_machine: true, allow_simulator_apps: true })
    await user.click(screen.getByRole('button', { name: 'Edit This Mac' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('switch', { name: 'Let agents use this machine to build and try apps' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Off for agents on this machine/)).toBeInTheDocument()
  })
})
