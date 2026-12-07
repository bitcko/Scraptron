import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SecurityScreen } from '@/features/people/security-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Access tokens', () => {
  it('makes a token shown once, lists it, says how to connect apps, and revokes it', async () => {
    const user = userEvent.setup()
    const r = renderApp(<SecurityScreen />)
    const card = await screen.findByRole('heading', { name: /Access tokens for your apps/ }).then((h) => h.closest('section') as HTMLElement)
    expect(within(card).getByText('No tokens yet.')).toBeInTheDocument()
    expect(within(card).getByText('scraptron connect gemini')).toBeInTheDocument()

    // A name is needed.
    await user.click(within(card).getByRole('button', { name: 'Make token' }))
    expect(await within(card).findByText('Give it a name, like the app that will use it.')).toBeInTheDocument()
    await user.type(within(card).getByLabelText('Name'), 'Codex on my laptop')
    await choose(user, within(card).getByLabelText('Access'), 'Read only')
    await user.click(within(card).getByRole('button', { name: 'Make token' }))
    const secret = await within(card).findByLabelText('The new token')
    expect(secret.textContent).toMatch(/^scr_/)
    await user.click(within(card).getByRole('button', { name: 'Done' }))
    expect(within(card).queryByLabelText('The new token')).not.toBeInTheDocument()
    const list = within(card).getByRole('list', { name: 'Your access tokens' })
    expect(within(list).getByText('Codex on my laptop')).toBeInTheDocument()
    expect(within(list).getByText('Read only')).toBeInTheDocument()
    expect(list.textContent).not.toContain('scr_')
    expect(r.people.tokens[0]?.scope).toBe('read')

    await user.click(within(list).getByRole('button', { name: 'Revoke Codex on my laptop' }))
    const ask = await screen.findByRole('dialog', { name: 'Revoke "Codex on my laptop"?' })
    await user.click(within(ask).getByRole('button', { name: 'Revoke' }))
    expect(await within(card).findByText('No tokens yet.')).toBeInTheDocument()
  })
})
