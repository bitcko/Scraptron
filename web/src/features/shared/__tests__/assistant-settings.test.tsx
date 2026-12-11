import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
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

  it("tells the Product Owner's settings where it runs instead of offering a worker", async () => {
    const { db, project: p } = await project()
    const user = userEvent.setup()
    renderApp(<ProductOwnerCard project={p} canEdit />, { db })
    await user.click(await screen.findByRole('button', { name: 'Product Owner settings' }))
    expect(await screen.findByText(/starts on the project's preferred worker/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Worker')).not.toBeInTheDocument()
  })
})
