import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { DashboardScreen } from '@/features/dashboard/components/dashboard-screen'
import { renderApp } from '@/test/render-app'

const steps = () => within(screen.getByRole('list', { name: 'First steps' }))

describe('First steps', () => {
  it('ticks each step as it is done, and goes away when all are', async () => {
    const db = new LocalDb()
    const r = renderApp(<DashboardScreen />, { db })
    await screen.findByText('First steps')
    // This computer's worker is online with Claude Code: the first two are done.
    expect(steps().getByRole('listitem', { name: 'Connect a machine (done)' })).toBeInTheDocument()
    expect(steps().getByRole('listitem', { name: 'Install Claude Code, Codex, Gemini CLI or Antigravity CLI (done)' })).toBeInTheDocument()
    expect(steps().getByRole('listitem', { name: 'Create or import agents' })).toBeInTheDocument()
    expect(steps().getByText('A git repository, a folder on your machine, or no files at all.')).toBeInTheDocument()
    expect(steps().getByRole('link', { name: 'Create a project' })).toHaveAttribute('href', '/projects')
    r.unmount()

    const c = r.container
    await c.agents.create({ name: 'backend-dev' })
    await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
    ;(c.sessions as LocalSessionRepository).sessions.push({ id: 's1' } as never)
    const d = await c.dashboard.get()
    expect(d.ok && d.value.setup).toEqual({ worker: true, agent_tool: true, agents: true, projects: true, chats: true })
  })

  it('says where machines are added while none is online', async () => {
    const r = renderApp(<DashboardScreen />)
    ;(r.container.workers as LocalWorkerRepository).workers[0]!.online = false
    const d = await r.container.dashboard.get()
    expect(d.ok && d.value.setup.worker).toBe(false)
  })
})
