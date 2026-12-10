import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, LocalProjectRepository } from '@/data/repositories/scraptron-repositories.local'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { renderApp } from '@/test/render-app'

describe('Worktrees in the project folder', () => {
  it('is offered for a repository that is a folder, off until ticked', async () => {
    const db = new LocalDb()
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    const box = () => within(dialog).queryByRole('checkbox', { name: /Worktrees in the project folder/ })
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Shop')
    // A URL is cloned: there is no folder of yours to put them in.
    await user.type(within(dialog).getByLabelText('Repository'), 'https://github.com/acme/shop.git')
    expect(box()).not.toBeInTheDocument()
    await user.clear(within(dialog).getByLabelText('Repository'))
    await user.type(within(dialog).getByLabelText('Repository'), '~/code/shop')
    expect(box()).not.toBeChecked()
    expect(within(dialog).getByText(/whatever a turn changed is put back/)).toBeInTheDocument()
    await user.click(box()!)
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    // The repository can't be checked here: save anyway.
    const save = await screen.findByRole('button', { name: /Save anyway/ }).catch(() => null)
    if (save) await user.click(save)
    await waitFor(() => expect(db.projects[0]!.name).toBe('Shop'))
    expect(db.projects[0]!.worktrees_in_folder).toBe(true)
  })

  it('goes off when the repository becomes a URL', async () => {
    const db = new LocalDb()
    const projects = new LocalProjectRepository(db)
    const made = await projects.create({ name: 'Shop', repo_url: '~/code/shop', worktrees_in_folder: true })
    expect(made.ok && made.value.worktrees_in_folder).toBe(true)
    const id = made.ok ? made.value.id : ''
    const moved = await projects.update(id, { repo_url: 'git@github.com:acme/shop.git' })
    expect(moved.ok && moved.value.worktrees_in_folder).toBe(false)
    const refused = await projects.update(id, { worktrees_in_folder: true })
    expect(refused.ok).toBe(false)
  })
})
