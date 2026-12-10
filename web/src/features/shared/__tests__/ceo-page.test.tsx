import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { PlanSchema, type Agent, type Project } from '@/domain/models'
import { planMatches, planProgress } from '@/domain/services'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { ManagerScreen } from '@/features/manager/components/manager-screen'
import { renderApp } from '@/test/render-app'

async function company() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, project: p.value as Project, agent: a.value as Agent }
}

const plan = (id: string, summary: string, status: 'pending' | 'done', tasks: { title: string; status: string }[], project_name = 'MyApp') =>
  PlanSchema.parse({
    id, project_id: 'p', project_name, summary, status, created_at: new Date().toISOString(),
    tasks: tasks.map((x, i) => ({ id: `${id}-t${i}`, title: x.title, status: x.status, assignee_id: 'a1', assignee_name: 'Sara' })),
  })

describe('Plans on the CEO page', () => {
  it('finds plans by what their tasks say, and by project', () => {
    const p = plan('x', 'Login', 'pending', [{ title: 'Build the password reset', status: 'proposed' }], 'Shop')
    expect(planMatches('reset password', p)).toBe(true)
    expect(planMatches('shop', p)).toBe(true)
    expect(planMatches('sara', p)).toBe(true)
    expect(planMatches('billing', p)).toBe(false)
    expect(planProgress(plan('y', 'Y', 'done', [{ title: 'a', status: 'done' }, { title: 'b', status: 'running' }]))).toEqual({ done: 1, total: 2 })
  })

  it('opens the first waiting plan, folds the rest, and opens one on a click', async () => {
    const db = new LocalDb()
    db.plans.push(
      plan('one', 'Login page', 'pending', [{ title: 'Build the login form', status: 'proposed' }]),
      plan('two', 'Billing', 'pending', [{ title: 'Add invoices', status: 'proposed' }]),
      plan('old', 'Search', 'done', [{ title: 'Index products', status: 'done' }, { title: 'Search box', status: 'running' }]),
    )
    renderApp(<ManagerScreen />, { db })
    const user = userEvent.setup()
    expect(await screen.findByText('Build the login form', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByText('Add invoices')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 1 task picked. Open it to check who does what.')).toBeInTheDocument()
    // An earlier plan shows how far it got, folded.
    expect(screen.getByText('1 of 2 done')).toBeInTheDocument()
    expect(screen.queryByText('Index products')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Billing' }))
    expect(screen.getByText('Add invoices')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Billing' })).toHaveAttribute('aria-expanded', 'true')

    // A whole part of the list folds away.
    await user.click(screen.getByRole('button', { name: /^Earlier plans/ }))
    expect(screen.queryByText('Search')).not.toBeInTheDocument()
  })

  it('narrows the list to what the search finds, and opens it', async () => {
    const db = new LocalDb()
    db.plans.push(
      plan('one', 'Login page', 'pending', [{ title: 'Build the login form', status: 'proposed' }]),
      plan('two', 'Billing', 'pending', [{ title: 'Add invoices', status: 'proposed' }]),
      plan('old', 'Search', 'done', [{ title: 'Index products', status: 'done' }]),
    )
    renderApp(<ManagerScreen />, { db })
    const user = userEvent.setup()
    await user.type(await screen.findByRole('searchbox', { name: 'Search plans' }, { timeout: 3000 }), 'invoices')
    await waitFor(() => expect(screen.queryByText('Login page')).not.toBeInTheDocument())
    expect(screen.getByText('Add invoices')).toBeInTheDocument()
    expect(screen.queryByText('Search')).not.toBeInTheDocument()

    await user.clear(screen.getByRole('searchbox', { name: 'Search plans' }))
    await user.type(screen.getByRole('searchbox', { name: 'Search plans' }), 'products')
    expect(await screen.findByText('Nothing waiting matches “products”.')).toBeInTheDocument()
    expect(screen.getByText('Index products')).toBeInTheDocument()
  })
})

describe('The chat window', () => {
  it('goes full screen and back with Escape', async () => {
    const { db, project, agent } = await company()
    const user = userEvent.setup()
    renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.click(await screen.findByRole('button', { name: 'Full screen' }))
    const full = screen.getByRole('dialog')
    expect(full).toHaveAttribute('data-chat-size', 'max')
    expect(within(full).getByText('Sara')).toBeInTheDocument()
    await user.click(within(full).getByRole('textbox', { name: 'Message' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
  })

  it('minimizes to its top bar and shows again', async () => {
    const { db, project, agent } = await company()
    const user = userEvent.setup()
    renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.click(await screen.findByRole('button', { name: 'Minimize chat' }))
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
    expect(screen.getByText('Chat minimized. Click to show it again.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show chat' }))
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })
})
