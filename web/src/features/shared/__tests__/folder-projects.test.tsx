import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LocalDb, type LocalProjectRepository } from '@/data/repositories/scraptron-repositories.local'
import type { Agent, Project } from '@/domain/models'
import { createContainer } from '@/composition/container'
import { ChatPanel } from '@/features/chat/components/chat-panel'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

describe('Projects without git', () => {
  it('works in a folder you pick on your machine', async () => {
    const user = userEvent.setup()
    const r = renderApp(<ProjectsScreen />)
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await choose(user, within(dialog).getByLabelText('Use git?'), 'No: a folder on my machine')
    expect(within(dialog).queryByLabelText('Repository')).not.toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Branch')).not.toBeInTheDocument()
    expect(within(dialog).getByText(/Scraptron saves it before each turn/)).toBeInTheDocument()
    // Nothing picked yet: it says what is missing.
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Logo')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByText('Pick the folder the agents work in.')).toBeInTheDocument()
    expect(within(dialog).getByText("Pick the machine its files are on.")).toBeInTheDocument()

    // Browse: any folder will do, a repository or not.
    await user.click(within(dialog).getByRole('button', { name: /Browse/ }))
    const picker = await within(dialog).findByRole('region', { name: 'Folders on your worker' })
    await user.click(await within(picker).findByRole('button', { name: /Documents/ }))
    await user.click(await within(picker).findByRole('button', { name: /projects/ }))
    await user.click(await within(picker).findByRole('button', { name: /sketches/ }))
    expect(within(picker).queryByText(/agents need one/)).not.toBeInTheDocument()
    await user.click(within(picker).getByRole('button', { name: 'Use this folder' }))
    expect(within(dialog).getByLabelText('Folder')).toHaveValue('~/Documents/projects/sketches')
    expect(within(dialog).getByRole('combobox', { name: 'Runs on' })).toHaveTextContent('This Mac')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('~/Documents/projects/sketches')).toBeInTheDocument()
    const made = (r.container.projects as LocalProjectRepository)
    const p = (await made.list())
    expect(p.ok && p.value[0]!.workspace_kind).toBe('folder')
  })

  it('makes a new folder on the machine you choose', async () => {
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />)
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await choose(user, within(dialog).getByLabelText('Use git?'), 'No: a new folder')
    expect(within(dialog).queryByLabelText('Folder')).not.toBeInTheDocument()
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Notes')
    await user.click(within(dialog).getByRole('combobox', { name: 'Runs on' }))
    await user.click(await screen.findByRole('option', { name: /This Mac/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('A new folder made by Scraptron')).toBeInTheDocument()
  })

  it('undoes a chat\'s last turn in the folder, and offers no merge', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const p = await c.projects.create({ name: 'Logo', workspace_kind: 'folder', folder: '~/designs/logo', preferred_worker_id: 'w1' })
    const a = await c.agents.create({ name: 'designer', display_name: 'Dana' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const project = { ...(p.value as Project), my_role: 'manager' as const }
    const user = userEvent.setup()
    renderApp(<ChatPanel agent={a.value as Agent} projects={[project]} fixedProjectId={project.id} />, { db })
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Draw a logo{Enter}')
    await screen.findByText('Hi, I am Dana.')
    await user.click(screen.getByRole('button', { name: 'Changes' }))
    const dialog = await screen.findByRole('dialog', { name: 'Changes by Dana' })
    expect(within(dialog).getByText('Since the last turn began')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /Merge/ })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /pull request/i })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Undo the last turn' }))
    const ask = await screen.findByRole('dialog', { name: 'Undo the last turn?' })
    expect(within(ask).getByText(/Files over 20 MB aren't saved/)).toBeInTheDocument()
    await user.click(within(ask).getByRole('button', { name: 'Undo the last turn' }))
    expect(await screen.findByText('The folder is back as it was before the last turn.')).toBeInTheDocument()
  })
})
