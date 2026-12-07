import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Gemini CLI', () => {
  it('hires an agent that runs on Gemini CLI, on its own account only', async () => {
    const user = userEvent.setup()
    const r = renderApp(<AgentsScreen />)
    await user.click((await screen.findAllByRole('button', { name: 'New agent' }))[0]!)
    const form = await screen.findByRole('dialog', { name: 'New agent' })
    await user.type(within(form).getByLabelText('Name'), 'gem-writer')
    // On a local model first: picking Gemini CLI takes it back to the account, and the local servers go.
    await choose(user, within(form).getByLabelText('Model runs on'), 'Ollama on the worker')
    await choose(user, within(form).getByLabelText('Runs on'), 'Gemini CLI')
    const runsOn = within(form).getByLabelText('Model runs on')
    expect(runsOn).toHaveAttribute('data-value', '')
    await user.click(runsOn)
    expect(screen.queryByRole('option', { name: 'Ollama on the worker' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    // Its model from a list: the tool's default until a worker lists Gemini's models.
    expect(within(form).getByLabelText('Model')).toHaveAttribute('data-value', '')
    expect(within(form).getByText(/Gemini CLI can't run shell commands without asking/)).toBeInTheDocument()
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Gemini CLI')).toBeInTheDocument()
    const made = r.db.agents.find((a) => a.name === 'gem-writer')!
    expect([made.provider, made.local]).toEqual(['gemini', ''])
  })

  it('lists Gemini CLI on a worker, without asking to install it', async () => {
    renderApp(<WorkersScreen />)
    const tools = await screen.findAllByText('Gemini CLI')
    expect(tools.length).toBeGreaterThan(0)
    expect(screen.queryByText(/npm install -g @google\/gemini-cli/)).not.toBeInTheDocument()
  })
})
