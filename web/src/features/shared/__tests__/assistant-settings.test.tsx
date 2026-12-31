import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import type { LocalAccountRepository } from '@/data/repositories/accounts-repository.local'
import { LocalDb, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Project } from '@/domain/models'
import { ManagerSettingsDialog } from '@/features/manager/components/manager-settings'
import { ProductOwnerCard } from '@/features/product-owner/product-owner-card'
import { ScrumCard } from '@/features/scrum/scrum-card'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

async function project() {
  const db = new LocalDb()
  const c = createContainer({ mode: 'local', db })
  const p = await c.projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  if (!p.ok) throw new Error('setup')
  return { db, project: { ...(p.value as Project), my_role: 'manager' as const } }
}

/** The manager's settings behind a button, so a test can set things up before they load. */
function OpenManagerSettings() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      <ManagerSettingsDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

function withCodex(r: ReturnType<typeof renderApp>) {
  const ws = r.container.workers as unknown as LocalWorkerRepository
  ws.workers[0]!.tools = { ...ws.workers[0]!.tools, codex: '0.172', models: { codex: ['gpt-6.2-sol', 'gpt-6-luna'] } }
}

describe("The Product Owner's and Scrum Master's own settings", () => {
  it('sets the Product Owner apart from the manager', async () => {
    const { db, project: p } = await project()
    const user = userEvent.setup()
    const r = renderApp(<ProductOwnerCard project={p} canEdit />, { db })
    withCodex(r)
    await user.click(await screen.findByRole('button', { name: 'Product Owner settings' }))
    expect(await screen.findByText(/Your own Product Owner/)).toBeInTheDocument()
    expect(screen.getByText(/the Product Owner gets Scraptron's own tools only/)).toBeInTheDocument()
    expect(screen.queryByText('What the manager remembers about you')).not.toBeInTheDocument()
    await choose(user, screen.getByLabelText('Tool'), 'Codex')
    await choose(user, screen.getByLabelText('Model'), 'gpt-6-luna')
    await user.type(screen.getByLabelText('Your instructions'), 'Keep stories small.')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const po = await r.container.manager.settings('product_owner')
      expect(po.ok && po.value).toMatchObject({ tool: 'codex', model: 'gpt-6-luna', custom_instructions: 'Keep stories small.' })
    })
    const mgr = await r.container.manager.settings()
    expect(mgr.ok && mgr.value).toMatchObject({ tool: 'auto', model: '' })
    // Saved: the dialog is gone. Open again, it has what was saved.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Product Owner settings' }))
    await waitFor(() => expect(screen.getByLabelText('Your instructions')).toHaveValue('Keep stories small.'))
    // Antigravity CLI can't be held to Scraptron's tools, so no assistant runs on it.
    const tools = Array.from(document.querySelector<HTMLSelectElement>('select[name="tool"]')!.options).map((o) => o.value)
    expect(tools).toEqual(['auto', 'claude', 'codex', 'gemini'])
    const refused = await r.container.manager.updateSettings({ tool: 'antigravity' }, 'product_owner')
    expect(!refused.ok && refused.error.userMessage).toMatch(/can't run an assistant/)
  })

  it('opens the Scrum Master settings from its card, for viewers too', async () => {
    const { db, project: p } = await project()
    const user = userEvent.setup()
    const r = renderApp(<ScrumCard project={p} agents={[]} canEdit={false} canManage={false} />, { db })
    await user.click(await screen.findByRole('button', { name: 'Scrum Master settings' }))
    expect(await screen.findByText(/Your own Scrum Master/)).toBeInTheDocument()
    await choose(user, screen.getByLabelText('Tool'), 'Gemini CLI')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const sm = await r.container.manager.settings('scrum_master')
      expect(sm.ok && sm.value).toMatchObject({ tool: 'gemini', runs_on: 'gemini' })
    })
  })

  it("picks the manager's worker from your own machines, and leaves the Product Owner on the project's", async () => {
    const user = userEvent.setup()
    const r = renderApp(<ManagerSettingsDialog open onOpenChange={() => {}} />)
    const ws = r.container.workers as unknown as LocalWorkerRepository
    const mac = ws.workers[0]!
    const worker = await screen.findByLabelText('Worker')
    expect(worker).toHaveTextContent('Automatic')
    await choose(user, worker, mac.online ? mac.name : `${mac.name} (offline)`)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const m = await r.container.manager.settings()
      expect(m.ok && m.value.worker).toBe(mac.id)
    })
    await choose(user, screen.getByLabelText('Worker'), 'Automatic')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const m = await r.container.manager.settings()
      expect(m.ok && m.value.worker).toBe('auto')
    })
    // Another assistant can't be given one: it follows its project.
    const po = await r.container.manager.updateSettings({ worker: mac.id }, 'product_owner')
    expect(po.ok).toBe(false)
  })

  it('lets the manager start its plans without you, and only the manager', async () => {
    const user = userEvent.setup()
    const r = renderApp(<ManagerSettingsDialog open onOpenChange={() => {}} />)
    const approval = await screen.findByLabelText('Plan approval')
    expect(approval).toHaveTextContent('Ask me before anything starts')
    expect(screen.getByText('Every plan waits for your approval in its chat, and under Plans.')).toBeInTheDocument()
    await choose(user, approval, 'Start the recommended tasks, ask me about optional ones')
    expect(screen.getByText(/the ones it marks optional wait for you/)).toBeInTheDocument()
    expect(screen.getByText(/Only on projects you manage/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const m = await r.container.manager.settings()
      expect(m.ok && m.value.plan_approval).toBe('recommended')
    })
    const po = await r.container.manager.updateSettings({ plan_approval: 'all' }, 'product_owner')
    expect(!po.ok && po.error.userMessage).toMatch(/always wait for your approval/)
  })

  it("runs the manager on one of your accounts, which sets its tool and machine", async () => {
    const user = userEvent.setup()
    const r = renderApp(<OpenManagerSettings />)
    withCodex(r)
    const mac = (r.container.workers as unknown as LocalWorkerRepository).workers[0]!
    const accounts = r.container.accounts as unknown as LocalAccountRepository
    const personal = accounts.seed({ worker_id: mac.id, tool: 'codex', label: 'Personal', email: 'me@example.com', status: 'ready' })
    accounts.seed({ worker_id: mac.id, tool: 'claude', label: 'Old', email: '', status: 'signed_out' })
    accounts.seed({ worker_id: mac.id, tool: 'antigravity', label: 'Agy', email: '', status: 'ready' })
    await user.click(screen.getByRole('button', { name: 'Open' }))
    const account = await screen.findByLabelText('Account')
    expect(account).toHaveTextContent("Default: the tool's usual login")
    // Only signed-in accounts of a tool that can run it.
    const offered = () => Array.from(document.querySelector<HTMLSelectElement>('select[name="account"]')!.options).map((o) => o.textContent)
    await waitFor(() => expect(offered()).toEqual(["Default: the tool's usual login", `Personal · Codex on ${mac.name}`]))
    await choose(user, account, `Personal · Codex on ${mac.name}`)
    await waitFor(() => expect(screen.getByLabelText('Tool')).toHaveAttribute('data-value', 'codex'))
    expect(screen.getAllByText('Set by the account above.')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const m = await r.container.manager.settings()
      expect(m.ok && m.value).toMatchObject({ account: personal.id, tool: 'codex', worker: mac.id })
    })
    // The Product Owner follows its project's accounts.
    const po = await r.container.manager.updateSettings({ account: personal.id }, 'product_owner')
    expect(!po.ok && po.error.userMessage).toMatch(/project's accounts/)
  })

  it('opens the Product Owner and Scrum Master chats at once, before they have loaded', async () => {
    const { db, project: p } = await project()
    renderApp(<><ProductOwnerCard project={p} canEdit /><ScrumCard project={p} agents={[]} canEdit canManage /></>, { db })
    // Right away: nothing greyed out while the assistants load.
    expect(screen.getByRole('button', { name: 'Describe a feature' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Plan a sprint' })).toBeEnabled()
  })

  it("tells the Product Owner's settings where it runs instead of offering a worker", async () => {
    const { db, project: p } = await project()
    const user = userEvent.setup()
    renderApp(<ProductOwnerCard project={p} canEdit />, { db })
    await user.click(await screen.findByRole('button', { name: 'Product Owner settings' }))
    expect(await screen.findByText(/starts on the project's preferred worker/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Worker')).not.toBeInTheDocument()
  })
})
