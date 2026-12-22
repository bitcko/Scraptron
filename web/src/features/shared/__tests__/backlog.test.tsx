import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

async function company() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  if (!p.ok) throw new Error('setup')
  return { db, c, project: p.value }
}

describe('The backlog', () => {
  it('writes a story with what "done" means, and its subtasks', async () => {
    const { db } = await company()
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    expect(await screen.findByRole('region', { name: 'Backlog' })).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /New task/ })[0]!)
    let dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Title'), 'As a visitor I can sign up')
    await choose(user, within(dialog).getByLabelText('Kind'), 'Story')
    await choose(user, within(dialog).getByLabelText('Status'), 'Backlog')
    await user.type(within(dialog).getByLabelText('Done when'), 'An email gets a link{Enter}{Enter}A used email is refused')
    await user.type(within(dialog).getByLabelText('Points'), '5')
    await user.type(within(dialog).getByLabelText('Labels'), 'Auth, UI')
    await user.click(within(dialog).getByRole('button', { name: 'Due: Not set' }))
    const month = await screen.findByRole('dialog', { name: 'Due' })
    const day = new Date()
    day.setDate(day.getDate() + 1)
    await user.keyboard('{ArrowRight}')
    await user.click(within(month).getByRole('button', { name: day.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) }))
    await user.click(within(month).getByRole('button', { name: 'Done' }))
    const due = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const story = db.tasks.find((t) => t.title === 'As a visitor I can sign up')!
    expect([story.kind, story.status, story.points]).toEqual(['story', 'backlog', 5])
    expect([story.labels, story.due_at]).toEqual([['auth', 'ui'], `${due}T12:00:00Z`])
    expect(story.acceptance).toEqual(['An email gets a link', 'A used email is refused'])

    // A subtask needs its story.
    await user.click(screen.getAllByRole('button', { name: /New task/ })[0]!)
    dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Title'), 'Send the email')
    await choose(user, within(dialog).getByLabelText('Kind'), 'Subtask')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByText('A subtask belongs to a story or a task: pick which.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('combobox', { name: 'Belongs to' }))
    await user.click(await screen.findByRole('option', { name: /As a visitor I can sign up/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // From the story itself: add another, and see how far along it is.
    await user.click(await screen.findByRole('button', { name: /^As a visitor I can sign up/ }))
    dialog = await screen.findByRole('dialog', { name: 'Edit task' })
    const steps = within(dialog).getByRole('region', { name: 'Subtasks' })
    expect(within(steps).getByText('Send the email')).toBeInTheDocument()
    await user.type(within(steps).getByLabelText('New subtask'), 'Refuse used emails{Enter}')
    expect(await within(steps).findByText('Refuse used emails')).toBeInTheDocument()
    expect(within(steps).getByText('0 of 2 finished')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // The cards say what they are and where they belong.
    const backlog = screen.getByRole('region', { name: 'Backlog' })
    expect(within(backlog).getByText('Story')).toBeInTheDocument()
    expect(within(backlog).getByText('0/2')).toBeInTheDocument()
    expect(screen.getAllByText('in As a visitor I can sign up')).toHaveLength(2)
  })

  it('finishes a story when its subtasks are finished', async () => {
    const { db, c, project } = await company()
    const s = await c.tasks.create({ project_id: project.id, title: 'Sign up', kind: 'story', status: 'backlog' })
    if (!s.ok) throw new Error('setup')
    const a = await c.tasks.create({ project_id: project.id, title: 'Email', kind: 'subtask', parent_id: s.value.id })
    const b = await c.tasks.create({ project_id: project.id, title: 'Form', kind: 'subtask', parent_id: s.value.id })
    if (!a.ok || !b.ok) throw new Error('setup')
    expect((await c.tasks.create({ project_id: project.id, title: 'x', kind: 'task', parent_id: s.value.id })).ok).toBe(false)
    await c.tasks.update(a.value.id, { status: 'done' })
    expect(db.tasks.find((t) => t.id === s.value.id)!.status).toBe('backlog')
    await c.tasks.update(b.value.id, { status: 'rejected' })
    expect(db.tasks.find((t) => t.id === s.value.id)!.status).toBe('done')
    await c.tasks.update(a.value.id, { status: 'approved' })
    expect(db.tasks.find((t) => t.id === s.value.id)!.status).toBe('approved')
  })
})
