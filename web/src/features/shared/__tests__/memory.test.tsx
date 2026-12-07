import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Agent, Project } from '@/domain/models'
import { LocalMemoryRepository } from '@/data/repositories/scraptron-repositories.local'
import { ProjectMemoryCard } from '@/features/memory/memory-cards'
import { ManagerSettingsDialog } from '@/features/manager/components/manager-settings'
import { renderApp } from '@/test/render-app'
import { choose } from '@/test/choose'

const project = { id: 'p1', name: 'MyApp', my_role: 'manager' } as Project
const sara = { id: 'a1', name: 'backend-dev', display_name: 'Sara' } as Agent

describe('Memory', () => {
  it('adds team and agent notes, fixes one and deletes one', async () => {
    const user = userEvent.setup()
    const { container } = renderApp(<ProjectMemoryCard project={project} agents={[sara]} canEdit />)
    const memory = container.memory as LocalMemoryRepository
    expect(await screen.findByText(/No notes yet/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('New note'), 'Deploys go through CI only')
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    const list = await screen.findByRole('list', { name: 'Notes' })
    expect(within(list).getByText('Team')).toBeInTheDocument()

    await choose(user, screen.getByLabelText('Who the note is for'), 'Only Sara')
    await user.type(screen.getByLabelText('New note'), 'Auth lives in src/auth.rs')
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    await waitFor(() => expect(memory.notes).toHaveLength(2))
    expect(memory.notes[0]).toMatchObject({ scope: 'agent', agent_id: 'a1', project_id: 'p1' })
    expect(await screen.findByText('Auth lives in src/auth.rs')).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: 'Edit note' })[0]!)
    const box = screen.getByLabelText('Note')
    await user.clear(box)
    await user.type(box, 'Auth lives in src/auth/mod.rs')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Auth lives in src/auth/mod.rs')).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: 'Delete note' })[0]!)
    await user.click(within(await screen.findByRole('dialog', { name: 'Delete this note?' })).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(memory.notes).toHaveLength(1))
  })

  it('shows what the manager runs on, saves its settings, and keeps your notes for it', async () => {
    const user = userEvent.setup()
    const { container } = renderApp(<ManagerSettingsDialog open onOpenChange={() => {}} />)
    expect(await screen.findByText('New chats start on Claude Code.')).toBeInTheDocument()
    expect(screen.getByText('Your own CEO Manager. Nobody else sees or changes it.')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toBeEnabled()
    await choose(user, screen.getByLabelText('Tool'), 'Claude Code')
    await choose(user, screen.getByLabelText('Model'), 'opus')
    await user.type(screen.getByLabelText('Your instructions'), 'Report in short bullet points.')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => {
      const r = await container.manager.settings()
      expect(r.ok && r.value).toMatchObject({ tool: 'claude', model: 'opus', custom_instructions: 'Report in short bullet points.' })
    })
    const notes = screen.getByRole('region', { name: 'What the manager remembers about you' })
    await user.type(within(notes).getByLabelText('New note'), 'Weekly summary on Fridays')
    await user.click(within(notes).getByRole('button', { name: 'Add note' }))
    expect(await within(notes).findByText('Weekly summary on Fridays')).toBeInTheDocument()
  })
})
