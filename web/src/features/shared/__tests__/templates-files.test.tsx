import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import type { Project } from '@/domain/models'
import { TEMPLATES } from '@/domain/services'
import { FilesCard } from '@/features/files/files-card'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { renderApp } from '@/test/render-app'

const names: Record<string, string> = { software: 'Software', design: 'Design', writing: 'Writing', research: 'Research', marketing: 'Marketing', blank: 'Blank' }

describe('Project templates', () => {
  it.each(TEMPLATES.map((t) => [t.id] as const))('starts a %s project with its kind, limits and agents', async (id) => {
    const tpl = TEMPLATES.find((t) => t.id === id)!
    const db = new LocalDb()
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('radio', { name: new RegExp(`^${names[id]}`) }))
    await user.type(within(dialog).getByPlaceholderText('MyApp'), `My ${id}`)
    if (tpl.kind === 'git') {
      await user.type(within(dialog).getByLabelText('Repository'), '~/code/app')
    } else {
      expect(within(dialog).getByLabelText('Use git?')).toHaveAttribute('data-value', tpl.kind)
      await user.click(within(dialog).getByRole('combobox', { name: 'Runs on' }))
      await user.click(await screen.findByRole('option', { name: /This Mac/ }))
    }
    const agents = within(dialog).queryByRole('group', { name: 'Agents for it' })
    expect(agents ? within(agents).getAllByRole('checkbox') : []).toHaveLength(tpl.agents.length)
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const p = db.projects[0]!
    expect([p.template, p.workspace_kind, p.wip_limits.running]).toEqual([id, tpl.kind, tpl.wip.running])
    await waitFor(() => expect(db.projectAgents.filter(([pid]) => pid === p.id)).toHaveLength(tpl.agents.length))
    expect(db.agents.map((a) => a.name).sort()).toEqual(tpl.agents.map((a) => a.name).sort())
    cleanup()
  })

  it('uses an agent you already have, and leaves out the ones you untick', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    await c.agents.create({ name: 'writer', display_name: 'My writer' })
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />, { db })
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('radio', { name: /^Writing/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /Editor/ }))
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'Guide')
    await user.click(within(dialog).getByRole('combobox', { name: 'Runs on' }))
    await user.click(await screen.findByRole('option', { name: /This Mac/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('1 agent put on the project.')).toBeInTheDocument()
    expect(db.agents.map((a) => a.display_name)).toEqual(['My writer'])
  })
})

describe('A project\'s files', () => {
  it('browses folders and previews Markdown, pictures and text safely', async () => {
    const db = new LocalDb()
    const c = createContainer({ mode: 'local', db })
    const p = await c.projects.create({ name: 'Logo', repo_url: '~/logo' })
    if (!p.ok) throw new Error('setup')
    db.files[p.value.id] = { 'brief.md': '# The brief\n\n<script>alert(1)</script> Make it **bold**.', 'drafts/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'drafts/notes.txt': 'v2 is better', 'data.bin': 'x' }
    const user = userEvent.setup()
    renderApp(<FilesCard project={p.value as Project} />, { db })
    await user.click(screen.getByRole('button', { name: 'Show files' }))
    const list = await screen.findByRole('list', { name: 'Files in this folder' })
    expect(within(list).getAllByRole('button').map((b) => b.textContent?.replace(/\d.*$/, ''))).toEqual(['drafts', 'brief.md', 'data.bin'])
    await user.click(within(list).getByRole('button', { name: /brief\.md/ }))
    const preview = screen.getByRole('region', { name: 'Preview' })
    expect(await within(preview).findByText('The brief')).toBeInTheDocument()
    expect(within(preview).getByText('bold').tagName).toBe('STRONG')
    // The script is shown as text, never run.
    expect(within(preview).getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument()
    expect(preview.querySelector('script')).toBeNull()
    await user.click(within(list).getByRole('button', { name: /drafts/ }))
    await user.click(await screen.findByRole('button', { name: /logo\.svg/ }))
    const img = await within(preview).findByRole('img', { name: 'logo.svg' })
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/)
    await user.click(screen.getByRole('button', { name: /notes\.txt/ }))
    expect(await within(preview).findByText('v2 is better')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Logo' }))
    await user.click(await screen.findByRole('button', { name: /data\.bin/ }))
    expect(await within(preview).findByText(/No preview for this kind of file/)).toBeInTheDocument()
  })
})
