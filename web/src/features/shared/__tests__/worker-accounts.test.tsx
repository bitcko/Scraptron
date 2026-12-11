import { useState } from 'react'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { ProjectAccountsDialog } from '@/features/projects/components/project-accounts'
import type { LocalAccountRepository } from '@/data/repositories/accounts-repository.local'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'
import { LocalDb, type LocalSessionRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { createContainer } from '@/composition/container'

/** The project's Accounts dialog, open until Done. */
function ClosableAccounts({ id }: { id: string }) {
  const [open, setOpen] = useState(true)
  return open ? <ProjectAccountsDialog project={{ id }} open onOpenChange={setOpen} /> : null
}

const accountsOf = (c: { accounts: unknown }) => c.accounts as LocalAccountRepository

describe('Worker accounts', () => {
  it('lists the extra accounts on a worker', async () => {
    const r = renderApp(<WorkersScreen />)
    accountsOf(r.container).seed({ worker_id: 'w1', tool: 'claude', label: 'Work', email: 'rawan@whitestork.me', status: 'ready' })
    const list = await screen.findByRole('list', { name: 'Accounts on This Mac' })
    expect(await within(list).findByText('Work · rawan@whitestork.me')).toBeInTheDocument()
    expect(within(list).getByText('Claude Code')).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'Sign out of Work' })).toBeInTheDocument()
  })

  it('signs in to another Claude Code account with the code from the page', async () => {
    const user = userEvent.setup()
    const r = renderApp(<WorkersScreen />)
    await user.click(await screen.findByRole('button', { name: 'Sign in with another account on This Mac' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sign in with another account' })
    await user.type(within(dialog).getByLabelText('Name'), 'Work')
    await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }))
    const link = await within(dialog).findByRole('link', { name: /Open sign-in page/ })
    expect(link).toHaveAttribute('href', 'https://claude.ai/oauth/authorize?x=1')
    expect(link).toHaveAttribute('target', '_blank')
    expect(within(dialog).getByText(/private window/)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Code from the sign-in page'), 'the-code')
    await user.click(within(dialog).getByRole('button', { name: 'Send code' }))
    expect(await within(dialog).findByText('Signed in as work@example.com.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('Work · work@example.com')).toBeInTheDocument()
    expect(accountsOf(r.container).accounts[0]!.status).toBe('ready')
  })

  it('signs in to another Antigravity CLI account with the code from the Google page', async () => {
    const user = userEvent.setup()
    const r = renderApp(<WorkersScreen />)
    Object.assign((r.container.workers as LocalWorkerRepository).workers[0]!.tools, { antigravity: '1.5.29' })
    await user.click(await screen.findByRole('button', { name: 'Sign in with another account on This Mac' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sign in with another account' })
    await choose(user, within(dialog).getByLabelText('Tool'), 'antigravity')
    expect(within(dialog).queryByLabelText('API key')).not.toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Name'), 'Work')
    await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }))
    const link = await within(dialog).findByRole('link', { name: /Open sign-in page/ })
    expect(link).toHaveAttribute('href', 'https://accounts.google.com/o/oauth2/auth?x=1')
    await user.type(within(dialog).getByLabelText('Code from the sign-in page'), '4/0Abc')
    await user.click(within(dialog).getByRole('button', { name: 'Send code' }))
    expect(await within(dialog).findByText('Signed in as work@example.com.')).toBeInTheDocument()
    expect(accountsOf(r.container).accounts[0]!.tool).toBe('antigravity')
  })

  it('shows Codex its device code and asks Gemini for an API key', async () => {
    const user = userEvent.setup()
    const r = renderApp(<WorkersScreen />)
    Object.assign((r.container.workers as LocalWorkerRepository).workers[0]!.tools, { codex: '0.40', gemini: '0.9' })
    await user.click(await screen.findByRole('button', { name: 'Sign in with another account on This Mac' }))
    let dialog = await screen.findByRole('dialog', { name: 'Sign in with another account' })
    await choose(user, within(dialog).getByLabelText('Tool'), 'codex')
    await user.type(within(dialog).getByLabelText('Name'), 'Work')
    await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }))
    expect(await within(dialog).findByText('ABCD-1234')).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Code from the sign-in page')).not.toBeInTheDocument()
    const acc = accountsOf(r.container).accounts[0]!
    accountsOf(r.container).finish(acc.id, 'me@work.dev')
    expect(await within(dialog).findByText('Signed in as me@work.dev.', {}, { timeout: 3000 })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await user.click(await screen.findByRole('button', { name: 'Sign in with another account on This Mac' }))
    dialog = await screen.findByRole('dialog', { name: 'Sign in with another account' })
    await choose(user, within(dialog).getByLabelText('Tool'), 'gemini')
    await user.type(within(dialog).getByLabelText('Name'), 'Personal')
    await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }))
    expect(await within(dialog).findByText('Give the Gemini API key for this account (from Google AI Studio).')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('API key'), 'AIza-test')
    await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }))
    expect(await within(dialog).findByText(/Signed in/)).toBeInTheDocument()
  })

  it('lets a project pick an account, and keeps one in use from being removed', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const NOW = new Date().toISOString()
    db.projects.push({ id: 'p1', name: 'Shop', description: '', status: 'active', repo_url: '', default_branch: 'main', workspace_kind: 'scratch', folder: '', reviewer_id: null, wip_limits: {}, issue_writeback: false, worktrees_in_folder: false, template: '', preferred_worker_id: null, created_at: NOW, updated_at: NOW })
    const project = db.projects[0]!
    const r = renderApp(<><WorkersScreen /><ClosableAccounts id={project.id} /></>, { db })
    const dialog = await screen.findByRole('dialog', { name: 'Accounts' })
    expect(await within(dialog).findByText('You have no other accounts yet.')).toBeInTheDocument()
    const acc = accountsOf(r.container).seed({ worker_id: 'w1', tool: 'claude', label: 'Work', email: 'rawan@whitestork.me', status: 'ready' })
    await r.queryClient.invalidateQueries()
    const box = await within(dialog).findByLabelText('Claude Code account')
    await choose(user, box, acc.id)
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(accountsOf(r.container).projects.get(project.id)?.claude).toBe(acc.id)
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await user.click(await screen.findByRole('button', { name: 'Remove Work' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove Work?' })).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(`Work is used by ${project.name}. Pick another account there first.`)).toBeInTheDocument()
  })

  it('shows which account a chat runs on', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
    const a = await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const project = { ...(p.value as Project), my_role: 'manager' as const }
    const r = renderApp(<ChatPanel agent={a.value as Agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Hi{Enter}')
    await screen.findByText('Hi, I am Sara.')
    expect(screen.queryByTitle('Account: Work')).not.toBeInTheDocument()
    const chats = (r.container.sessions as LocalSessionRepository).sessions
    chats[0] = { ...chats[0]!, account_label: 'Work' }
    await r.queryClient.invalidateQueries()
    expect(await screen.findByTitle('Account: Work')).toHaveTextContent('Work')
  })

  it('says why a sign-in failed, in the worker\'s words', async () => {
    const user = userEvent.setup()
    const r = renderApp(<WorkersScreen />)
    Object.assign((r.container.workers as LocalWorkerRepository).workers[0]!.tools, { codex: '0.40' })
    await user.click(await screen.findByRole('button', { name: 'Sign in with another account on This Mac' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sign in with another account' })
    await choose(user, within(dialog).getByLabelText('Tool'), 'codex')
    await user.type(within(dialog).getByLabelText('Name'), 'Work')
    await user.click(within(dialog).getByRole('button', { name: 'Start sign-in' }))
    expect(await within(dialog).findByText('ABCD-1234')).toBeInTheDocument()
    accountsOf(r.container).fail(accountsOf(r.container).accounts[0]!.id, 'The device code expired.')
    expect(await within(dialog).findByText('The device code expired.', {}, { timeout: 3000 })).toBeInTheDocument()
  })
})
