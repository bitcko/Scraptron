import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

async function inReview(extra: Record<string, unknown> = {}) {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  const t = await c.tasks.create({ project_id: p.value.id, title: 'Build the login API', status: 'review', assignee_id: a.value.id })
  if (!t.ok) throw new Error('setup')
  Object.assign(db.tasks[0]!, { session_id: 'chat-1' }, extra)
  return { db, task: t.value }
}

async function openTask(db: LocalDb) {
  const user = userEvent.setup()
  renderApp(<TasksScreen />, { db })
  await user.click(await screen.findByRole('button', { name: /^Build the login API/ }))
  const dialog = await screen.findByRole('dialog', { name: 'Edit task' })
  return { user, dialog, review: within(dialog).getByRole('region', { name: 'Review' }) }
}

describe('Reviewing a finished task', () => {
  it('sends it back to its chat with what to change', async () => {
    const { db } = await inReview()
    const { user, review } = await openTask(db)
    await user.click(within(review).getByRole('button', { name: 'Send back' }))
    expect(within(review).getByText('Say what to change.')).toBeInTheDocument()
    await user.type(within(review).getByLabelText('What should change?'), 'Check the email too.')
    await user.click(within(review).getByRole('button', { name: 'Send back' }))
    expect(await screen.findByText('Sent back to its chat with your comment.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(db.tasks[0]!.status).toBe('running')
    expect(await screen.findByText('Changes asked by You')).toBeInTheDocument()
  })

  it('accepts it, and can merge its branch with it', async () => {
    const { db } = await inReview({ review_verdict: 'accepted', review_by: 'Rita', review_note: 'Looks right.' })
    expect(await (async () => {
      const user = userEvent.setup()
      renderApp(<TasksScreen />, { db })
      // The reviewer's word shows on the card.
      expect(await screen.findByText('Rita approved it')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Build the login API/ }))
      const dialog = await screen.findByRole('dialog', { name: 'Edit task' })
      const review = within(dialog).getByRole('region', { name: 'Review' })
      expect(within(review).getByText('Rita approved it')).toBeInTheDocument()
      expect(within(review).getByText('Looks right.')).toBeInTheDocument()
      await user.click(within(review).getByLabelText('Also merge its branch into main'))
      await user.click(within(review).getByRole('button', { name: 'Accept' }))
      return screen.findByText('Merged into main. "Build the login API" is done.')
    })()).toBeInTheDocument()
    expect(db.tasks[0]!.status).toBe('done')
  })

  it('says when it is the person\'s call after three rounds', async () => {
    const { db } = await inReview({ review_rounds: 3 })
    const { review } = await openTask(db)
    expect(within(review).getByText("The reviewer sent it back 3 times. It's your call now.")).toBeInTheDocument()
  })

  it('sets a reviewer agent on a project', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    await c.agents.create({ name: 'reviewer', display_name: 'Rita' })
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Shop')
    await choose(user, within(dialog).getByLabelText('Use git?'), 'No: a new folder')
    await user.click(within(dialog).getByRole('combobox', { name: 'Runs on' }))
    await user.click(await screen.findByRole('option', { name: /This Mac/ }))
    expect(within(dialog).getByRole('combobox', { name: 'Reviewer' })).toHaveTextContent('No one: you review alone')
    await user.click(within(dialog).getByRole('combobox', { name: 'Reviewer' }))
    await user.click(await screen.findByRole('option', { name: /Rita/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(db.projects[0]!.reviewer_id).toBe(db.agents.find((a) => a.name === 'reviewer')!.id)
  })
})

describe('When the review or the commit did not happen', () => {
  it('says the reviewer waits for room on its machine', async () => {
    const { db } = await inReview({ review_waiting: true })
    const { review } = await openTask(db)
    expect(within(review).getByText('The reviewer starts when its machine has room.')).toBeInTheDocument()
  })

  it('says the reviewer could not review it, why, and asks it again', async () => {
    const { db } = await inReview({ review_verdict: 'failed', review_by: 'Rita', review_note: 'Failed to authenticate: OAuth session expired' })
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db })
    // The card doesn't look reviewed.
    expect(await screen.findByText("Rita couldn't review it")).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Build the login API/ }))
    const review = within(await screen.findByRole('dialog', { name: 'Edit task' })).getByRole('region', { name: 'Review' })
    expect(within(review).getByText('Failed to authenticate: OAuth session expired')).toBeInTheDocument()
    await user.click(within(review).getByRole('button', { name: 'Ask Rita again' }))
    expect(await screen.findByText('Asked the reviewer to review it again.')).toBeInTheDocument()
    expect(db.tasks[0]!.review_verdict).toBe('')
    await waitFor(() => expect(within(review).queryByText("Rita couldn't review it")).not.toBeInTheDocument())
  })

  it('commits what the agent left uncommitted, so it can be merged', async () => {
    const { db } = await inReview()
    const user = userEvent.setup()
    const r = renderApp(<TasksScreen />, { db })
    const card = await screen.findByRole('button', { name: /^Build the login API/ })
    const chat = await r.container.sessions.start({ agent_id: db.agents[0]!.id, project_id: db.projects[0]!.id, prompt: 'Build it' })
    if (!chat.ok) throw new Error('setup')
    // Its agent (Codex) couldn't commit.
    Object.assign(db.tasks[0]!, { status: 'review', session_id: chat.value.id, work: { commits: 0, dirty: true, pushed: null } })
    await r.queryClient.invalidateQueries()
    await screen.findByText('Changes not committed')
    await user.click(card)
    const review = within(await screen.findByRole('dialog', { name: 'Edit task' })).getByRole('region', { name: 'Review' })
    expect(within(review).getByText(/Its agent left changes it didn't commit, so they can't go into main yet/)).toBeInTheDocument()
    await user.click(within(review).getByRole('button', { name: 'Commit changes' }))
    expect(await screen.findByText(`Committed your changes on ${chat.value.branch}.`)).toBeInTheDocument()
    expect(db.tasks[0]!.work).toEqual({ commits: 1, dirty: false, pushed: null })
    await waitFor(() => expect(within(review).queryByRole('button', { name: 'Commit changes' })).not.toBeInTheDocument())
  })
})
