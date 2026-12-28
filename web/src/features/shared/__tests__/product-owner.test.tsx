import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { PlanSchema, type Project } from '@/domain/models'
import { PlansPanel } from '@/features/manager/components/plans-panel'
import { ProductOwnerCard } from '@/features/product-owner/product-owner-card'
import { renderApp } from '@/test/render-app'

async function company() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  if (!p.ok) throw new Error('setup')
  const now = new Date().toISOString()
  const task = (id: string, title: string, extra: object = {}) => ({ id, title, status: 'proposed', kind: 'story', ...extra })
  db.plans.push(PlanSchema.parse({
    id: 'plan-1', project_id: p.value.id, project_name: 'MyApp', summary: 'Sign up', request: 'Users should sign up.', status: 'pending', kind: 'stories', created_at: now,
    tasks: [
      task('s1', 'As a visitor I can sign up', { acceptance: ['An email gets a link', 'A used email is refused'], points: 5 }),
      task('t1', 'Sign-up API', { kind: 'subtask', parent_id: 's1', assignee_name: 'Sara' }),
      task('t2', 'Review it', { kind: 'subtask', parent_id: 's1', depends_on: ['t1'] }),
      task('s2', 'As a visitor I can sign up with Google', { points: 3 }),
      task('t3', 'OAuth', { kind: 'subtask', parent_id: 's2' }),
    ],
  }))
  return { db, project: { ...(p.value as Project), my_role: 'manager' as const } }
}

describe('The Product Owner', () => {
  it('chats about a feature on the project', async () => {
    const { db, project } = await company()
    db.plans.length = 0
    const user = userEvent.setup()
    renderApp(<ProductOwnerCard project={project} canEdit />, { db })
    expect(await screen.findByText('No stories waiting. Describe a feature to get some.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Describe a feature' }))
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Users should be able to sign up.{Enter}')
    expect(await screen.findByText('Hi, I am Product Owner.')).toBeInTheDocument()
  })

  it('adds the stories you keep to the backlog, with their steps', async () => {
    const { db, project } = await company()
    const user = userEvent.setup()
    renderApp(<ProductOwnerCard project={project} canEdit />, { db })
    const card = await screen.findByRole('region', { name: 'Proposed stories: Sign up' })
    expect(within(card).getByText('“Users should sign up.”')).toBeInTheDocument()
    expect(within(card).getByText('A used email is refused')).toBeInTheDocument()
    expect(within(card).getByText('5 points')).toBeInTheDocument()
    const steps = within(card).getByRole('list', { name: 'Subtasks of As a visitor I can sign up' })
    expect(within(steps).getByText(/after Sign-up API/)).toBeInTheDocument()
    // Leave out the Google story and the review step.
    await user.click(within(card).getByRole('checkbox', { name: /sign up with Google/ }))
    await user.click(within(card).getByRole('checkbox', { name: /Review it/ }))
    expect(within(card).getByRole('checkbox', { name: /OAuth/ })).toBeDisabled()
    await user.click(within(card).getByRole('button', { name: 'Add 1 story to the backlog' }))
    expect(await screen.findByText('1 story added to the backlog.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Proposed stories: Sign up' })).not.toBeInTheDocument())
    expect(db.tasks.map((x) => [x.title, x.status, x.kind]).sort()).toEqual([
      ['As a visitor I can sign up', 'backlog', 'story'],
      ['Sign-up API', 'backlog', 'subtask'],
    ])
  })

  it('keeps its stories off the CEO Manager page', async () => {
    const { db } = await company()
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    await screen.findByRole('region', { name: /Waiting for you|Plans/ }).catch(() => undefined)
    expect(screen.queryByText('Sign up')).not.toBeInTheDocument()
  })
})
