import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import type { Project } from '@/domain/models'
import { ImportIssuesDialog } from '@/features/projects/components/import-issues'
import { renderApp } from '@/test/render-app'

async function repo() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: 'https://github.com/acme/myapp.git' })
  if (!p.ok) throw new Error('setup')
  const issue = (number: number, title: string, labels: string[] = []) => ({ number, title, body: `Body of ${number}`, labels, state: 'open', url: `https://github.com/acme/myapp/issues/${number}`, milestone: '', assignees: [] })
  db.issues.push(issue(1, 'Sign up', ['Auth']), issue(2, 'Logout'), issue(3, 'Dark mode', ['UI']))
  return { db, project: { ...(p.value as Project), my_role: 'manager' as const } }
}

async function pick(user: ReturnType<typeof userEvent.setup>, titles: string[]) {
  await user.click(await screen.findByRole('button', { name: 'Show issues' }))
  const list = await screen.findByRole('list', { name: 'Issues' })
  for (const title of titles) await user.click(within(list).getByRole('checkbox', { name: new RegExp(title) }))
  return list
}

describe('Importing GitHub issues', () => {
  it('brings issues in as they are, once', async () => {
    const { db, project } = await repo()
    const user = userEvent.setup()
    renderApp(<ImportIssuesDialog project={project} open onClose={() => undefined} />, { db })
    expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled()
    await pick(user, ['Sign up', 'Logout'])
    expect(await screen.findByText('3 issues in acme/myapp')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next (2)' }))
    await user.click(screen.getByRole('button', { name: /Review/ }))
    const toAdd = screen.getByRole('list', { name: 'What will be added' })
    expect(within(toAdd).getByText('auth')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add 2 issues to the backlog' }))
    expect(await screen.findByText('2 added to the backlog.')).toBeInTheDocument()
    expect(db.tasks.map((t) => [t.title, t.status, t.source_ref]).sort()).toEqual([
      ['Logout', 'backlog', 'acme/myapp#2'],
      ['Sign up', 'backlog', 'acme/myapp#1'],
    ])
  })

  it('marks imported issues so they are not picked again', async () => {
    const { db, project } = await repo()
    const c = createContainer({ mode: 'local', db })
    await c.projects.importIssues(project.id, { repo: 'acme/myapp', mode: 'as_is', issues: [{ ...db.issues[0]!, imported: false }] })
    const user = userEvent.setup()
    renderApp(<ImportIssuesDialog project={project} open onClose={() => undefined} />, { db })
    const list = await pick(user, [])
    const first = within(list).getByRole('checkbox', { name: /Sign up/ })
    expect(first).toBeDisabled()
    expect(within(list).getByText('Imported')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pick all' }))
    expect(screen.getByRole('button', { name: 'Next (2)' })).toBeEnabled()
  })

  it('lets the Product Owner refine them, next to the issues they came from', async () => {
    const { db, project } = await repo()
    const user = userEvent.setup()
    renderApp(<ImportIssuesDialog project={project} open onClose={() => undefined} />, { db })
    await pick(user, ['Dark mode'])
    await user.click(screen.getByRole('button', { name: 'Next (1)' }))
    await user.click(screen.getByRole('radio', { name: /Let the Product Owner refine them/ }))
    await user.click(screen.getByRole('button', { name: 'Ask the Product Owner' }))
    expect(await screen.findByText(/The Product Owner is turning 1 issues into stories/)).toBeInTheDocument()
    const issues = await screen.findByRole('region', { name: 'The issues' })
    expect(within(issues).getByRole('link', { name: '#3 Dark mode' })).toHaveAttribute('href', 'https://github.com/acme/myapp/issues/3')
    const proposal = screen.getByRole('region', { name: /Proposed stories/ })
    expect(within(proposal).getByRole('link', { name: 'From acme/myapp#3' })).toBeInTheDocument()
    await user.click(within(proposal).getByRole('button', { name: 'Add 1 story to the backlog' }))
    await waitFor(() => expect(db.tasks.some((t) => t.source_ref === 'acme/myapp#3' && t.status === 'backlog' && t.kind === 'story')).toBe(true))
  })
})
