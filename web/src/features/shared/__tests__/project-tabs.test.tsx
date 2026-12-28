import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { createContainer } from '@/composition/container'
import { LocalDb } from '@/data/repositories/scraptron-repositories.local'
import { ProjectScreen } from '@/features/projects/components/project-screen'
import { renderApp } from '@/test/render-app'

async function open(search = '') {
  const db = new LocalDb()
  const p = await createContainer({ mode: 'local', db }).projects.create({ name: 'MyApp', repo_url: '~/code/myapp' })
  if (!p.ok) throw new Error('setup')
  renderApp(<Routes><Route path="/projects/:id" element={<ProjectScreen />} /></Routes>, { db, route: `/projects/${p.value.id}${search}` })
}

describe('The project page', () => {
  it('opens on its chats and shows one section at a time', async () => {
    const user = userEvent.setup()
    await open()
    expect(await screen.findByRole('tab', { name: 'Chats' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('No chats yet')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Board' }))
    expect(screen.getByRole('heading', { name: 'Tasks' })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Planning' }))
    expect(await screen.findByRole('button', { name: 'Plan a sprint' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tasks' })).not.toBeInTheDocument()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'People' })).toHaveFocus()
  })

  it('opens on the section a link names', async () => {
    await open('?tab=plan')
    expect(await screen.findByRole('button', { name: 'Plan a sprint' })).toBeInTheDocument()
  })

  it('opens on its board from a link to it', async () => {
    await open('?tab=board')
    expect(await screen.findByRole('heading', { name: 'Tasks' })).toBeInTheDocument()
  })
})
