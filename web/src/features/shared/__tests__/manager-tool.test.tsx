import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { ManagerSettingsDialog } from '@/features/manager/components/manager-settings'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

/** The app with this Mac's worker running Claude Code and Codex, which lists its own models. */
function withCodex() {
  const r = renderApp(<ManagerSettingsDialog open onOpenChange={() => {}} />)
  const ws = r.container.workers as unknown as LocalWorkerRepository
  ws.workers[0]!.tools = { ...ws.workers[0]!.tools, codex: '0.172', models: { claude: ['fable', 'opus', 'sonnet', 'haiku'], codex: ['gpt-6.2-sol', 'gpt-6-luna'] } }
  return r
}

async function saved(r: ReturnType<typeof renderApp>) {
  const s = await r.container.manager.settings()
  return s.ok ? s.value : null
}

describe('The CEO Manager on the tool you pick', () => {
  it('is automatic at first, so it has no model of its own', async () => {
    renderApp(<ManagerSettingsDialog open onOpenChange={() => {}} />)
    expect(await screen.findByText('New chats start on Claude Code.')).toBeInTheDocument()
    expect(screen.getByLabelText('Tool')).toHaveAttribute('data-value', 'auto')
    expect(screen.getByText('Pick a tool to choose its model.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Model runs on')).not.toBeInTheDocument()
  })

  it("offers the models the workers list for the tool picked, and saves the pick", async () => {
    const user = userEvent.setup()
    const r = withCodex()
    await screen.findByText('New chats start on Claude Code.')
    await choose(user, screen.getByLabelText('Tool'), 'Codex')
    await user.click(screen.getByLabelText('Model'))
    expect(await screen.findByRole('option', { name: 'gpt-6.2-sol' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'opus' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await choose(user, screen.getByLabelText('Model'), 'gpt-6-luna')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await saved(r)).toMatchObject({ tool: 'codex', model: 'gpt-6-luna', local: '' }))
  })

  it('types a model the list lacks, and keeps one saved before', async () => {
    const user = userEvent.setup()
    const r = withCodex()
    await screen.findByText('New chats start on Claude Code.')
    await choose(user, screen.getByLabelText('Tool'), 'Claude Code')
    await choose(user, screen.getByLabelText('Model'), 'Other model…')
    await user.type(screen.getByLabelText('Other model…'), 'claude-opus-5-5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await saved(r)).toMatchObject({ tool: 'claude', model: 'claude-opus-5-5' }))
    expect(screen.getByLabelText('Other model…')).toHaveValue('claude-opus-5-5')
  })

  it('runs on a local model on Ollama, from the models the machine has', async () => {
    const user = userEvent.setup()
    const r = withCodex()
    await screen.findByText('New chats start on Claude Code.')
    await choose(user, screen.getByLabelText('Tool'), 'Codex')
    await choose(user, screen.getByLabelText('Model runs on'), 'Ollama on the worker')
    expect(await screen.findByText(/qwen3:8b \(on This Mac\)/)).toBeInTheDocument()
    // Saving without one says what to do.
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Pick a local model, like qwen3:8b.')).toBeInTheDocument()
    await choose(user, screen.getByLabelText('Local model'), 'qwen3:8b')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await saved(r)).toMatchObject({ tool: 'codex', local: 'ollama', model: 'qwen3:8b' }))
    // Gemini CLI can't use one: its model runs on its own account again.
    await choose(user, screen.getByLabelText('Tool'), 'Gemini CLI')
    expect(screen.queryByLabelText('Model runs on')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Model')).toHaveAttribute('data-value', '')
  })
})
