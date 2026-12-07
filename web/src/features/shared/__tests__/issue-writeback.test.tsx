import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Writing back to GitHub issues', () => {
  it('is a choice of git projects, off until ticked', async () => {
    const db = new LocalDb()
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    const box = within(dialog).getByRole('checkbox', { name: /Update GitHub issues/ })
    expect(box).not.toBeChecked()
    await choose(user, within(dialog).getByLabelText('Use git?'), 'No: a new folder')
    expect(within(dialog).queryByRole('checkbox', { name: /Update GitHub issues/ })).not.toBeInTheDocument()
    await choose(user, within(dialog).getByLabelText('Use git?'), 'Yes: a git repository')
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Shop')
    await user.type(within(dialog).getByLabelText('Repository'), 'https://github.com/acme/shop.git')
    await user.click(within(dialog).getByRole('checkbox', { name: /Update GitHub issues/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(db.projects[0]!.issue_writeback).toBe(true)
  })
})
