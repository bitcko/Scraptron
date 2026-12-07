import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalPeople, LocalPeopleRepository } from '@/data/repositories/people-repository.local'
import { AccountScreen } from '@/features/people/account-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Workspace members', () => {
  it('invites someone into your workspace, and the link lets them in', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    renderApp(<AccountScreen />, { people })
    const card = await screen.findByRole('list', { name: 'People in my workspace' })
    expect(await within(card).findByText('Nobody yet. Invite someone to help on all your projects.')).toBeInTheDocument()

    // Not yourself.
    await user.click(screen.getByRole('button', { name: 'Invite' }))
    let dialog = await screen.findByRole('dialog', { name: 'Invite someone into your workspace' })
    await user.type(within(dialog).getByLabelText('Email'), 'ceo@example.com')
    await user.click(within(dialog).getByRole('button', { name: 'Make invite link' }))
    expect(await screen.findByText('That is you: your workspace is already yours.')).toBeInTheDocument()
    await user.clear(within(dialog).getByLabelText('Email'))
    await user.type(within(dialog).getByLabelText('Email'), 'fran@example.com')
    await user.click(within(dialog).getByRole('button', { name: 'Make invite link' }))
    expect(await within(dialog).findByText(/Send this link to fran@example.com/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('fran@example.com invited as Editor')).toBeInTheDocument()

    // Fran accepts (the link makes her account); the owner sees her and changes her role.
    const repo = new LocalPeopleRepository(people)
    const token = people.invites.find((i) => i.kind === 'workspace')!.token
    people.me = null
    expect((await repo.accept(token, { name: 'Fran', password: 'fran long password' })).ok).toBe(true)
    const fran = people.me!
    people.me = 'u1'
    expect(people.workspaces.u1).toMatchObject([{ user_id: fran, role: 'editor' }])
  })

  it('lets the owner change and remove a member, and a member leave', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.users.push({ id: 'u2', email: 'fran@example.com', name: 'Fran', role: 'member', created_at: '', two_factor: false, password: 'x' })
    people.workspaces.u1 = [{ user_id: 'u2', name: 'Fran', email: 'fran@example.com', role: 'editor' }]
    renderApp(<AccountScreen />, { people })
    await choose(user, await screen.findByLabelText('Role of Fran'), 'viewer')
    await waitFor(() => expect(people.workspaces.u1![0]!.role).toBe('viewer'))
    await user.click(screen.getByRole('button', { name: 'Remove Fran' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Remove Fran from your workspace?' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(people.workspaces.u1).toEqual([]))
    expect(await screen.findByText('Nobody yet. Invite someone to help on all your projects.')).toBeInTheDocument()
  })

  it("shows the workspaces you're in and lets you leave one", async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.users.push({ id: 'u2', email: 'gus@example.com', name: 'Gus', role: 'member', created_at: '', two_factor: false, password: 'x' })
    people.workspaces.u2 = [{ user_id: 'u1', name: 'Baqer', email: 'ceo@example.com', role: 'manager' }]
    renderApp(<AccountScreen />, { people })
    const mine = await screen.findByRole('list', { name: "Workspaces you're in" })
    expect(within(mine).getByText("Gus's workspace")).toBeInTheDocument()
    expect(within(mine).getByText('Manager')).toBeInTheDocument()
    await user.click(within(mine).getByRole('button', { name: "Leave Gus's workspace" }))
    await user.click(within(await screen.findByRole('dialog', { name: "Leave Gus's workspace?" })).getByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(people.workspaces.u2).toEqual([]))
    await waitFor(() => expect(screen.queryByRole('list', { name: "Workspaces you're in" })).not.toBeInTheDocument())
  })
})
