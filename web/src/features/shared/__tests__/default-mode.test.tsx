import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { renderApp } from '@/test/render-app'

describe('New agent permission mode', () => {
  it('starts in Accept edits, because nobody can approve a prompt in a headless run', async () => {
    const user = userEvent.setup()
    const r = renderApp(<AgentsScreen />)
    await user.click((await screen.findAllByRole('button', { name: 'New agent' }))[0]!)
    const form = await screen.findByRole('dialog', { name: 'New agent' })
    expect(within(form).getByText(/May create and edit files in its worktree/)).toBeInTheDocument()
    await user.type(within(form).getByLabelText('Name'), 'builder')
    await user.click(within(form).getByRole('button', { name: 'Create' }))
    await screen.findByText('builder')
    expect(r.db.agents.find((a) => a.name === 'builder')!.permission_mode).toBe('acceptEdits')
  })
})
