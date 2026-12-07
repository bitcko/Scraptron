import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project, Task } from '@/domain/models'
import { ScrumCard } from '@/features/scrum/scrum-card'
import { matches } from '@/features/tasks/use-board'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

async function company() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
  if (!p.ok || !a.ok) throw new Error('setup')
  const ids: string[] = []
  for (const [title, points] of [['Sign up', 5], ['Dark mode', 3]] as const) {
    const t = await c.tasks.create({ project_id: p.value.id, title, status: 'backlog', points, kind: 'story' })
    if (t.ok) ids.push(t.value.id)
  }
  db.sprints.push({ id: 'sp1', project_id: p.value.id, name: 'Sprint 1', goal: 'People can sign up', starts_on: '2026-12-02', ends_on: '2026-12-09', status: 'proposed', task_ids: ids, items: [], retro: null })
  return { db, project: { ...(p.value as Project), my_role: 'manager' as const }, agent: a.value as Agent, ids }
}

describe('The Scrum Master', () => {
  it('starts the proposed sprint with the items you keep, shows its progress, and closes it', async () => {
    const { db, project, agent, ids } = await company()
    const user = userEvent.setup()
    db.sprintAssignees.sp1 = { [ids[0]!]: agent.id }
    renderApp(<ScrumCard project={project} agents={[agent]} canEdit canManage />, { db })
    const proposed = await screen.findByRole('region', { name: 'Proposed sprint Sprint 1' })
    expect(within(proposed).getByText('People can sign up')).toBeInTheDocument()
    expect(within(proposed).getByRole('checkbox', { name: /Sign up\s*Sara/ })).toBeInTheDocument()
    await user.click(within(proposed).getByRole('checkbox', { name: /Dark mode/ }))
    await user.click(within(proposed).getByRole('button', { name: 'Start the sprint with 1 item' }))
    expect(await screen.findByText('Sprint "Sprint 1" started.')).toBeInTheDocument()
    const active = await screen.findByRole('region', { name: 'Sprint Sprint 1' })
    expect(within(active).getByText('0 of 5 points done')).toBeInTheDocument()
    expect(db.tasks.find((t) => t.id === ids[0])!).toMatchObject({ status: 'approved', sprint_id: 'sp1', assignee_id: agent.id })
    expect(db.tasks.find((t) => t.id === ids[1])!.status).toBe('backlog')
    await user.click(within(active).getByRole('button', { name: 'Close sprint' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Close Sprint 1?' })).getByRole('button', { name: 'Close sprint' }))
    expect(await screen.findByText('Sprint "Sprint 1" closed: 0 done, 1 carried over. The Scrum Master is running its retrospective with the team.')).toBeInTheDocument()
    expect(db.tasks.find((t) => t.id === ids[0])!.sprint_id).toBeNull()
    const retro = await screen.findByRole('region', { name: 'Retrospective of Sprint 1' })
    expect(within(retro).getByText('Talking with the team')).toBeInTheDocument()
  })

  it("starts a closed sprint's retrospective when it couldn't start on its own", async () => {
    const { db, project, agent } = await company()
    const user = userEvent.setup()
    const sprint = db.sprints[0]!
    Object.assign(sprint, { status: 'done', retro: { ...LocalDb.retro('sp1'), error: 'No machine of yours is online.' } })
    renderApp(<ScrumCard project={project} agents={[agent]} canEdit canManage />, { db })
    let retro = await screen.findByRole('region', { name: 'Retrospective of Sprint 1' })
    expect(within(retro).getByText("It couldn't start yet: No machine of yours is online.")).toBeInTheDocument()
    await user.click(within(retro).getByRole('button', { name: 'Start the retrospective' }))
    expect(await screen.findByText('The Scrum Master started the retrospective.')).toBeInTheDocument()
    expect(await within(retro).findByText('Talking with the team')).toBeInTheDocument()
    expect(sprint.retro!.status).toBe('running')
  })

  it('shows what the retrospective found, what it proposed, and its report', async () => {
    const { db, project, agent, ids } = await company()
    const user = userEvent.setup()
    Object.assign(db.sprints[0]!, {
      status: 'done',
      retro: {
        ...LocalDb.retro('sp1'), status: 'done', summary: 'Sign-up shipped; dark mode waits in review.', went_well: ['Small stories'], to_improve: ['Reviews were slow'],
        actions: ['Omar: write a review checklist'], report: '# Retrospective: Sprint 1\n\n> Reviews were slow; a checklist would help.', next_sprint_id: 'sp2', plan_id: 'plan1',
      },
    })
    db.sprints.push({ id: 'sp2', project_id: project.id, name: 'Sprint 2', goal: '', starts_on: '2026-12-10', ends_on: '2026-12-15', status: 'proposed', task_ids: [ids[1]!], items: [], retro: null })
    renderApp(<ScrumCard project={project} agents={[agent]} canEdit canManage />, { db })
    const retro = await screen.findByRole('region', { name: 'Retrospective of Sprint 1' })
    expect(within(retro).getByText('Done')).toBeInTheDocument()
    for (const text of ['Sign-up shipped; dark mode waits in review.', 'Small stories', 'Reviews were slow', 'Omar: write a review checklist', 'The next sprint and new stories wait for your approval.']) {
      expect(within(retro).getByText(text)).toBeInTheDocument()
    }
    expect(screen.getByRole('region', { name: 'Proposed sprint Sprint 2' })).toBeInTheDocument()
    await user.click(within(retro).getByRole('button', { name: 'Read the report' }))
    expect(within(retro).getByText('Reviews were slow; a checklist would help.')).toBeInTheDocument()
    expect(within(retro).queryByRole('button', { name: 'Start the retrospective' })).toBeNull()
  })

  it('plans in its chat, and keeps schedules that repeat', async () => {
    const { db, project, agent } = await company()
    const user = userEvent.setup()
    renderApp(<ScrumCard project={project} agents={[agent]} canEdit canManage />, { db })
    await user.click(await screen.findByRole('button', { name: 'Plan a sprint' }))
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Plan next week{Enter}')
    expect(await screen.findByText('Hi, I am Scrum Master.')).toBeInTheDocument()

    const schedules = screen.getByRole('region', { name: 'Schedules' })
    expect(within(schedules).getByText('Nothing repeats yet.')).toBeInTheDocument()
    await user.click(within(schedules).getByRole('button', { name: 'Add a schedule' }))
    await user.type(within(schedules).getByLabelText('Title'), 'Morning stand-up')
    await user.click(within(schedules).getByRole('button', { name: 'Save' }))
    expect(await within(schedules).findByText(/Monday to Friday at 09:00/)).toBeInTheDocument()
    // A repeating task needs who does it.
    await user.click(within(schedules).getByRole('button', { name: 'Add a schedule' }))
    await choose(user, within(schedules).getByLabelText('What'), 'A task, queued each time')
    await user.type(within(schedules).getByLabelText('Title'), 'Nightly tests')
    await choose(user, within(schedules).getByLabelText('Repeats'), 'Once a week')
    await choose(user, within(schedules).getByLabelText('On'), 'Friday')
    await user.click(within(schedules).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Pick the agent who does it each time.')).toBeInTheDocument()
    await user.click(within(schedules).getByRole('combobox', { name: 'Who does it' }))
    await user.click(await screen.findByRole('option', { name: /Sara/ }))
    await user.click(within(schedules).getByRole('button', { name: 'Save' }))
    expect(await within(schedules).findByText(/every Friday at 09:00/)).toBeInTheDocument()
    await user.click(within(schedules).getByRole('switch', { name: 'Nightly tests on' }))
    await waitFor(() => expect(db.schedules.find((s) => s.title === 'Nightly tests')!.enabled).toBe(false))
    await user.click(within(schedules).getByRole('button', { name: 'Remove Morning stand-up' }))
    await waitFor(() => expect(db.schedules.map((s) => s.title)).toEqual(['Nightly tests']))
  })

  it('filters the board by sprint', () => {
    const base = { title: 'x', assignee_id: null, kind: 'task', priority: 'normal', labels: [], waiting_for: [] } as unknown as Task
    const f = { q: '', agent: '', kind: '', priority: '', label: '', blocked: false } as const
    expect(matches({ ...base, sprint_id: 'sp1' }, { ...f, sprint: 'in' })).toBe(true)
    expect(matches({ ...base, sprint_id: null }, { ...f, sprint: 'in' })).toBe(false)
    expect(matches({ ...base, sprint_id: 'sp1' }, { ...f, sprint: 'out' })).toBe(false)
  })
})
