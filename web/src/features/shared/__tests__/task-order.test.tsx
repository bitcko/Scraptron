import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb, type LocalSessionRepository } from '@/data/repositories/scraptron-repositories.local'
import { PlanSchema, type Agent, type Project } from '@/domain/models'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { ManagerScreen } from '@/features/manager/components/manager-screen'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { renderApp } from '@/test/render-app'

async function company() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  return { db, project: p.value as Project, agent: a.value as Agent }
}

describe('Tasks that wait for others', () => {
  it('shows what a task waits for, and its chats with a link to each', async () => {
    const { db, project, agent } = await company()
    const now = new Date().toISOString()
    db.tasks.push(
      { ...base(project.id, 'build', 'Build the login API', 'running'), chats: [{ id: 'chat-1', agent_id: agent.id, agent_name: 'Sara', status: 'idle', created_at: now }] },
      { ...base(project.id, 'review', 'Review the login API', 'queued'), depends_on: ['build'], waiting_for: ['Build the login API'] },
    )
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    const queued = await screen.findByRole('region', { name: 'Queued' })
    expect(within(queued).getByText('Waits for “Build the login API”')).toBeInTheDocument()

    await user.click(within(await screen.findByRole('region', { name: 'Running' })).getByRole('button', { name: /^Build the login API/ }))
    const chats = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Chats on this task' })
    expect(within(chats).getByRole('link', { name: /Sara/ })).toHaveAttribute('href', `/agents/${agent.id}?project=${project.id}&chat=chat-1`)
  })

  it('warns on a task in review whose work is not committed or pushed', async () => {
    const { db, project } = await company()
    db.tasks.push(
      { ...base(project.id, 'a', 'Add delete', 'review'), work: { commits: 1, dirty: false, pushed: false } },
      { ...base(project.id, 'b', 'Add done', 'review'), work: { commits: 0, dirty: true, pushed: null } },
      { ...base(project.id, 'c', 'Add list', 'review'), work: { commits: 2, dirty: false, pushed: true } },
    )
    renderApp(<TasksScreen />, { db })
    const review = await screen.findByRole('region', { name: 'Review' })
    expect(within(review).getByText('1 commit not pushed')).toBeInTheDocument()
    expect(within(review).getByText('Changes not committed')).toBeInTheDocument()
    expect(within(review).getAllByText(/not pushed|not committed|Nothing changed/)).toHaveLength(2)
  })

  it('shows on the plan which task comes after which, and says so once approved', async () => {
    const { db } = await company()
    // The in-memory manager is the agent with id `manager`.
    const m = await createContainer({ mode: 'local', db }).agents.create({ name: 'ceo-manager' })
    if (!m.ok) throw new Error('setup')
    db.agents.find((x) => x.id === m.value.id)!.id = 'manager'
    db.plans.push(PlanSchema.parse({
      id: 'plan-1', project_id: 'p', project_name: 'MyApp', summary: 'Login', created_at: new Date().toISOString(),
      tasks: [
        { id: 't1', title: 'Build the login API', status: 'proposed', assignee_id: 'a1' },
        { id: 't2', title: 'Review the login API', status: 'proposed', assignee_id: 'a1', depends_on: ['t1'] },
      ],
    }))
    renderApp(<ManagerScreen />, { db })
    const user = userEvent.setup()
    expect(await screen.findByText('After “Build the login API”', {}, { timeout: 3000 })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Approve and start 2 tasks' }))
    expect(await screen.findByText('1 task started; 1 starts when the tasks before it finish')).toBeInTheDocument()
  })

  it('leaves optional tasks to you, and shows the tasks your setting already started', async () => {
    const { db } = await company()
    const m = await createContainer({ mode: 'local', db }).agents.create({ name: 'ceo-manager' })
    if (!m.ok) throw new Error('setup')
    db.agents.find((x) => x.id === m.value.id)!.id = 'manager'
    db.plans.push(PlanSchema.parse({
      id: 'plan-2', project_id: 'p', project_name: 'MyApp', summary: 'Login', created_at: new Date().toISOString(),
      tasks: [
        { id: 't1', title: 'Build the login API', status: 'running', assignee_id: 'a1', assignee_name: 'Sara' },
        { id: 't2', title: 'Polish the login page', status: 'proposed', assignee_id: 'a1', optional: true },
      ],
    }))
    renderApp(<ManagerScreen />, { db })
    const user = userEvent.setup()
    expect(await screen.findByText('Optional', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Build the login API/ })).not.toBeInTheDocument()
    const polish = screen.getByRole('checkbox', { name: /Polish the login page/ })
    expect(polish).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Approve and start 0 tasks' })).toBeDisabled()
    await user.click(polish)
    await user.click(screen.getByRole('button', { name: 'Approve and start 1 task' }))
    await waitFor(() => expect(db.plans.find((p) => p.id === 'plan-2')!.tasks.map((t) => t.status)).toEqual(['running', 'running']))
  })

  it('shows the task a chat works on', async () => {
    const { db, project, agent } = await company()
    const user = userEvent.setup()
    const r = renderApp(<ChatPanel agent={agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Build the login API{Enter}')
    await screen.findByText('Hi, I am Sara.')
    ;(r.container.sessions as LocalSessionRepository).sessions[0]!.task_title = 'Build the login API'
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Go on{Enter}')
    await waitFor(() => expect(screen.getByTitle('Task: Build the login API')).toBeInTheDocument())
  })
})

function base(project_id: string, id: string, title: string, status: 'running' | 'queued' | 'review') {
  const now = new Date().toISOString()
  return {
    id, project_id, project_name: 'MyApp', title, description: '', status, priority: 'normal' as const,
    assignee_id: null, assignee_name: 'Sara', worker_id: null, worker_name: null, session_id: null,
    depends_on: [] as string[], waiting_for: [] as string[], work: null as { commits: number; dirty: boolean; pushed: boolean | null } | null, chats: [] as { id: string; agent_id: string; agent_name: string; status: string; created_at: string }[],
    review_rounds: 0, review_verdict: '' as const, review_note: '', review_by: '', created_at: now, updated_at: now, completed_at: null,
  }
}
