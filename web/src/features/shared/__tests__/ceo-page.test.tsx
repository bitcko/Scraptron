import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { ManagerChangeSchema, PlanSchema, type Agent, type Project } from '@/domain/models'
import { planMatches, planProgress } from '@/domain/services'
import { AppRoutes } from '@/app/app'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { PlansPanel } from '@/features/manager/components/plans-panel'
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

describe('The Plans panel', () => {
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
    renderApp(<PlansPanel onClose={() => {}} />, { db })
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
    renderApp(<PlansPanel onClose={() => {}} />, { db })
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

describe('The CEO Manager’s chat', () => {
  const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 9, min)).toISOString()
  /** Two chats with the CEO Manager (the second is the newest); plans are the caller's. */
  async function ceo(route: string, plans: [string, string, 'pending' | 'done'][]) {
    const { db } = await company()
    for (const [chat, name, status] of plans) db.plans.push({ ...plan(name, name, status, [{ title: `Do ${name}`, status: status === 'done' ? 'done' : 'proposed' }]), pm_session_id: chat, created_at: at(5) })
    const r = renderApp(<AppRoutes />, { db, route: '/projects' })
    const sessions = r.container.sessions as LocalSessionRepository
    await r.container.manager.info()
    for (const id of ['first', 'second']) {
      const s = await r.container.manager.chat(`Hello ${id}`)
      if (!s.ok) throw new Error('chat')
      const own = sessions.sessions.find((x) => x.id === s.value.id)!
      Object.assign(own, { id, status: 'idle', updated_at: at(id === 'first' ? 1 : 2), messages: own.messages.map((m, i) => ({ ...m, created_at: at(i * 10) })) })
    }
    r.unmount()
    return { db, route, container: r.container }
  }
  const open = (x: Awaited<ReturnType<typeof ceo>>) => renderApp(<AppRoutes />, { db: x.db, route: x.route, container: x.container })
  const log = () => screen.findByRole('log', {}, { timeout: 4000 })

  it('opens the chat with something waiting, else the newest', async () => {
    open(await ceo('/ceo', [['first', 'Login', 'pending']]))
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello first' }, { timeout: 4000 })).toBeInTheDocument()
    // Everything waiting is in this chat: no need for the panel.
    expect(screen.queryByRole('region', { name: 'Plans' })).not.toBeInTheDocument()
  })

  it('opens the newest chat, with the panel for a plan whose chat is gone', async () => {
    const user = userEvent.setup()
    open(await ceo('/ceo', [['gone', 'Login', 'pending']]))
    expect(await screen.findByRole('heading', { level: 1, name: 'Hello second' }, { timeout: 4000 })).toBeInTheDocument()
    const panel = await screen.findByRole('region', { name: 'Plans' })
    expect(await within(panel).findByText('Do Login')).toBeInTheDocument()
    expect(within(await log()).queryByText('Login')).not.toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Plans' })).not.toBeInTheDocument()
  })

  it('shows a plan where it was asked, and folds it once decided', async () => {
    const user = userEvent.setup()
    const x = await ceo('/chat/first', [['first', 'Login', 'pending'], ['second', 'Billing', 'pending']])
    x.db.managerChanges.push(ManagerChangeSchema.parse({ id: 'c1', pm_session_id: 'first', kind: 'delete_team', summary: 'Delete the team Web', created_at: at(20) }))
    open(x)
    const chat = await log()
    const card = await within(chat).findByRole('button', { name: 'Login' })
    expect(within(chat).queryByText('Billing')).not.toBeInTheDocument()
    // Asked at 9:05, between the message of 9:00 and the reply of 9:10; the change came after both.
    const reply = within(chat).getByText('Hi, I am your CEO Manager.')
    expect(card.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(reply.compareDocumentPosition(within(chat).getByText('Delete the team Web')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Plans, 3 waiting for you' })).toBeInTheDocument()

    await user.click(within(chat).getByRole('button', { name: 'Approve and start 1 task' }))
    await waitFor(() => expect(within(chat).queryByRole('button', { name: /Approve and start/ })).not.toBeInTheDocument())
    expect(within(chat).getByRole('button', { name: 'Login' })).toHaveAttribute('aria-expanded', 'false')
    expect(await screen.findByRole('button', { name: 'Plans, 2 waiting for you' })).toBeInTheDocument()
  })

  it('starts empty without a chat yet', async () => {
    renderApp(<AppRoutes />, { route: '/ceo' })
    expect(await screen.findByRole('heading', { level: 1, name: 'CEO Manager' }, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveTextContent('CEO Manager')
    expect(screen.getByRole('button', { name: 'Plans' })).toBeInTheDocument()
  })

  it('loads past plans a page at a time', async () => {
    const db = new LocalDb()
    db.plans.push(...Array.from({ length: 51 }, (_, i) => plan(`old${i}`, `Old ${i}`, 'done', [])))
    const user = userEvent.setup()
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    expect(await screen.findByText('Old 49')).toBeInTheDocument()
    expect(screen.queryByText('Old 50')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByText('Old 50')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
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
