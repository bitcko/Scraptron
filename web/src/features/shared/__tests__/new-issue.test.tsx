import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { ManagerChangeSchema, type Project } from '@/domain/models'
import { PlansPanel } from '@/features/manager/components/plans-panel'
import { NewIssueDialog } from '@/features/projects/components/new-issue'
import { renderApp } from '@/test/render-app'

async function repo() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: 'https://github.com/acme/myapp.git' })
  if (!p.ok) throw new Error('setup')
  db.issues.push({ number: 4, title: 'Old', body: '', labels: [], state: 'open', url: '', milestone: '', assignees: [] })
  return { db, project: { ...(p.value as Project), my_role: 'manager' as const } }
}

describe('Writing a GitHub issue', () => {
  it('opens it on the repository and links to it', async () => {
    const { db, project } = await repo()
    const user = userEvent.setup()
    renderApp(<NewIssueDialog project={project} onClose={() => undefined} />, { db })
    await user.type(screen.getByLabelText('Title'), 'Crash on login')
    await user.type(screen.getByLabelText(/Description/), 'Steps: sign in')
    await user.type(screen.getByLabelText(/Labels/), 'bug, ui, Bug')
    await user.click(screen.getByRole('button', { name: 'Open on GitHub' }))
    expect(await screen.findByText('acme/myapp#5 is open on GitHub.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /See issue #5/ })).toHaveAttribute('href', 'https://github.com/acme/myapp/issues/5')
    expect(db.issues.at(-1)).toMatchObject({ number: 5, title: 'Crash on login', body: 'Steps: sign in', labels: ['bug', 'ui'] })
    expect(db.activity[0]?.message).toBe('Opened acme/myapp#5: "Crash on login"')
  })

  it('says what is wrong instead of sending', async () => {
    const { db, project } = await repo()
    const user = userEvent.setup()
    renderApp(<NewIssueDialog project={project} onClose={() => undefined} />, { db })
    await user.type(screen.getByLabelText(/Labels/), Array.from({ length: 11 }, (_, i) => `l${i}`).join(','))
    await user.click(screen.getByRole('button', { name: 'Open on GitHub' }))
    expect(await screen.findByText('Required.')).toBeInTheDocument()
    expect(screen.getByText('At most 10 labels, each 50 characters at most.')).toBeInTheDocument()
    expect(screen.getByLabelText('Title')).toHaveAttribute('aria-invalid', 'true')
    expect(db.issues).toHaveLength(1)
  })

  it('opens the issue the manager wrote only when the CEO approves, after showing all of it', async () => {
    const { db, project } = await repo()
    db.managerChanges.push(ManagerChangeSchema.parse({
      id: 'c9', kind: 'create_issue', summary: 'Open the GitHub issue "Dark mode" on MyApp',
      payload: { project_id: project.id, issue: { title: 'Dark mode', body: 'Follow the system setting.', labels: ['enhancement'] } }, created_at: new Date().toISOString(),
    }))
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    const user = userEvent.setup()
    expect(await screen.findByText('Open the GitHub issue "Dark mode" on MyApp', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByLabelText("The issue's text")).toHaveTextContent('Follow the system setting.')
    expect(screen.getByText('enhancement')).toBeInTheDocument()
    expect(screen.getByText(/so it shows as yours/)).toBeInTheDocument()
    expect(db.issues).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(db.issues.at(-1)).toMatchObject({ number: 5, title: 'Dark mode', labels: ['enhancement'] }))
    expect(await screen.findAllByText('Opened acme/myapp#5 on GitHub: https://github.com/acme/myapp/issues/5')).not.toHaveLength(0)
  })
})
