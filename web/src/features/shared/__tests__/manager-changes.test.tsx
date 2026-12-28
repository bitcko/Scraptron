import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { ManagerChangeSchema } from '@/domain/models'
import { PlansPanel } from '@/features/manager/components/plans-panel'
import { renderApp } from '@/test/render-app'

function hire(db: LocalDb, id: string, name: string) {
  db.managerChanges.push(ManagerChangeSchema.parse({
    id,
    kind: 'create_agent',
    summary: `Hire ${name}, Mobile developer`,
    payload: { agent: { name, role: 'Mobile developer', description: 'Flutter apps for iOS and Android: screens, state and store builds.', display_name: 'Lina' } },
    created_at: new Date().toISOString(),
  }))
}

describe('Changes the manager asks for', () => {
  it('waits for approval and hires the agent when approved', async () => {
    const db = new LocalDb()
    hire(db, 'c1', 'mobile-dev')
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    const user = userEvent.setup()
    expect(await screen.findByText('Hire mobile-dev, Mobile developer', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText('Flutter apps for iOS and Android: screens, state and store builds.')).toBeInTheDocument()
    expect(db.agents.some((a) => a.name === 'mobile-dev')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    // Said in the toast, and kept on the decided change below.
    expect(await screen.findAllByText('The agent mobile-dev was hired.')).toHaveLength(2)
    expect(db.agents.some((a) => a.name === 'mobile-dev')).toBe(true)
    expect(await screen.findByText('Earlier changes')).toBeInTheDocument()
  })

  it('changes nothing when rejected', async () => {
    const db = new LocalDb()
    hire(db, 'c2', 'mobile-dev')
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    const user = userEvent.setup()
    await screen.findByText('Hire mobile-dev, Mobile developer', {}, { timeout: 3000 })
    await user.click(screen.getByRole('button', { name: 'Reject' }))
    expect(await screen.findByText('Change rejected. Nothing was changed.')).toBeInTheDocument()
    expect(db.agents.some((a) => a.name === 'mobile-dev')).toBe(false)
    expect(db.managerChanges[0]!.status).toBe('rejected')
  })

  it('says what an MCP server would run before it is approved', async () => {
    const db = new LocalDb()
    db.managerChanges.push(ManagerChangeSchema.parse({
      id: 'c3', kind: 'create_mcp_server', summary: 'Add the MCP server github (runs npx -y @modelcontextprotocol/server-github)',
      payload: { server: { name: 'github', transport: 'stdio', command: 'npx' } }, created_at: new Date().toISOString(),
    }))
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    expect(await screen.findByText('Add the MCP server github (runs npx -y @modelcontextprotocol/server-github)', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText(/lets this program run on your machines/)).toBeInTheDocument()
  })

  it('archives a project only when approved, and says what stays', async () => {
    const db = new LocalDb()
    db.projects.push({ id: 'p1', name: 'Shop', description: '', status: 'active', repo_url: '', default_branch: 'main', workspace_kind: 'git', folder: '', reviewer_id: null, wip_limits: {}, issue_writeback: false, worktrees_in_folder: false, template: '', preferred_worker_id: null, created_at: '', updated_at: '' })
    const project = db.projects[0]!
    db.managerChanges.push(ManagerChangeSchema.parse({
      id: 'c4', kind: 'archive_project', summary: `Archive the project ${project.name}`, payload: { project_id: project.id }, created_at: new Date().toISOString(),
    }))
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    const user = userEvent.setup()
    expect(await screen.findByText(`Archive the project ${project.name}`, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText(/Its chats, tasks and history stay/)).toBeInTheDocument()
    expect(project.status).not.toBe('archived')
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(await screen.findAllByText(`The project ${project.name} was archived.`)).toHaveLength(2)
    expect(project.status).toBe('archived')
  })

  it('says a new repository was checked', async () => {
    const db = new LocalDb()
    db.managerChanges.push(ManagerChangeSchema.parse({
      id: 'c5', kind: 'update_project', summary: 'Change the repository of Shop to git@github.com:me/shop.git (branch main)', payload: {}, created_at: new Date().toISOString(),
    }))
    renderApp(<PlansPanel onClose={() => {}} />, { db })
    expect(await screen.findByText('Change the repository of Shop to git@github.com:me/shop.git (branch main)', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText(/checked that the repository is there/)).toBeInTheDocument()
  })

  it('says when nothing waits', async () => {
    renderApp(<PlansPanel onClose={() => {}} />, { db: new LocalDb() })
    expect(await screen.findByText('No plans waiting', {}, { timeout: 3000 })).toBeInTheDocument()
  })
})
