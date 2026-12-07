import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Local models', () => {
  it('hires an agent that runs on a model on the worker', async () => {
    const user = userEvent.setup()
    const r = renderApp(<AgentsScreen />)
    await user.click((await screen.findAllByRole('button', { name: 'New agent' }))[0]!)
    const form = await screen.findByRole('dialog', { name: 'New agent' })
    await user.type(within(form).getByLabelText('Name'), 'local-dev')
    await choose(user, within(form).getByLabelText('Model runs on'), 'Ollama on the worker')
    // The models the workers found are offered, with where they are.
    expect(await within(form).findByText(/qwen3:8b \(on This Mac\)/)).toBeInTheDocument()
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    expect(await within(form).findByText('Pick a local model, like qwen3:8b.')).toBeInTheDocument()
    await choose(user, within(form).getByLabelText('Local model'), 'qwen3:8b')
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Ollama')).toBeInTheDocument()
    const made = r.db.agents.find((a) => a.name === 'local-dev')!
    expect([made.local, made.model]).toEqual(['ollama', 'qwen3:8b'])
  })

  it('lists the local models each machine has', async () => {
    renderApp(<WorkersScreen />)
    expect(await screen.findByText('qwen3:8b (Ollama)')).toBeInTheDocument()
  })
})
