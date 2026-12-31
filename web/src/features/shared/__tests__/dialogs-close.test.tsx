import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { AgentScreen } from '@/features/agents/components/agent-screen'
import { ProjectScreen } from '@/features/projects/components/project-screen'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { routes } from '@/lib/routes'
import { renderApp } from '@/test/render-app'
import { useCommand } from '../use-command'

async function world() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'Shop' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  const tk = await c.tasks.create({ project_id: p.value.id, title: 'Fix the cart', status: 'approved' })
  if (!tk.ok) throw new Error('setup')
  return { db, project: p.value, sara: a.value }
}

describe('A dialog closes when its action worked', () => {
  it('tells an action that worked with no answer from one that failed', async () => {
    const { result } = renderHook(() => useCommand(async (ok: boolean) => { if (!ok) throw new Error('no') }))
    await act(async () => expect(await result.current.execute(true)).toBe(true))
    await act(async () => expect(await result.current.execute(false)).toBeUndefined())
  })

  it('answers before the lists are fresh, and stays busy until they are', async () => {
    let fresh = () => {}
    const settle = vi.fn(() => new Promise<void>((r) => { fresh = r }))
    const { result } = renderHook(() => useCommand(async () => 'saved', settle))
    await act(async () => expect(await result.current.execute()).toBe('saved'))
    expect(result.current.isRunning).toBe(true)
    await act(async () => fresh())
    expect(result.current.isRunning).toBe(false)
  })

  it('deleting a task closes the question and the task', async () => {
    const { db } = await world()
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    await user.click((await screen.findAllByText('Fix the cart'))[0]!)
    const d = await screen.findByRole('dialog')
    await user.click(within(d).getByRole('button', { name: 'Delete' }))
    const sure = await screen.findByRole('dialog', { name: 'Delete this task?' })
    await user.click(within(sure).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(db.tasks).toHaveLength(0)
  })

  it('deleting a project or an agent leaves its page', async () => {
    for (const kind of ['projects', 'agents'] as const) {
      const { db, project, sara } = await world()
      const user = userEvent.setup()
      const id = kind === 'projects' ? project.id : sara.id
      const r = renderApp(
        <Routes>
          <Route path={`${kind === 'projects' ? routes.projects : routes.agents}/:id`} element={kind === 'projects' ? <ProjectScreen /> : <AgentScreen />} />
          <Route path={kind === 'projects' ? routes.projects : routes.agents} element={<p>The list of {kind}</p>} />
        </Routes>,
        { db, route: kind === 'projects' ? routes.project(id) : routes.agent(id) },
      )
      await user.click(await screen.findByRole('button', { name: 'Delete' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
      expect(await screen.findByText(`The list of ${kind}`)).toBeInTheDocument()
      r.unmount()
    }
  })
})
