import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import userEvent from '@testing-library/user-event'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { choose } from '@/test/choose'
import { renderApp } from '@/test/render-app'

describe("An agent's model", () => {
  it('shows by name, the default too, and changes on the card', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    await c.agents.create({ name: 'backend-dev', display_name: 'Sara' })
    await c.agents.create({ name: 'tester', display_name: 'Omar', model: 'haiku' })
    await c.agents.create({ name: 'writer', display_name: 'Lina', provider: 'codex' })
    db.agents.find((a) => a.name === 'backend-dev')!.default_model = 'claude-opus-5-5'
    const user = userEvent.setup()
    renderApp(<AgentsScreen />, { db })
    const sara = await screen.findByLabelText('Model of Sara')
    expect(sara).toHaveTextContent('claude-opus-5-5 (default)')
    expect(screen.getByLabelText('Model of Omar')).toHaveTextContent('haiku')
    // No chat ran on Codex yet, so its default has no name to show.
    expect(screen.getByLabelText('Model of Lina')).toHaveTextContent('Default model')
    // The picker isn't inside the card's link.
    expect(within(screen.getByRole('link', { name: /Sara/ })).queryByLabelText('Model of Sara')).not.toBeInTheDocument()

    await choose(user, sara, 'sonnet')
    await waitFor(() => expect(db.agents.find((a) => a.name === 'backend-dev')!.model).toBe('sonnet'))
    await waitFor(() => expect(screen.getByLabelText('Model of Sara')).toHaveTextContent('sonnet'))
    expect(db.agents.find((a) => a.name === 'tester')!.model).toBe('haiku')
  })
})
